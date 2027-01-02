package nebrio.screens

import androidx.compose.ui.unit.dp
import atlas.Pointing
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import nebrio.model.device.LastScreen
import nebrio.model.device.PaneContent

/** The panes' widths, decided in one place: the core's units made room on the screen, and the details' own width. */
class PanesTest {
    private fun kit(f: (Kit, Panes) -> Unit) = Kit(desktop = true, pointing = Pointing.Pointer).use { f(it, Panes()) }

    @Test fun `a device that offers one place at a time keeps to one however wide it is`() = kit { k, p ->
        for (w in listOf(360, 899, 1600)) p.stand(k.app.window, Room.One, w.dp, 800.dp, 1f).let { assertEquals(Room.One, it.room); assertNull(it.list) }
    }

    @Test fun `under nine hundred units one at a time, from there the list beside the rest`() = kit { k, p ->
        assertEquals(Room.One, p.stand(k.app.window, Room.SideBySide, 899.dp, 800.dp, 1f).room)
        assertEquals(Panes.Stand(Room.SideBySide, 360.dp, null, 540.dp, 1f), p.stand(k.app.window, Room.SideBySide, 900.dp, 800.dp, 1f))
        assertEquals(Room.One, p.stand(k.app.window, Room.SideBySide, 1300.dp, 800.dp, 2f).room, "larger words need a wider window")
        assertEquals(540.dp, p.stand(k.app.window, Room.SideBySide, 1400.dp, 800.dp, 2f).list, "and a wider list")
    }

    @Test fun `three stand side by side, and where the window is too small for them the pane narrows, then the list goes`() = kit { k, p ->
        val a = k.pair(edit = Kit::calm)
        k.app.home.nav.open(LastScreen.Screen.Session(a.key, k.app.connections.view(a.key)!!.value!!.picture!!.sessions.keys.first()))
        k.app.window.openPane(PaneContent.Changes)
        fun at(w: Int) = p.stand(k.app.window, Room.SideBySide, w.dp, 800.dp, 1f).let { Triple(it.list, it.session, it.pane) }
        assertEquals(Triple(360.dp, 800.dp, 440.dp), at(1600))
        assertEquals(Triple(360.dp, 360.dp, 380.dp), at(1100))
        assertEquals(Triple(null, 620.dp, 280.dp), at(900))
    }

    @Test fun `lines are dragged by parts of a unit and nothing is lost, and widths stay within their bounds`() = kit { k, p ->
        p.stand(k.app.window, Room.SideBySide, 1600.dp, 800.dp, 1f)
        repeat(100) { p.dragList(k.app.window, 0.5.dp, 1f) }
        assertEquals(410, k.app.window.picture.value.listWidth)
        repeat(100) { p.dragList(k.app.window, (-0.5).dp, 1f) }
        assertEquals(360, k.app.window.picture.value.listWidth)
        p.dragList(k.app.window, (-1000).dp, 1f); assertEquals(220, k.app.window.picture.value.listWidth)
        p.dragPane(k.app.window, (-3000).dp, 1f); assertEquals(1200, k.app.window.picture.value.layout.paneWidth)
    }

    @Test fun `the details narrow before the session does, then step aside, and keep what they were dragged to`() {
        val p = Panes()
        assertEquals(340.dp, p.details(Room.SideBySide, 1200.dp, 1f))
        assertEquals(280.dp, p.details(Room.SideBySide, 700.dp, 1f), "the session keeps 420")
        assertNull(p.details(Room.SideBySide, 600.dp, 1f), "180 is under their least")
        p.dragDetails((-60).dp, 340.dp)
        assertEquals(400.dp, p.details(Room.SideBySide, 1200.dp, 1f))
        assertNull(p.aside(Room.One, 1600.dp, 1f))
    }
}
