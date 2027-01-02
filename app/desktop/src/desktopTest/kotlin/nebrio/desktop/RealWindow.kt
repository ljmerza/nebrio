package nebrio.desktop

import org.junit.Assert.assertEquals
import org.junit.Assume.assumeTrue
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * A display of this computer's alone (`desktop/stage`: Xwayland over a made-up compositor) and the app's own `main` on it, each [App] a program of its
 * own, over the stand-in keychain of [s]. Its tests are skipped where there is no Xwayland or no Python to stage it (the build hands in where they are).
 */
class RealWindow(private val s: Substitutes) : AutoCloseable {
    private val socket = File(s.root, "display")
    private var display = ""
    private var stage: Process? = null
    private val apps = mutableListOf<App>()
    private val shots = File("../gallery/desktop").takeIf { it.parentFile.isDirectory }?.also { it.mkdirs() }

    fun open() {
        val xwayland = System.getProperty("nebrio.xwayland").orEmpty(); val python = System.getProperty("nebrio.python").orEmpty()
        assumeTrue("no display can be had here", File(xwayland).canExecute() && File(python).canExecute())
        val up = File(s.root, "up")
        val b = ProcessBuilder(python, File("stage/stage.py").absolutePath, "--size", "1280x800", "--socket", socket.path, "--", "/bin/sh", "-c",
            "printf %s \"\$DISPLAY\" >'$up.part' && mv '$up.part' '$up'; sleep 900")
        b.environment()["XWAYLAND"] = xwayland
        b.environment()["PATH"] = File(xwayland).parent + ":/usr/bin:/bin"
        val log = File(s.root, "stage.log")
        stage = b.redirectErrorStream(true).redirectOutput(log).start()
        val until = System.nanoTime() + 25_000_000_000
        while (!up.exists()) { check(stage!!.isAlive && System.nanoTime() < until) { "no display: " + log.readText() }; Thread.sleep(50) }
        display = up.readText()
    }

    override fun close() {
        apps.forEach { it.kill() }
        stage?.let { it.destroy(); it.waitFor(15, TimeUnit.SECONDS) }
    }

    /** One start of the app: [hands] in it (this file's `main`) do what is asked and say what is on screen. */
    inner class App(link: String? = null, hands: Boolean = true) {
        val began = System.nanoTime()
        private val b = ProcessBuilder(listOf(File(System.getProperty("java.home"), "bin/java").path) + System.getProperty("nebrio.jvmArgs").orEmpty().split(' ').filter { it.isNotEmpty() } + listOf("-Dnebrio.version=${Identity.version}", "-Djava.io.tmpdir=" + System.getProperty("java.io.tmpdir"), "-cp", System.getProperty("java.class.path"),
            if (hands) "nebrio.desktop.RealHands" else "nebrio.desktop.MainKt") + listOfNotNull(link)).also {
            it.environment().clear()
            it.environment() += mapOf("DISPLAY" to display, "PATH" to s.bin.absolutePath, "STANDIN_STATE" to s.state.absolutePath, "HOME" to s.root.absolutePath,
                "XDG_DATA_HOME" to File(s.root, "d").absolutePath, "HOSTNAME" to "test-desk", "LANG" to "C.UTF-8")
        }
        val log = File(s.root, "app${apps.size}.log")
        val p: Process = b.redirectError(log).start().also { apps += this }
        private val out = p.inputStream.bufferedReader(); private val into = p.outputStream.bufferedWriter()
        /** The most it held of the computer's memory so far, in MB, looked at five times a second. */
        @Volatile var most = 0L; private set
        init { kotlin.concurrent.thread(isDaemon = true) { while (p.isAlive) { runCatching { most = maxOf(most, held()) }; Thread.sleep(200) } } }
        fun kill() { p.destroyForcibly(); p.waitFor(10, TimeUnit.SECONDS) }
        fun ask(what: String): String {
            into.write(what.replace("\n", " ") + "\n"); into.flush()
            while (true) { val l = out.readLine() ?: error("the app ended: " + log.readText().takeLast(3000)); if (l.startsWith("> ")) return l.drop(2) }
        }
        fun has(words: String) = ask("has $words") == "yes"
        fun held() = File("/proc/${p.pid()}/status").readLines().first { it.startsWith("VmRSS") }.filter(Char::isDigit).toLong() / 1024
        fun waitFor(words: String, millis: Long = 30_000) = until("'$words' on screen", millis) { has(words) }
        fun until(what: String, millis: Long = 30_000, cond: () -> Boolean) {
            val end = System.nanoTime() + millis * 1_000_000
            while (!cond()) { if (System.nanoTime() > end) { shot("failed"); throw AssertionError("not $what within $millis ms; on screen: " + ask("all") + "\n" + log.readText().takeLast(6000)) }; Thread.sleep(100) }
        }
        fun click(words: String) { waitFor(words); assertEquals("pressed $words", "ok", ask("click $words")) }
        /** Turns the wheel over the list at the left until [words] stand in it, and one notch more, so that they aren't at its edge. */
        fun wheelTo(words: String) { until("'$words' in the list") { has(words) || run { ask("wheel 230 500 2"); false } }; ask("wheel 230 500 1"); waitFor(words) }
        fun type(words: String) = ask("type $words")
        fun ctrl(key: Char) = ask("ctrl $key")
        fun shot(name: String) { shots?.let { ask("shot " + File(it, "window_$name.png").absolutePath) } }
    }
}
