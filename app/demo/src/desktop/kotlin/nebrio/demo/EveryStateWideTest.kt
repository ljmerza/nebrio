package nebrio.demo

import nebrio.platform.Here
import org.junit.Test
import java.io.File

/** The desktop app in its states, for looking through: the part of `:demo:states` that isn't a phone's. */
class EveryStateWideTest {
    private val to = File(System.getProperty("nebrio.demo.states") ?: "${Pictures.taken}/states").also { it.mkdirs() }
    private fun shot(name: String, shows: String, session: String, details: Boolean = false) = WidePicture(Pictures.morning(), Made::states).use { w ->
        Here.twelveHours = true
        try { w.look(name, session, details).save(to); File(to, "$name.line").writeText("$name.png\t$shows\n") } finally { Here.twelveHours = false }
    }

    @Test(timeout = 300_000) fun working() = shot("62-desktop-session", "Desktop: the list, a session and its details", "s-work", details = true)
    @Test(timeout = 300_000) fun asking() = shot("63-desktop-question", "Desktop: a session that needs input", "s-cmd")
}
