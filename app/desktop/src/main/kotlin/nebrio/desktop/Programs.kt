package nebrio.desktop

import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.util.concurrent.TimeUnit

/** Which system the app runs on; everything that differs between them asks this once. */
enum class SystemKind {
    Linux, Mac, Windows;

    companion object {
        fun of(osName: String = System.getProperty("os.name") ?: ""): SystemKind {
            val n = osName.lowercase()
            return when {
                n.startsWith("mac") || n.startsWith("darwin") -> Mac
                n.startsWith("windows") -> Windows
                else -> Linux
            }
        }
    }
}

/**
 * How a started program ended, cut by what follows from it: it did what it should; it says no, and [SaysNo.exit] and [err]
 * may say why; it was stopped, so nothing is known and it may be tried again; it couldn't be started, so there is no such
 * way on this computer.
 */
sealed class Ran(val out: ByteArray, val err: String) {
    class Did(out: ByteArray = ByteArray(0), err: String = "") : Ran(out, err)
    class SaysNo(val exit: Int, out: ByteArray = ByteArray(0), err: String = "") : Ran(out, err)
    /** Stopped by the app with everything it started: its time ran out, or it wasn't needed any more. */
    class WasStopped(out: ByteArray = ByteArray(0), err: String = "") : Ran(out, err)
    class CouldNotStart(val name: String) : Ran(ByteArray(0), "")

    val ok: Boolean get() = this is Did
    val text: String get() = out.toString(Charsets.UTF_8)
    /** Without what it wrote, which may be a secret. */
    override fun toString() = "${this::class.simpleName}(${out.size} bytes)"

    companion object {
        fun ended(exit: Int, out: ByteArray = ByteArray(0), err: String = ""): Ran = if (exit == 0) Did(out, err) else SaysNo(exit, out, err)
    }
}

/**
 * The system's own programs (the keychain's tool, the notifier, the opener, the settings readers), found on a search path
 * and run with their input on stdin, never in their arguments: a secret given to a program is never on a command line
 * others can read. Each run has a time limit; a program that hangs is stopped together with everything it started. What it
 * writes back is capped. A test hands in a folder of stand-ins as the only search path, so a test never reaches a real
 * program.
 *
 * Nothing named `claude` is ever run, found or looked for, whatever the search path holds.
 */
open class Programs(
    /** The folders searched, in order (the system's PATH by default). */
    val path: List<File> = (System.getenv("PATH") ?: "").split(File.pathSeparatorChar).filter { it.isNotBlank() }.map(::File),
    val system: SystemKind = SystemKind.of(),
    /** Extra environment for every program (a test's stand-ins read their instructions from it). */
    val environment: Map<String, String> = emptyMap(),
    /** The longest any one program may take unless the caller says otherwise. */
    val defaultTimeoutMillis: Long = 20_000,
) {
    private val running = java.util.concurrent.ConcurrentHashMap.newKeySet<Process>()

    /** The program [name] on the search path, or null. Never anything named claude. */
    fun find(name: String): File? {
        if (forbidden(name)) return null
        val names = if (system == SystemKind.Windows && !name.contains('.'))
            listOf(name) + (System.getenv("PATHEXT") ?: ".COM;.EXE;.BAT;.CMD").split(';').filter { it.isNotBlank() }.map { name + it.lowercase() }
        else listOf(name)
        for (dir in path) for (n in names) {
            val f = File(dir, n)
            if (f.isFile && f.canExecute() && !forbidden(f.canonicalFile.name)) return f
        }
        return null
    }

    fun has(name: String): Boolean = find(name) != null

    /**
     * Runs [name] with [args], [input] on its stdin (then closed). Returns when it ends or its [timeoutMillis] runs out;
     * then it and everything it started are stopped.
     */
    open fun run(name: String, args: List<String> = emptyList(), input: ByteArray? = null, timeoutMillis: Long = defaultTimeoutMillis, maxOut: Int = 1 shl 20): Ran {
        val p = begin(name, args) { } ?: return Ran.CouldNotStart(name)
        running += p
        try {
            val out = Drain(p.inputStream, maxOut).also { it.start() }
            val err = Drain(p.errorStream, 64 * 1024).also { it.start() }
            // Written beside, so a program that never reads its input can't hold the app past its time.
            Thread({
                try { p.outputStream.use { s -> if (input != null) s.write(input) } } catch (_: java.io.IOException) { /* it didn't read it */ }
            }, "program-input").apply { isDaemon = true }.start()
            val ended = p.waitFor(timeoutMillis, TimeUnit.MILLISECONDS)
            if (!ended) {
                stop(p)
                out.join(1000); err.join(1000)
                return Ran.WasStopped(out.bytes(), err.text())
            }
            out.join(2000); err.join(2000)
            // No longer among the running ones: [stop] was there first.
            if (p !in running) return Ran.WasStopped(out.bytes(), err.text())
            return Ran.ended(p.exitValue(), out.bytes(), err.text())
        } finally {
            running -= p
            if (p.isAlive) stop(p)
        }
    }

    /**
     * Starts [name] to run beside the app (a sleep watcher, a notification waiting for its click). [onLine] gets each line
     * it writes; [onEnd] how it ended. The process is the app's until [stopAll] or it ends; null when it couldn't be started.
     */
    open fun start(name: String, args: List<String>, onLine: (String) -> Unit, onEnd: (Ran) -> Unit = {}): Process? {
        val p = begin(name, args) { redirectErrorStream(true) }
        if (p == null) { onEnd(Ran.CouldNotStart(name)); return null }
        running += p
        p.outputStream.close()
        Thread({
            try { p.inputStream.bufferedReader().forEachLine(onLine) } catch (_: java.io.IOException) { }
            val exit = try { p.waitFor() } catch (_: InterruptedException) { null }
            // No longer among the running ones: [stop] was there first.
            val byItself = running.remove(p)
            onEnd(if (exit == null || !byItself) Ran.WasStopped() else Ran.ended(exit))
        }, "program-$name").apply { isDaemon = true }.start()
        return p
    }

    /**
     * Starts [name] to open something and waits up to [waitMillis] for its no. One still running then did what it should: it
     * may have become what it opened (the person's browser), so it is left alone and is not the app's to stop.
     */
    fun open(name: String, args: List<String>, waitMillis: Long = 4_000): Ran {
        val p = begin(name, args) { redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.DISCARD) } ?: return Ran.CouldNotStart(name)
        p.outputStream.close()
        return if (p.waitFor(waitMillis, TimeUnit.MILLISECONDS)) Ran.ended(p.exitValue()) else Ran.Did()
    }

    private fun begin(name: String, args: List<String>, how: ProcessBuilder.() -> Unit): Process? {
        val exe = find(name) ?: return null
        val b = ProcessBuilder(listOf(exe.absolutePath) + args).apply(how)
        b.environment().putAll(environment)
        return try { b.start() } catch (_: java.io.IOException) { null }
    }

    /** Stops [p] and everything it started. */
    fun stop(p: Process) {
        running -= p
        val kids = try { p.descendants().toList() } catch (_: Exception) { emptyList() }
        kids.forEach { it.destroyForcibly() }
        p.destroyForcibly()
        // It was ended by force: what is still there after this hangs in the system itself, and waiting longer wouldn't change that.
        try { p.waitFor(2, TimeUnit.SECONDS) } catch (_: InterruptedException) { }
    }

    /** Stops every program this app still has running (at quitting: nothing of the app's is left running). */
    fun stopAll() { running.toList().forEach(::stop) }

    /** How many programs of the app's are running now. */
    fun runningCount(): Int = running.count { it.isAlive }

    private class Drain(private val input: InputStream, private val max: Int) : Thread() {
        private val buf = ByteArrayOutputStream()
        init { isDaemon = true }
        override fun run() {
            val b = ByteArray(8192)
            try {
                while (true) {
                    val n = input.read(b)
                    if (n < 0) break
                    synchronized(buf) { if (buf.size() < max) buf.write(b, 0, minOf(n, max - buf.size())) }
                }
            } catch (_: java.io.IOException) { }
        }
        fun bytes(): ByteArray = synchronized(buf) { buf.toByteArray() }
        fun text(): String = bytes().toString(Charsets.UTF_8)
    }

    companion object {
        /** Whatever has that name in its own is never run, found or looked for: the agents are the server's to start. */
        fun forbidden(name: String): Boolean = name.contains("claude", ignoreCase = true)
    }
}
