package nebrio.app

import nebrio.manage.testing.Bed
import nebrio.model.wire.*
import nebrio.talk.StartSheet
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/** The standard model a new session starts with (T-4.2). */
class StandardModelTest : Base() {
    private val choirbook = "/home/priya/code/choirbook"
    private fun bed(vararg without: String, edit: (JsonObject) -> Unit = {}) = Bed(edit = { everything(*without)(it); edit(it) }).closing()
    private val Bed.sh: StartSheet get() = app.talk.sheet
    private fun Bed.open(folder: String = choirbook): StartSheet {
        until("connected") { app.connections.view(key)!!.value.live }
        app.talk.sheet.begin(key, folder, "Sort the photos", emptyList()); until("open") { sh.picture.value?.sealedOffer?.can == true }
        sh.sealed(true); until("the form") { sh.picture.value?.isolated != null }; return sh
    }

    @Test fun `T-4·2 a new session starts at the standard, named, whatever the last one had, and sends no model unless one is picked`() {
        val b = bed(); val sh = b.open(); sh.sealed(false); b.until("models") { sh.picture.value!!.models?.models?.isNotEmpty() == true }
        val id = sh.picture.value!!.models!!.models.first().id; sh.takeModel(id); sh.pickEffort("high"); b.until("can") { sh.picture.value!!.start.can }; sh.start()
        b.until("sent") { b.requestsOf("session.start").size == 1 }; b.until("closed") { sh.picture.value == null }
        sh.begin(b.key, choirbook, "Again", emptyList()); b.until("models again") { sh.picture.value?.standardModel != null }
        assertEquals(null, sh.picture.value!!.model); assertTrue(sh.picture.value!!.standardModel!!.startsWith("Default ("))
        b.until("can") { sh.picture.value!!.start.can }; sh.start(); b.until("sent again") { b.requestsOf("session.start").size == 2 }
        val r = b.requestsOf("session.start").last(); assertEquals(null, r.members["model"]); assertEquals(null, r.members["effort"])
    }
}
