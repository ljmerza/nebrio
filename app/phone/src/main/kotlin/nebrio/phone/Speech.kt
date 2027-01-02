package nebrio.phone

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import nebrio.platform.FileStore
import nebrio.platform.Microphone
import nebrio.platform.PhoneListener
import nebrio.platform.PhoneListener.Can
import nebrio.platform.PhoneListener.Heard

/**
 * The phone's microphone for speaking to a server: asked for only when the person has pressed Speak, once
 * (after a no the core's words say where it is allowed). 16,000 samples a second, one channel, a tenth of a second at a time;
 * the sound is handed on and forgotten, never written.
 */
class PhoneMicrophone(private val context: Context, bridge: ActivityBridge, own: FileStore) : Microphone {
    private val permission = Permission(context, bridge, own, Manifest.permission.RECORD_AUDIO, "microphone.json")
    private val flow = MutableStateFlow(read())
    override val state: StateFlow<Microphone.State> get() = flow

    override suspend fun ask(): Microphone.State {
        recheck()
        if (flow.value == Microphone.State.None || flow.value == Microphone.State.Granted) return flow.value
        val yes = permission.ask()
        recheck()
        return if (yes) Microphone.State.Granted else Microphone.State.Refused
    }

    /** Whether the microphone is ours is Android's to say, and may have changed while the app was out of view. */
    fun recheck() { flow.value = read() }

    private fun read(): Microphone.State = when {
        !context.packageManager.hasSystemFeature(PackageManager.FEATURE_MICROPHONE) -> Microphone.State.None
        permission.given -> Microphone.State.Granted
        permission.refused -> Microphone.State.Refused
        else -> Microphone.State.Unasked
    }

    @SuppressLint("MissingPermission")
    override fun listen(heard: (ByteArray) -> Unit, ended: () -> Unit): Microphone.Listening? {
        if (!permission.given) { recheck(); return null }
        val least = AudioRecord.getMinBufferSize(Rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        val record = try {
            AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, Rate, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, maxOf(least, Piece * PiecesHeld))
        } catch (_: Exception) { return null }
        val began = try { record.state == AudioRecord.STATE_INITIALIZED && run { record.startRecording(); record.recordingState == AudioRecord.RECORDSTATE_RECORDING } } catch (_: Exception) { false }
        if (!began) { record.release(); return null }
        val on = AtomicBoolean(true)
        Thread({
            val piece = ByteArray(Piece)
            try {
                while (on.get()) {
                    val n = record.read(piece, 0, Piece)
                    if (n < 0) break
                    if (n > 0 && on.get()) heard(piece.copyOf(n))
                }
            } finally {
                try { record.stop() } catch (_: Exception) { }
                record.release()
                // It ended by itself (another app took it, a headset went).
                if (on.getAndSet(false)) ended()
            }
        }, "microphone").apply { isDaemon = true; start() }
        return object : Microphone.Listening { override fun stop() { on.set(false) } }
    }

    private companion object {
        /** Samples a second, as the server's recogniser reads them (contract/ts/speech.ts). */
        const val Rate = 16_000
        /** A tenth of a second of 16-bit samples. */
        const val Piece = Rate / 10 * 2
        /** A second of sound waits in the phone's own buffer while the app is held up. */
        const val PiecesHeld = 10
    }
}

/**
 * The phone's own listener: Android's speech recogniser. With the internet it is the phone's speech service;
 * without, only the recogniser Android says works on the phone itself (Android 12+): on an older phone nothing can promise
 * that the sound stays, so there it isn't offered. A recogniser stops after a phrase, so it is begun again until the
 * person stops, or has said nothing twice over. It hears by itself: it takes no sound from us ([takesSound] false).
 */
class AndroidListener(private val context: Context) : PhoneListener {
    private val main = Handler(Looper.getMainLooper())
    /** What the recogniser said it doesn't have, learnt by asking it. */
    private val lacks = ConcurrentHashMap.newKeySet<Pair<Boolean, String>>()

    override fun can(offline: Boolean, language: String?): Can = when {
        !(if (offline) onPhone() else SpeechRecognizer.isRecognitionAvailable(context)) -> Can.No
        offline to language.orEmpty() in lacks -> Can.NotThisLanguage
        else -> Can.Yes
    }

    private fun onPhone() = Build.VERSION.SDK_INT >= 31 && SpeechRecognizer.isOnDeviceRecognitionAvailable(context)   // Android 12 (API 31)+

    override fun listen(offline: Boolean, language: String?, before: ByteArray?, on: (Heard) -> Unit): PhoneListener.Take? {
        if (can(offline, language) != Can.Yes) return null
        return AndroidTake(offline, language, on).also { t -> main.post { t.begin() } }
    }

    /** One take. Everything in it runs on the main thread, where Android wants its recogniser. */
    private inner class AndroidTake(private val offline: Boolean, private val language: String?, private val on: (Heard) -> Unit) : PhoneListener.Take, RecognitionListener {
        private var r: SpeechRecognizer? = null
        private var heard = ""
        private var guess = ""
        private var quiet = 0
        private var busy = 0
        private var hearing = false
        private var stopping = false
        private var over = false

        fun begin() {
            if (over) return
            if (stopping) return finish(Heard.Done(heard))
            try {
                val made = r ?: (if (offline && Build.VERSION.SDK_INT >= 31) SpeechRecognizer.createOnDeviceSpeechRecognizer(context) else SpeechRecognizer.createSpeechRecognizer(context))
                    .also { r = it; it.setRecognitionListener(this) }
                hearing = true
                made.startListening(Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                    .putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    .putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                    .putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, offline)
                    .putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.packageName)
                    .apply { if (language != null) putExtra(RecognizerIntent.EXTRA_LANGUAGE, language) })
            } catch (_: Exception) { finish(Heard.Failed) }
        }

        override fun stop() { main.post {
            if (over || stopping) return@post
            stopping = true
            // Between two phrases there is nothing to wait for.
            if (hearing) try { r?.stopListening() } catch (_: Exception) { finish(Heard.Failed) } else finish(Heard.Done(heard))
        } }

        override fun drop() { main.post { if (!over) end() } }

        private fun end() { over = true; try { r?.cancel(); r?.destroy() } catch (_: Exception) { }; r = null }
        private fun finish(h: Heard) { if (over) return; end(); on(h) }
        private fun whole(more: String) = listOf(heard, more.trim()).filter { it.isNotEmpty() }.joinToString(" ")
        private fun first(b: Bundle?) = b?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull().orEmpty()

        override fun onPartialResults(partialResults: Bundle?) {
            if (over) return
            val now = first(partialResults)
            if (now.isBlank() || now == guess) return
            guess = now
            on(Heard.Words(whole(now)))
        }

        override fun onResults(results: Bundle?) {
            if (over) return
            hearing = false; busy = 0
            // A phrase finished without words keeps what was guessed of it: it was shown.
            val said = first(results).ifBlank { guess }
            guess = ""
            if (said.isBlank()) return paused()
            quiet = 0
            heard = whole(said)
            if (stopping) return finish(Heard.Done(heard))
            on(Heard.Words(heard))
            main.post { begin() }
        }

        /** Nothing was said for as long as the recogniser waits. Twice over, the person has finished. */
        private fun paused() { if (stopping || ++quiet >= QuietEnds) finish(Heard.Done(heard)) else main.post { begin() } }

        override fun onError(error: Int) {
            if (over) return
            hearing = false
            if (guess.isNotBlank()) { heard = whole(guess); guess = "" }
            when (error) {
                SpeechRecognizer.ERROR_NO_MATCH, SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> paused()
                // The phrase before is still being put away: once more in a moment.
                SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> if (stopping) finish(Heard.Done(heard)) else if (++busy > BusyTries) finish(Heard.Failed) else main.postDelayed({ begin() }, BusyMillis)
                LanguageNotSupported, LanguageUnavailable -> { lacks += offline to language.orEmpty(); finish(Heard.Failed) }
                else -> finish(Heard.Failed)
            }
        }

        override fun onReadyForSpeech(params: Bundle?) {}
        override fun onBeginningOfSpeech() {}
        override fun onRmsChanged(rmsdB: Float) {}
        override fun onBufferReceived(buffer: ByteArray?) {}
        override fun onEndOfSpeech() {}
        override fun onEvent(eventType: Int, params: Bundle?) {}
    }

    private companion object {
        /** `SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED` and `ERROR_LANGUAGE_UNAVAILABLE` (Android 12, API 31). */
        const val LanguageNotSupported = 12
        const val LanguageUnavailable = 13
        /** The recogniser waits some seconds for a word by itself; twice nothing is a person who has finished. */
        const val QuietEnds = 2
        /** Putting a phrase away takes the recogniser a fraction of a second: three goes, half a second in all. */
        const val BusyTries = 3
        const val BusyMillis = 150L
    }
}
