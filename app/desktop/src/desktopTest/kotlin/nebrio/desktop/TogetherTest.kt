package nebrio.desktop

import nebrio.home.WordsAlerts
import nebrio.home.WordsHome
import nebrio.home.WordsPairing
import nebrio.talk.WordsTalkFrame
import nebrio.together.Bed
import nebrio.together.obj
import nebrio.together.play
import nebrio.together.say
import nebrio.together.turn
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.util.concurrent.TimeUnit

/** The desktop app's real window (its own `main`, worked by a real mouse and keyboard as in [RealWindowTest]) with the real server: started, one session, one ask, the end. */
class TogetherTest : Bed() {
    private val s = Substitutes().apply { secretTool() }
    private val real = RealWindow(s)
    @Before fun staged() = real.open()
    @After fun away() { real.close(); s.close() }

    @Test fun `the window pairs by the real link, starts a session, allows what it asks, and quits while the session stays`() {
        val h = host { h ->
            h.project("shop")
            h.play("claude", play(turn("begin", obj("tool" to "Bash", "input" to obj("command" to "touch one.txt", "description" to "Makes a file"), "ask" to obj(), "output" to "ok"), say("The file is there."))))
        }
        val app = real.App(h.link())
        app.waitFor(WordsPairing.questionTitle, 60_000)
        Thread.sleep(700)   // Pair is armed a moment after its question shows
        app.click(WordsPairing.agree)
        app.waitFor(WordsPairing.toItsSessions); app.click(WordsPairing.toItsSessions)
        app.waitFor("attic-box", 60_000)
        app.shot("together_paired")
        app.click(WordsHome.newSession)
        app.waitFor(WordsTalkFrame.start)
        app.click(WordsTalkFrame.takeFolder)
        app.waitFor("shop")
        app.click("shop")
        app.waitFor("/projects/shop")
        app.waitFor("Effort")   // the folder's own models are in, and nothing on the sheet moves any more
        Thread.sleep(700)
        app.click(WordsTalkFrame.task)
        app.type("begin")
        app.until("a task written") { app.has("begin") }
        app.shot("together_start")
        app.click(WordsTalkFrame.start)
        app.waitFor("touch one.txt", 60_000)
        app.shot("together_ask")
        assertTrue(app.ask("title"), app.ask("title").contains(WordsHome.needYou(1)))
        Thread.sleep(700)   // as a person reads it
        app.click("Approve")
        app.waitFor("Approved", 40_000)
        app.waitFor("The file is there.", 40_000)
        app.until("nothing waits") { !app.ask("title").contains(WordsHome.needYou(1)) }
        assertTrue("nothing is told that isn't so", !app.has(WordsAlerts.menuWaiting))
        app.shot("together_done")

        // Quit from the window: the program ends by itself, and the session goes on at the computer.
        runCatching { app.ctrl('q') }   // it may be gone before it can say it heard
        assertTrue("it ended", app.p.waitFor(20, TimeUnit.SECONDS))
        assertEquals(app.log.readText().takeLast(2000), 0, app.p.exitValue())
        assertTrue("the agent runs on: ${h.screens()}", h.screens().any { it.contains("The file is there.") })

        // Started again it is on that session, paired still, with what was said there.
        val again = real.App()
        again.waitFor("The file is there.", 60_000)
        again.waitFor(WordsTalkFrame.iconTerminal)
    }
}
