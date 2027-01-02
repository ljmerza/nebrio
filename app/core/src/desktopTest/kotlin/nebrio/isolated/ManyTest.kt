package nebrio.isolated

import nebrio.manage.testing.Bed
import nebrio.model.wire.*
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/** The most there may be of what is kept for isolated sessions, and folder names written to mislead. */
class ManyTest : Base() {
    private fun choices(b: Bed, edit: (JsonObject) -> Unit) = b.live.event(b.fx("isolated_choices_changed") { edit(it.o("choices")) })
    private fun many(a: JsonArray, n: Int, edit: (JsonObject, Int) -> Unit) = JsonArray(ArrayList<JsonValue>((1..n).map { i -> (a.items.first() as JsonObject).copyDeep().also { edit(it, i) } }))

    @Test fun `thirty lists of a hundred names and fifty presets are all there, in the settings and in the form`() {
        val b = Bed(edit = everything()).closing(); val sc = b.app.isolatedSettings(b.key).closing(); b.until("there") { sc.picture.value.lists != null }
        choices(b) { c ->
            c["lists"] = many(c.a("lists"), 30) { l, n -> l["listId"] = jstr("sl-$n"); l["name"] = jstr("List $n"); l["places"] = many(l.a("places"), 100) { p, i -> p["name"] = jstr("p$i.list$n.example.org") } }
            c["presets"] = many(c.a("presets"), 50) { p, n -> p["presetId"] = jstr("ps-$n"); p["name"] = jstr("Preset $n") }
        }
        b.until("all") { sc.picture.value.lists?.size == 30 && sc.picture.value.presets?.size == 50 }
        val sh = b.app.talk.sheet; sh.begin(b.key, "/home/priya/code/choirbook", "Sort the photos", emptyList()); b.until("open") { sh.picture.value?.sealedOffer?.can == true }; sh.sealed(true); b.until("its form") { sh.picture.value?.isolated?.presets?.size == 50 }
        sh.isolatedReach(IsolatedReach.Places); assertEquals(30, sh.picture.value!!.isolated!!.lists.size)
        // Of all these a start, and a preset, names ten.
        val form = { sh.picture.value!!.isolated!! }; for (n in 1..11) sh.isolatedList("sl-$n", true)
        assertEquals((1..10).map { "sl-$it" }, form().lists.filter { it.chosen }.map { it.listId }); assertEquals(WordsIsolated.listsFull, form().listsFull)
        sh.isolatedList("sl-1", false); assertEquals(null, form().listsFull); sh.isolatedList("sl-11", true); assertTrue(form().lists.first { it.listId == "sl-11" }.chosen)
        sc.newPreset(); b.until("a new one") { sc.picture.value.editing != null }; sc.reach(IsolatedReach.Places); for (n in 1..11) sc.list("sl-$n", true)
        b.until("ten and no more") { sc.picture.value.editing!!.form.let { it.listsFull != null && it.lists.filter { l -> l.chosen }.map { l -> l.listId } == (1..10).map { n -> "sl-$n" } } }
    }

    @Test fun `a folder whose name turns the letters around is shown with that taken out, seen and read out`() {
        val b = Bed(edit = everything()).closing(); val sc = b.app.isolatedSettings(b.key).closing()
        choices(b) { c -> (c.a("presets").items[0] as JsonObject).let { p -> p["forFolder"] = jstr("/home/priya/code/\u202Egpj.exe"); p.o("what")["readFolders"] = jarr(jstr("/home/priya/\u2066fonts")) } }
        b.until("there") { sc.picture.value.presets?.any { "gpj.exe" in it.toString() } == true }
        assertTrue(sc.picture.value.presets.toString().none { it in "\u202A\u202B\u202C\u202D\u202E\u2066\u2067\u2068\u2069" }, sc.picture.value.presets.toString())
    }
}
