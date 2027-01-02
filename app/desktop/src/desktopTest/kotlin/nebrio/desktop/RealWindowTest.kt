package nebrio.desktop

import nebrio.home.WordsHomeFrame
import nebrio.home.WordsPairing
import nebrio.model.connection.Address
import nebrio.talk.WordsTalkFrame
import nebrio.testing.FakeServer
import nebrio.testing.a
import nebrio.testing.s
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.awt.EventQueue
import java.awt.Point
import java.awt.Rectangle
import java.awt.Robot
import java.awt.Window
import java.awt.event.InputEvent
import java.awt.event.KeyEvent
import java.io.File
import java.util.concurrent.TimeUnit
import javax.accessibility.AccessibleContext

/**
 * The desktop app's real window: its own `main`, started as a program of its own on a display (`desktop/stage`:
 * Xwayland over a made-up compositor, on this computer alone), and worked by a real mouse and keyboard. What is on screen
 * is found as a screen reader finds it. Paired by the link a second start hands over; a session opened and written to;
 * the window taken from the system without a word and started again where it was; closed and quit.
 *
 * Skipped where there is no Xwayland or no Python to stage it (the build hands in where they are).
 */
class RealWindowTest {
    private val s = Substitutes().apply { secretTool() }
    private val attic = FakeServer(name = "attic-box")
    private val gate = attic.gate()
    private val here = Address("127.0.0.1", gate.address.port).also { attic.reportedAddresses = listOf(it) }
    private val real = RealWindow(s)

    @Before fun staged() = real.open()

    @After fun end() {
        real.close()
        runCatching { gate.close() }; runCatching { attic.close() }
        s.close()
    }

    @Test(timeout = 600_000) fun `the app's own window, worked by mouse and keys, taken by the system and started again where it was`() {
        val app = real.App()
        app.waitFor(WordsPairing.title, 60_000)
        app.shot("cold")

        // A link pressed in a browser starts the app again: the second start hands it over and ends.
        val second = real.App(attic.link(listOf(here)), hands = false)
        assertTrue("the second start ended", second.p.waitFor(60, TimeUnit.SECONDS))
        assertEquals(second.log.readText(), 0, second.p.exitValue())
        app.waitFor(WordsPairing.questionTitle)
        app.shot("asked")
        Thread.sleep(700)   // Pair is armed a moment after its question shows
        app.click(WordsPairing.agree)
        app.waitFor(WordsPairing.toItsSessions)
        app.shot("paired")
        // What waits there comes in above the button and moves it, maybe under the very press: whoever missed it presses again.
        app.until("its sessions") { app.has("choirbook") || run { if (app.has(WordsPairing.toItsSessions)) app.ask("click ${WordsPairing.toItsSessions}"); Thread.sleep(500); false } }
        app.until("the title counts what waits") { Regex("needs? input").containsMatchIn(app.ask("title")) }

        // A session opened with the mouse and written to with the keyboard.
        app.wheelTo("Docs refresh, in choirbook")
        app.click("Docs refresh, in choirbook")
        app.waitFor(WordsTalkFrame.iconTerminal)
        app.shot("session")
        app.click(WordsTalkFrame.writeHere)
        app.type("Thanks, merge them")
        app.waitFor("Thanks, merge them")
        app.ask("key " + KeyEvent.VK_ENTER)
        app.until("sent") { attic.requests.any { it.s("type") == "message.send" && it.s("text") == "Thanks, merge them" } }

        // The terminal, typed into.
        app.click(WordsTalkFrame.iconTerminal)
        app.until("the terminal opened") { attic.terminals.any { it.open } }
        app.waitFor("34 passed, 2 failed")
        app.click("34 passed, 2 failed")
        app.type("ls scores")
        app.until("typed") { attic.terminals.last().typed.joinToString("") == "ls scores" }
        app.shot("terminal")

        // The computer goes away and comes back; the window says so meanwhile.
        gate.refuse(); attic.openLives().forEach { it.drop() }
        app.waitFor("Can't reach attic-box", 60_000)
        app.shot("away")
        gate.reopen()
        app.until("back", 90_000) { !app.has("Can't reach attic-box") }

        // Made narrow it shows one screen; its place is kept.
        app.ask("place 200 40 480 640")
        app.until("one screen") { app.has("Back") && !app.has(WordsHomeFrame.iconSettings) }
        app.waitFor("34 passed, 2 failed")   // the terminal is opened anew after the computer came back
        app.shot("narrow")
        Thread.sleep(1500)

        // Left alone, it gives back what drawing took (memoryArgs in build.gradle.kts); nothing asks it to here.
        val most = app.most
        val rest = System.nanoTime(); val held = ArrayList<Long>()
        while ((System.nanoTime() - rest) / 1_000_000_000 < 60) { held += app.held(); Thread.sleep(1000) }
        println("NUMBERS the desktop: at most $most MB during the day; left alone, second by second: $held; then " + app.ask("memory"))
        assertTrue("at rest it holds little: $held", held.takeLast(5).max() < 600)

        // Taken by the system without a word, and started again: the same place, the same session.
        app.kill()
        val again = real.App()
        again.waitFor(WordsTalkFrame.iconTerminal, 60_000)
        assertEquals("200 40 480 640", again.ask("place"))
        again.until("back on the line") { attic.openLives().isNotEmpty() }
        again.shot("again")

        // Ctrl+Q quits: the program ends by itself, and nothing it started is left.
        again.click("Back")
        again.waitFor(WordsHomeFrame.iconSettings)
        again.ctrl(',')
        again.waitFor(WordsHomeFrame.thisApp)
        again.shot("settings")
        runCatching { again.ctrl('q') }   // it may be gone before it can say it heard
        assertTrue("it ended", again.p.waitFor(20, TimeUnit.SECONDS))
        assertEquals(again.log.readText().takeLast(2000), 0, again.p.exitValue())

        // Quit from the front, it starts again on that page too.
        val third = real.App()
        third.waitFor(WordsHomeFrame.thisApp, 60_000)
        assertEquals("nothing sent twice", 1, attic.requests.count { it.s("type") == "message.send" })
    }
}

/**
 * The hands and the eyes in the app's own process: it runs the app's `main`, then does what each line of its input asks,
 * with AWT's Robot (the display's own mouse and keyboard) at the places the window's accessibility tree gives.
 */
object RealHands {
    private class Seen(val words: String, val at: Rectangle)

    private fun <T> onWindow(f: () -> T): T { var r: Result<T>? = null; EventQueue.invokeAndWait { r = runCatching(f) }; return r!!.getOrThrow() }

    // (Compose's own text answers an error for a moment while a text field is new: such a node is read without it.)
    private fun seen(): List<Seen> = onWindow {
        val out = ArrayList<Seen>()
        fun walk(c: AccessibleContext, depth: Int) {
            if (depth > 80) return
            val words = listOfNotNull(c.accessibleName, c.accessibleDescription, runCatching { c.accessibleText?.let { t -> (0 until t.charCount).joinToString("") { t.getAtIndex(1, it).orEmpty() } } }.getOrNull()).filter { it.isNotBlank() }.distinct().joinToString(" | ")
            val at = c.accessibleComponent?.let { k -> runCatching { Rectangle(k.locationOnScreen, k.size) }.getOrNull() }
            if (words.isNotEmpty() && at != null && at.width > 0 && at.height > 0) out += Seen(words, at)
            for (i in 0 until c.accessibleChildrenCount) c.getAccessibleChild(i)?.accessibleContext?.let { walk(it, depth + 1) }
        }
        Window.getWindows().filter { it.isShowing }.forEach { w -> w.accessibleContext?.let { walk(it, 0) } }
        out
    }

    @JvmStatic fun main(args: Array<String>) {
        Thread({ nebrio.desktop.main(args) }, "app").start()
        val robot = Robot().apply { autoDelay = 15 }
        fun press(vararg keys: Int) { keys.forEach(robot::keyPress); keys.reversed().forEach(robot::keyRelease) }
        for (line in generateSequence(::readlnOrNull)) {
            val what = line.substringBefore(' '); val rest = line.substringAfter(' ', "")
            val said = runCatching {
                when (what) {
                    "has" -> if (seen().any { rest in it.words }) "yes" else "no"
                    "all" -> seen().joinToString(" ¦ ") { it.words.replace('\n', ' ').take(100) + " @" + it.at.run { "$x,$y ${width}x$height" } }.take(12_000)
                    // The last that says it exactly, else the last that says it at all: what is in front is drawn after.
                    // A page that still settles moves its buttons: pressed only where the place is the same at two looks, a tenth of a second apart.
                    "click" -> {
                        fun place() = seen().let { all -> all.lastOrNull { it.words == rest } ?: all.lastOrNull { rest in it.words } }?.at
                        var at = place()
                        for (look in 1..50) { Thread.sleep(100); val now = place(); if (now == at) break; at = now }
                        at?.let {
                            robot.mouseMove(it.x + it.width / 2, it.y + it.height / 2); robot.mousePress(InputEvent.BUTTON1_DOWN_MASK); robot.mouseRelease(InputEvent.BUTTON1_DOWN_MASK); "ok"
                        } ?: "not there"
                    }
                    // At a place in the window: x, y, and how many notches down.
                    "wheel" -> rest.split(' ').map(String::toInt).let { (x, y, notches) -> robot.mouseMove(x, y); robot.mouseWheel(notches); robot.waitForIdle(); "ok" }
                    "type" -> { for (c in rest) if (c.isUpperCase()) press(KeyEvent.VK_SHIFT, KeyEvent.getExtendedKeyCodeForChar(c.code)) else press(KeyEvent.getExtendedKeyCodeForChar(c.code)); "ok" }
                    "ctrl" -> { press(KeyEvent.VK_CONTROL, KeyEvent.getExtendedKeyCodeForChar(rest[0].code)); "ok" }
                    "title" -> onWindow { Window.getWindows().filterIsInstance<java.awt.Frame>().first { it.isShowing }.title }
                    // The window moved and made another size (there is no window manager here to drag it by), or where it is.
                    "place" -> onWindow { Window.getWindows().first { it.isShowing }.let { w ->
                        if (rest.isNotEmpty()) rest.split(' ').map(String::toInt).let { (x, y, wide, high) -> w.setBounds(x, y, wide, high) }
                        w.bounds.run { "$x $y $width $height" } } }
                    "memory" -> { repeat(3) { System.gc(); Thread.sleep(200) }
                        val heap = Runtime.getRuntime().let { it.totalMemory() - it.freeMemory() } / 1_048_576
                        val held = File("/proc/self/status").readLines().first { it.startsWith("VmRSS") }.filter(Char::isDigit).toLong() / 1024
                        "$heap MB of the app's own things in ${Runtime.getRuntime().totalMemory() / 1_048_576} MB of heap, $held MB held of the computer" }
                    "key" -> { press(rest.toInt()); "ok" }
                    "shot" -> { robot.waitForIdle(); val s = java.awt.Toolkit.getDefaultToolkit().screenSize
                        javax.imageio.ImageIO.write(robot.createScreenCapture(Rectangle(Point(0, 0), s)), "png", File(rest)); "ok" }
                    else -> "what?"
                }
            }.getOrElse { it.printStackTrace(); "failed: $it" }
            println("> " + said.replace('\n', ' '))
        }
    }
}
