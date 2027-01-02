package nebrio.together

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.attribute.PosixFilePermissions
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicLong

/** What a server's computer has on it (`server/serve.ts`, `Asked`). */
data class Computer(
    val name: String = "attic-box",
    val codex: Boolean = false,
    val docker: Boolean = false,
    val recogniser: Boolean = false,
    val fetches: Boolean = false,
    val copilot: Boolean = false,
    val releases: Boolean = false,
    val web: Boolean = false,
    val version: String = "1.0.0",
    val container: Boolean = false,
    val battery: Int? = null,
    /** Typing a message takes seconds. */
    val slow: Boolean = false,
)

fun obj(vararg of: Pair<String, Any?>): JSONObject = JSONObject().also { o -> of.forEach { (k, v) -> o.put(k, v ?: JSONObject.NULL) } }
fun arr(vararg of: Any?): JSONArray = JSONArray().also { a -> of.forEach { a.put(it) } }
/** What a fake agent plays (`test/agents` at the top): its turns, each begun by words that hold [on] or by any. */
fun turn(on: String?, vararg steps: Any) = obj(*(if (on != null) arrayOf("when" to on) else emptyArray()), "steps" to arr(*steps))
fun say(words: String) = obj("say" to words)
fun play(vararg turns: Any) = obj("turns" to arr(*turns))
fun JSONArray.objects(): List<JSONObject> = (0 until length()).map { getJSONObject(it) }
fun JSONArray.texts(): List<String> = (0 until length()).map { get(it).toString() }

/**
 * One computer with the real server on it: a throwaway folder and a Node process running it. [start] and [stop] are the server's; the folder and
 * the agents in the terminals outlive it, as they do outside, until [close]: that ends every process that had anything of the folder and takes it away.
 */
class Host(val has: Computer = Computer()) : AutoCloseable {
    /** Short, and not below the tree: sockets lie in it, and a socket's path has 107 bytes at most, however deep the tree lies. */
    val root: File = File(beds, "b" + java.lang.Long.toString(System.nanoTime() and 0x7fffL, 36) + count.incrementAndGet()).also { it.mkdirs() }
    val home get() = File(root, "home")
    val projects get() = File(home, "projects")
    private var process: Process? = null
    private val answers = ConcurrentHashMap<Long, JSONObject>()
    private val errors = CopyOnWriteArrayList<String>()
    private val ids = AtomicLong()
    private val atEnd = Thread { sweep() }
    @Volatile private var first: JSONObject? = null
    private var ended = CountDownLatch(0)
    /** The server's port: the same over every restart. */
    var port = 0
        private set
    private var boots = 0
    /** How far its time is put on. */
    var ahead = 0L
        private set

    init { Runtime.getRuntime().addShutdownHook(atEnd) }

    /** A project's folder with these files in it. */
    fun project(name: String, vararg files: Pair<String, String>): File = File(projects, name).also { d ->
        d.mkdirs()
        files.forEach { (f, text) -> File(d, f).also { it.parentFile.mkdirs() }.writeText(text) }
    }
    /** What the fake agents do. Before the start, or for those that start from now on. */
    fun play(agent: String, play: JSONObject) { if (running) order("play", "agent" to agent, "play" to play) else File(root, "$agent-play.json").writeText(play.toString()) }

    val running: Boolean get() = process?.isAlive == true

    fun start(): Host {
        check(!running) { "it runs already" }
        first = null
        val asked = obj("root" to root.path, "wire" to wire.path, "name" to has.name, "port" to port, "web" to has.web, "codex" to has.codex, "docker" to has.docker, "recogniser" to has.recogniser,
            "fetches" to has.fetches, "copilot" to has.copilot, "releases" to has.releases, "version" to has.version, "machine" to if (has.container) "container" else "linux", "skew" to ahead, "boots" to boots, "battery" to has.battery, "slow" to has.slow)
        val b = ProcessBuilder(node, File(together, "server/serve.ts").path, asked.toString()).directory(root)
        b.environment().apply { clear(); put("PATH", "${root.path}/bin"); put("HOME", home.path); put("TMPDIR", temporary.path) }
        val p = b.start()
        process = p
        val end = CountDownLatch(1).also { ended = it }
        Thread {
            p.inputStream.bufferedReader().forEachLine { l ->
                val o = runCatching { JSONObject(l) }.getOrNull()
                when { o == null -> errors += l; o.has("id") -> answers[o.getLong("id")] = o; else -> first = o }
            }
            end.countDown()
        }.apply { isDaemon = true }.start()
        Thread { p.errorStream.bufferedReader().forEachLine { errors += it } }.apply { isDaemon = true }.start()
        eventually("the server to start", 40, { errors.joinToString("\n") }) { first != null || !p.isAlive }
        val f = first ?: throw AssertionError("the server ended with ${p.waitFor()}:\n${errors.joinToString("\n")}")
        if (f.has("failed")) throw AssertionError("the server doesn't start: ${f.getString("failed")}")
        port = f.getInt("port")
        return this
    }

    /** An order to the bed's side of the server, and its answer. */
    fun ask(what: String, vararg with: Pair<String, Any?>, seconds: Long = 60): Any? {
        val id = ids.incrementAndGet()
        val p = process ?: error("no server runs")
        synchronized(this) { p.outputStream.write((obj("id" to id, "do" to what, *with).toString() + "\n").toByteArray()); p.outputStream.flush() }
        eventually("an answer to $what", seconds, { errors.takeLast(20).joinToString("\n") }) { answers.containsKey(id) || !p.isAlive }
        val a = answers.remove(id) ?: throw AssertionError("the server ended before it answered $what:\n${errors.joinToString("\n")}")
        if (a.has("failed")) throw AssertionError("$what: ${a.getString("failed")}")
        return a.get("ok").takeIf { it != JSONObject.NULL }
    }
    fun order(what: String, vararg with: Pair<String, Any?>): JSONObject? = ask(what, *with) as? JSONObject

    fun link(): String = order("pair")!!.getString("link")
    /** `nebrio …` in the owner's own shell, or ([below]) in the shell of that session's agent. */
    fun cli(vararg args: String, yes: Int = 0, cwd: File? = null, below: nebrio.model.common.SessionId? = null): Ran = order("cli", "args" to arr(*args), "below" to below?.value, *(if (yes > 0) arrayOf("answers" to arr(*Array<Any?>(yes) { true })) else emptyArray()), *(if (cwd != null) arrayOf("cwd" to cwd.path) else emptyArray()))!!
        .let { Ran(it.getString("out"), it.getString("err"), it.getInt("code")) }
    /** A project under version control: each of [commits] with all its files. */
    fun repo(name: String, vararg commits: Pair<String, Map<String, ByteArray>>): File = File(projects, name).also { d ->
        d.mkdirs()
        order("repo", "dir" to d.path, "commits" to arr(*commits.map { (m, f) -> obj("message" to m, "files" to obj(*f.map { it.key to java.util.Base64.getEncoder().encodeToString(it.value) }.toTypedArray())) }.toTypedArray()))
    }
    /** Somebody at the computer runs the agent without the server: to its end, or ([window]) in a window of their own. */
    fun agent(cwd: File, vararg args: String): String = order("agent", "args" to arr(*args), "cwd" to cwd.path)!!.let { it.getString("out") + it.getString("err") }
    fun window(name: String, cwd: File, vararg args: String) { order("window", "as" to name, "args" to arr(*args), "cwd" to cwd.path) }
    /** Types [words] there and Enter, once the program shows its box. */
    fun type(name: String, words: String) {
        eventually("a box in $name", 20, { seen(name) }) { seen(name).contains("\n❯") }
        order("windowType", "as" to name, "text" to words); Thread.sleep(300); order("windowType", "as" to name, "text" to "\r")
    }
    fun seen(name: String): String = ask("windowScreen", "as" to name) as String
    fun closeWindow(name: String) { order("windowEnd", "as" to name) }
    data class Ran(val out: String, val err: String, val code: Int)
    fun open(gate: String, agent: String = "claude") { order("gate", "agent" to agent, "gate" to gate) }
    fun reached(gate: String, agent: String = "claude", seconds: Long = 20) = eventually("the agent at $gate", seconds, { screens().joinToString("\n---\n") }) { ask("gateReached", "agent" to agent, "gate" to gate) == true }
    fun screens(): List<String> = (ask("screens") as JSONArray).texts()
    /** Puts the server's time on; what is due by then happens. */
    fun later(millis: Long) { ahead += millis; order("later", "ms" to millis) }
    fun log(): String = ask("log") as? String ?: ""
    /** What the contract's own readers wouldn't take of what passed, either way. */
    fun faults(): List<String> = order("wire")!!.getJSONArray("faults").texts()

    /** The server stops as for an update: the apps are told, the sessions run on. */
    fun stop() { if (running) { val p = process!!; send("stop"); if (!p.waitFor(20, TimeUnit.SECONDS)) throw AssertionError("the server doesn't stop") } }
    fun restart() { stop(); start() }
    /** It ends by itself for an update; its service, that is the bed, starts what is there then. */
    fun startAsItEnds(seconds: Long = 60) { if (!process!!.waitFor(seconds, TimeUnit.SECONDS)) throw AssertionError("the server doesn't end for its update\n${log().takeLast(1500)}"); start() }
    /** The computer loses the server without a word. */
    fun kill() { process?.destroyForcibly()?.waitFor() }
    /** The computer's power goes: the server and every agent end without a word. The next [start] is after a new boot. */
    fun powerCut() { kill(); swept("--power").let { check(it == "0") { "$it processes outlived the power" } }; boots++ }
    /** It stands still: connections stay open and say nothing. */
    fun freeze() = signal("STOP")
    fun thaw() = signal("CONT")
    private fun signal(name: String) { ProcessBuilder("/usr/bin/kill", "-$name", first!!.getLong("pid").toString()).start().waitFor() }
    private fun send(what: String) { val o = process!!.outputStream; runCatching { o.write((obj("id" to 0, "do" to what).toString() + "\n").toByteArray()); o.flush() } }

    override fun close() {
        val p = process
        if (p != null && p.isAlive) {
            send("end")
            if (!p.waitFor(20, TimeUnit.SECONDS)) p.destroyForcibly().waitFor()
        }
        val left = sweep()
        runCatching { Runtime.getRuntime().removeShutdownHook(atEnd) }
        if (left != "0") throw AssertionError("$left processes of $root are left")
    }
    private fun sweep(): String {
        process?.takeIf { it.isAlive }?.destroyForcibly()
        return swept()
    }
    private fun swept(vararg how: String): String {
        val p = ProcessBuilder(node, File(together, "server/sweep.ts").path, root.path, *how).redirectErrorStream(true).also { it.environment().clear() }.start()
        val said = p.inputStream.bufferedReader().readText().trim()
        p.waitFor()
        return said
    }

    companion object {
        private val count = AtomicLong()
        private fun given(name: String) = System.getProperty("nebrio.$name") ?: error("the bed needs -Dnebrio.$name (run it with Gradle)")
        private val temporary = File(System.getenv("TMPDIR")?.takeIf { it.isNotBlank() } ?: "/tmp").canonicalFile
        /** The place for what tests make, the same as the server's tests have (`test/place.ts`). */
        private val beds = File(temporary, "nb-${Files.getAttribute(Path.of("/proc/self"), "unix:uid")}").also { d ->
            runCatching { Files.createDirectory(d.toPath(), PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------"))) }
            check(Files.getOwner(d.toPath()) == Files.getOwner(Path.of("/proc/self"))) { "$d is somebody else's: name another folder in TMPDIR" }
        }
        val wire get() = File(given("wire"))
        val together get() = File(given("together"))
        val node get() = given("node")
    }
}

/** Fails unless [cond] holds within [seconds]. What a look throws counts as "not yet". */
fun eventually(what: String, seconds: Long = 20, more: () -> String = { "" }, cond: () -> Boolean) {
    val until = System.nanoTime() + seconds * 1_000_000_000
    var threw: Throwable? = null
    while (true) {
        if (try { cond().also { threw = null } } catch (e: Exception) { threw = e; false }) return
        if (System.nanoTime() >= until) throw AssertionError("not $what within $seconds s${threw?.let { " ($it)" } ?: ""}\n${more()}")
        Thread.sleep(15)
    }
}
/** Holds that it stays false for [millis]. */
fun never(what: String, millis: Long = 600, cond: () -> Boolean) {
    val until = System.nanoTime() + millis * 1_000_000
    while (System.nanoTime() < until) { if (cond()) throw AssertionError("unexpectedly $what"); Thread.sleep(15) }
}
