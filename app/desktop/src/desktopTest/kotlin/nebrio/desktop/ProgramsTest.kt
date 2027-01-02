package nebrio.desktop

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

class ProgramsTest {
    private val s = Substitutes()
    @After fun done() = s.close()

    @Test fun `input goes on stdin, output and exit come back`() {
        s.script("echoer", "cat; echo \" and \$1\" ; exit 3")
        val r = s.programs().run("echoer", listOf("arg"), "from stdin".toByteArray())
        assertEquals(3, (r as Ran.SaysNo).exit)
        assertEquals("from stdin and arg\n", r.text)
    }

    @Test fun `a program that hangs is stopped with everything it started`() {
        s.script("hanger", "sleep 600 & echo \$! > \"\$S/child\"; sleep 600")
        val p = s.programs(timeout = 500)
        val r = p.run("hanger", timeoutMillis = 500)
        assertTrue(r is Ran.WasStopped)
        assertFalse(r.ok)
        val child = File(s.state, "child").readText().trim().toLong()
        Thread.sleep(200)
        assertFalse("its child was stopped too", ProcessHandle.of(child).map { it.isAlive }.orElse(false))
        assertEquals(0, p.runningCount())
    }

    @Test fun `a program that never reads its input can't hold the app`() {
        s.script("deaf", "sleep 600")
        val r = s.programs().run("deaf", input = ByteArray(4 shl 20), timeoutMillis = 500)
        assertTrue(r is Ran.WasStopped)
    }

    @Test fun `a missing program is said, not thrown`() {
        val r = s.programs().run("nothing-here")
        assertEquals("nothing-here", (r as Ran.CouldNotStart).name); assertFalse(r.ok)
    }

    @Test fun `what a program writes back is capped`() {
        s.script("flood", "head -c 5000000 /dev/zero")
        assertEquals(1 shl 20, s.programs().run("flood").out.size)
    }

    @Test fun `nothing named claude is ever looked for or run`() {
        // No file of that name is made here, not even a stand-in: the name alone is refused before any search.
        for (n in listOf("claude", "Claude", "claude.exe", "my-claude-tool")) {
            assertTrue(Programs.forbidden(n))
            assertNull(s.programs().find(n))
            assertTrue(s.programs().run(n) is Ran.CouldNotStart)
            assertTrue(s.programs().open(n, emptyList()) is Ran.CouldNotStart)
            assertNull(s.programs().start(n, emptyList(), {}))
        }
        assertTrue("nothing ran", s.state.list()!!.isEmpty())
        assertFalse(Programs.forbidden("secret-tool"))
    }

    @Test fun `a program started beside the app is the app's until stopped`() {
        s.script("talker", "echo one; echo two; sleep 600")
        val p = s.programs()
        val lines = java.util.concurrent.CopyOnWriteArrayList<String>()
        val proc = p.start("talker", emptyList(), { lines += it })!!
        val until = System.currentTimeMillis() + 5000
        while (lines.size < 2 && System.currentTimeMillis() < until) Thread.sleep(20)
        assertEquals(listOf("one", "two"), lines)
        assertEquals(1, p.runningCount())
        p.stopAll()
        assertFalse(proc.isAlive)
        assertEquals(0, p.runningCount())
    }

    @Test fun `how a program ended is one of four, however it was started`() {
        s.script("does", "exit 0"); s.script("refuses", "echo no >&2; exit 7"); s.script("stays", "exec sleep 600")
        val p = s.programs()
        val ended = java.util.concurrent.LinkedBlockingQueue<Ran>()
        fun started(name: String) = ended.also { p.start(name, emptyList(), {}, ended::add) }.poll(10, java.util.concurrent.TimeUnit.SECONDS)!!
        for (r in listOf(p.run("does"), started("does"), p.open("does", emptyList()))) assertTrue("$r", r is Ran.Did)
        for (r in listOf(p.run("refuses"), started("refuses"), p.open("refuses", emptyList()))) assertEquals(7, (r as Ran.SaysNo).exit)
        for (r in listOf(p.run("absent"), started("absent"), p.open("absent", emptyList()))) assertTrue("$r", r is Ran.CouldNotStart)
        assertTrue(p.run("stays", timeoutMillis = 300) is Ran.WasStopped)
        p.stop(p.start("stays", emptyList(), {}, ended::add)!!)
        assertTrue(ended.poll(10, java.util.concurrent.TimeUnit.SECONDS) is Ran.WasStopped)
        // Stopped with the app while somebody waits for it.
        Thread { while (p.runningCount() == 0) Thread.sleep(5); p.stopAll() }.start()
        assertTrue(p.run("stays", timeoutMillis = 10_000) is Ran.WasStopped)
        assertFalse("what it wrote may be a secret", "no" in p.run("refuses").toString().lowercase().removePrefix("saysno"))
    }

    @Test fun `the system is told from its name`() {
        assertEquals(SystemKind.Mac, SystemKind.of("Mac OS X"))
        assertEquals(SystemKind.Windows, SystemKind.of("Windows 11"))
        assertEquals(SystemKind.Linux, SystemKind.of("Linux"))
    }
}
