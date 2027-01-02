package nebrio.desktop

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import nebrio.platform.Microphone
import java.util.concurrent.atomic.AtomicBoolean
import javax.sound.sampled.AudioFormat
import javax.sound.sampled.AudioSystem
import javax.sound.sampled.DataLine
import javax.sound.sampled.TargetDataLine

/** What a computer's microphone gives sound by; a test has its own, so no test ever hears a real one. */
interface SoundLine {
    val channels: Int
    /** Samples a second: 16,000, or 48,000 where the microphone knows no less. */
    val rate: Int
    /** Waits for sound; less than asked for (or none) when it was stopped. */
    fun read(into: ByteArray): Int
    fun stop()
}

/**
 * The computer's microphone, through Java's own sound: what it hears goes to the server the session is on,
 * for a computer has no listener of its own. It is opened only while the person speaks. Linux and Windows
 * ask nothing; macOS asks when it is first opened, with the words in the packaged app (`desktop/build.gradle.kts`), and
 * after a no gives silence, which the core says as nothing heard. Whether there is one at all is looked at again whenever
 * the window comes to the front, so one plugged in later is found.
 */
class DesktopMicrophone(private val there: () -> Boolean = ::systemHas, private val open: () -> SoundLine? = ::systemLine) : Microphone {
    private val flow = MutableStateFlow(Microphone.State.None)
    override val state: StateFlow<Microphone.State> get() = flow

    /** Not on the window's thread: the system may take a while to list what sounds. */
    fun recheck() { flow.value = if (try { there() } catch (_: Exception) { false }) Microphone.State.Granted else Microphone.State.None }
    fun recheck(scope: CoroutineScope) = scope.launch(Dispatchers.IO) { recheck() }

    override suspend fun ask(): Microphone.State = flow.value

    override fun listen(heard: (ByteArray) -> Unit, ended: () -> Unit): Microphone.Listening? {
        val line = try { open() } catch (_: Exception) { null } ?: return null
        val on = AtomicBoolean(true)
        val step = line.rate / Rate
        Thread({
            // A tenth of a second of what the microphone gives.
            val piece = ByteArray(line.rate / 10 * 2 * line.channels)
            try {
                while (on.get()) {
                    val n = line.read(piece)
                    if (n <= 0) break
                    if (on.get()) heard(plain(piece.copyOf(n), line.channels, step))
                }
            } catch (_: Exception) { /* it was unplugged */ } finally {
                try { line.stop() } catch (_: Exception) { }
                if (on.getAndSet(false)) ended()
            }
        }, "microphone").apply { isDaemon = true; start() }
        return object : Microphone.Listening { override fun stop() { if (on.getAndSet(false)) try { line.stop() } catch (_: Exception) { } } }
    }

    companion object {
        /** Samples a second, as the server's recogniser reads them (contract/ts/speech.ts). */
        const val Rate = 16_000

        /** One channel at 16,000 a second: the channels together, and of every [step] samples the middle of them. */
        fun plain(sound: ByteArray, channels: Int, step: Int): ByteArray {
            if (channels == 1 && step == 1) return sound
            val each = channels * step
            val out = ByteArray(sound.size / 2 / each * 2)
            for (i in 0 until out.size / 2) {
                var sum = 0
                for (k in 0 until each) { val at = (i * each + k) * 2; sum += (sound[at].toInt() and 0xff) or (sound[at + 1].toInt() shl 8) }
                val v = sum / each
                out[i * 2] = v.toByte(); out[i * 2 + 1] = (v shr 8).toByte()
            }
            return out
        }

        /** What is asked of it: first what needs no work; then the 48,000 that every sound card gives, three times as many. */
        private fun formats() = listOf(Rate to 1, Rate to 2, Rate * 3 to 1, Rate * 3 to 2).map { (rate, channels) -> AudioFormat(rate.toFloat(), 16, channels, true, false) }
        private fun info(f: AudioFormat) = DataLine.Info(TargetDataLine::class.java, f)
        private fun systemHas(): Boolean = formats().any { AudioSystem.isLineSupported(info(it)) }

        private fun systemLine(): SoundLine? {
            // Half a second is kept for a reader that comes late.
            for (f in formats()) {
                if (!AudioSystem.isLineSupported(info(f))) continue
                val l = try { (AudioSystem.getLine(info(f)) as TargetDataLine).also { it.open(f, f.frameSize * f.sampleRate.toInt() / 2); it.start() } } catch (_: Exception) { continue }
                return object : SoundLine {
                    override val channels = f.channels
                    override val rate = f.sampleRate.toInt()
                    override fun read(into: ByteArray) = l.read(into, 0, into.size)
                    override fun stop() { l.stop(); l.close() }
                }
            }
            return null
        }
    }
}
