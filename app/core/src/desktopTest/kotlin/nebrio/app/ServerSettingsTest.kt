package nebrio.app

import nebrio.isolated.IsolatedSettings
import nebrio.manage.testing.Bed
import nebrio.model.wire.JsonObject
import nebrio.testing.*
import nebrio.testing.say.*
import org.junit.Test

/** A server's settings for isolated sessions. */
class ServerSettingsTest : Base() {
    private fun bed(vararg without: String, edit: (JsonObject) -> Unit = {}): Bed = Bed(edit = { everything(*without)(it); edit(it) }).closing().also { b -> b.until("live") { b.app.connections.view(b.key)!!.value.live } }
    private fun Bed.settings(): IsolatedSettings { val sc = app.isolatedSettings(key).closing(); until("here") { sc.picture.value.presets != null || sc.picture.value.state != null }; return sc }
    /** Refused with [question] until a yes comes, then [ok]. */
    private fun Bed.asks(type: String, question: String, ok: String) { refuse(type) { r -> if (r.members["confirmed"].let { it == null || r.a("confirmed").items.isEmpty() }) refused(question) else null }; answer(type) { ok(ok) } }

    // ---- the newest model, speech on the server

    @Test fun `T-4·1 the switch says what it costs`() {
        val b = bed(); val sc = b.app.newestModel(b.key).closing(); b.until("here") { sc.picture.value?.switch?.offer?.can == true }; assertFalse(sc.picture.value!!.switch.on); assertTrue("reads the whole conversation again" in sc.picture.value!!.switch.says)
        b.answer("settings.change") { b.ok("settings.change.answer") }; sc.set(true); b.until("sent") { b.requestsOf("settings.change").singleOrNull()?.s("setting") == "newest_model" }
    }

    @Test fun `T-5·3 TS-22 a server's recogniser is fetched at the size shown, stopped, says why it failed, and is taken away after a question`() {
        val b = bed(); b.live.event("speech_changed~can-fetch"); val sc = b.app.speech(b.key).closing(); b.until("can") { sc.picture.value.fetch.can }; assertEquals(b.fx("speech_changed~can-fetch").o("speech").s("credit"), sc.picture.value.credit); val shown = b.app.connections.view(b.key)!!.value.picture!!.speech!!.state as nebrio.model.speech.SpeechStatus.State.CanFetch
        b.answer("speech.fetch") { b.ok("speech.fetch.answer") }; sc.fetch(); b.until("sent") { b.requestsOf("speech.fetch").size == 1 }; assertEquals(shown.bytes.toString(), b.requestsOf("speech.fetch").single().members["bytes"]!!.text())
        b.live.event("speech_changed~fetching"); b.until("progress") { sc.picture.value.progress != null && sc.picture.value.stop.can }; b.answer("speech.fetch.stop") { b.ok("speech.fetch.stop.answer") }; sc.stop(); b.until("stopped") { b.requestsOf("speech.fetch.stop").size == 1 }
        b.live.event("speech_changed~wrong-file"); b.until("why") { "wrong file" in sc.picture.value.says && sc.picture.value.fetch.can }; b.live.event("speech_changed~cannot-wrong-kind"); b.until("cannot") { !sc.picture.value.fetch.can && "computer like this" in sc.picture.value.says }
        b.live.event("speech_changed"); b.until("own") { sc.picture.value.remove.can }; b.answer("speech.remove") { b.ok("speech.remove.answer") }; sc.remove(); b.until("asked") { sc.picture.value.question != null }; assertEquals(0, b.requestsOf("speech.remove").size); sc.yes(); b.until("removed") { b.requestsOf("speech.remove").size == 1 }
        b.live.event("speech_changed~found"); b.until("found") { "a recogniser it had already" in sc.picture.value.says }; assertEquals(null, sc.picture.value.credit); assertFalse(sc.picture.value.remove.can)
    }
}
