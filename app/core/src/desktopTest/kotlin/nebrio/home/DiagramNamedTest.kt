package nebrio.home

import nebrio.model.wire.JsonObject
import nebrio.testing.Base
import nebrio.testing.a
import nebrio.testing.jbool
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.s
import nebrio.testing.set
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/** Where there is room for a few words only, a diagram is named, not written out (DESIGN §10.28). */
class DiagramNamedTest : Base() {
    private val fence = "```mermaid\nflowchart TD\nA[Tide] --> B[Curve]\n```"
    private fun text(t: String) = jobj("text" to jstr(t), "cut" to jbool(false), "covered" to jbool(false), "cleaned" to jbool(false))

    private fun Kit.card(suffix: String) = app.home.picture.value.groups.flatMap { it.cards }.firstOrNull { it.sessionId.value.endsWith(suffix) }

    @Test fun `last words with a diagram say "a diagram" on the card and in the notification`() {
        val k = Kit().closing(); val p = k.pair(sessions = listOf("spokes"))
        k.eventually("the card") { k.card("spokes") != null }
        val s = Kit.session("spokes"); Kit.state(s, "at_rest", "outcome" to "done")
        s["lastWords"] = text("So the levels go: $fence"); s["lastReadableAt"] = jnum(T0 + 5_000)
        p.live.event(Kit.changed(s))
        k.eventually("on the card") { k.card("spokes")!!.now?.text == "So the levels go: a diagram" }
        val id = "out|${p.key.value}|${Kit.sid("spokes").value}"
        k.w.until("told", 5_000) { k.app.alerts.notifications.value.any { it.id == id } }
        assertEquals("So the levels go: a diagram", k.app.alerts.notifications.value.first { it.id == id }.text)
        assertFalse(k.card("spokes")!!.spoken.contains("flowchart"))
    }

    @Test fun `a plan that begins with a diagram says so on the card, in the notification and on the widget`() {
        val k = Kit().closing()
        val p = k.pair(sessions = listOf("tariffs"), edit = { snap -> snap.a("sessions").items.forEach { s -> (s as JsonObject).a("asks").items.forEach { a -> (a as JsonObject)["short"] = text(fence) } } })
        k.eventually("the card") { k.card("tariffs")?.now?.text == "a diagram" }
        k.eventually("told") { k.app.alerts.notifications.value.any { it.text.contains("a diagram") } }
        k.eventually("on the widget") { k.app.widget.picture.value.servers.flatMap { it.rows }.any { it.short.text == "a diagram" } }
        assertFalse(k.app.alerts.notifications.value.any { "mermaid" in it.text || "flowchart" in it.text })
    }
}
