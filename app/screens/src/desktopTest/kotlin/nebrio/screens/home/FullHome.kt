package nebrio.screens.home

import nebrio.model.common.SessionId
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonObject
import nebrio.model.wire.JsonValue
import nebrio.screens.T0
import nebrio.testing.a
import nebrio.testing.copyDeep
import nebrio.testing.jarr
import nebrio.testing.jbool
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set

/**
 * A server with work of every kind Home shows: sessions with helpers and isolated sessions under them, a line that waits for places, and one that is told its end is near. Made from [HarbourHome]'s.
 */
object FullHome {
    const val chart = HarbourHome.CHART
    const val tides = HarbourHome.TIDES
    const val isolated = "15010001-icons"
    const val deeper = "15010002-shrink"
    const val asks = "15010003-asks"
    const val rested = "15010004-rested"
    const val told = "15010005-told"
    val features = listOf("sealed", "sealed_less", "isolated_choices", "scheduled_messages")

    fun text(t: String) = HarbourHome.words(t)
    fun by(id: String) = jobj("kind" to jstr("session"), "sessionId" to jstr(id))
    fun session(snap: JsonObject, id: String) = HarbourHome.session(snap, id)
    fun sid(id: String) = SessionId(id)

    fun knows(snap: JsonObject, vararg more: String) {
        val l = snap.o("server").a("features").items
        for (f in more) if (l.none { (it as? nebrio.model.wire.JsonString)?.value == f }) l.add(jstr(f))
    }

    fun forgets(snap: JsonObject, vararg which: String) {
        snap.o("server").a("features").items.removeIf { (it as? nebrio.model.wire.JsonString)?.value in which }
    }

    fun helper(id: String, purpose: String, state: String = "running", parent: String? = null): JsonObject =
        jobj("helperId" to jstr(id), "purpose" to text(purpose), "startedAt" to jnum(T0 - 60_000), "state" to jstr(state), "tokens" to jnum(100)).also { h -> if (parent != null) h["parent"] = jstr(parent) }

    fun waiting(id: String, place: Int?, name: String, by: JsonObject, state: JsonObject = jobj("kind" to jstr("waiting")), folder: String = "/home/owner/moorings", onCopy: Boolean = true): JsonObject =
        jobj("waitId" to jstr(id), "name" to text(name), "folder" to jstr(folder), "minutes" to jnum(30), "onCopy" to jbool(onCopy), "startedBy" to by,
            "joinedAt" to jnum(T0 - 300_000), "state" to state).also { w -> if (place != null) w["place"] = jnum(place.toLong()) }

    fun line(vararg w: JsonObject, running: Int = 3) = jobj("running" to jnum(running.toLong()), "waiting" to jarr(*w))

    fun sealed(minutes: Int, network: String? = null, clean: String = "no", told: Boolean = false, more: Int? = 210): JsonObject =
        jobj("network" to jstr(if (network == null) "internet_only" else "less"), "setAside" to jarr(), "endsAt" to jnum(T0 + minutes * 60_000L)).also { s ->
            if (network != null) s["less"] = jobj("network" to jstr(network), "clean" to jstr(clean))
            if (told) s["endToldAt"] = jnum(T0)
            if (more != null) s["moreMinutes"] = jnum(more.toLong())
        }

    /** Nothing told yet of any end; [editTold]: one session's end is near, and it was told so. */
    fun edit(snap: JsonObject) = fill(snap, told = false)
    fun editTold(snap: JsonObject) = fill(snap, told = true)

    private fun fill(snap: JsonObject, told: Boolean) {
        HarbourHome.edit(snap)
        knows(snap, *features.toTypedArray())
        val list = snap.a("sessions").items
        val activity = snap.o("activity")
        fun copy(from: String, id: String, name: String, starter: String?, edit: (JsonObject) -> Unit) {
            val s = session(snap, from).copyDeep()
            s["id"] = jstr(id); s["shortId"] = jstr(id.take(4)); s.o("name").o("text")["text"] = jstr(name)
            s["startedBy"] = starter?.let(::by)
            for (x in s.a("asks").items) { val a = x as JsonObject; a["id"] = jstr("ask-$id"); a["sessionId"] = jstr(id) }
            edit(s); list.add(s as JsonValue)
            (activity.members[from] as? JsonObject)?.let { act -> activity[id] = act.copyDeep().also { it["helpers"] = jarr() } }
        }
        session(snap, chart)["startedBy"] = jobj("kind" to jstr("computer"))
        (activity.members[chart] as JsonObject)["helpers"] = jarr(helper("agent-b11", "Check the rounding rules"),
            helper("agent-b12", "Read the old exporter", parent = "agent-b11"), helper("agent-b13", "Already back", state = "succeeded"))
        copy(chart, isolated, "Draw the icons again", chart) { it["sealed"] = sealed(125, "maker_only", "own_left_out") }
        copy(chart, deeper, "Shrink the pictures", isolated) { it["sealed"] = sealed(40) }
        copy(HarbourHome.BERTHS, asks, "Try the new parser", chart) { it["sealed"] = sealed(50, "places") }
        copy(HarbourHome.JACKETS, rested, "Count the unused strings", chart) { it["sealed"] = sealed(20).also { x -> x["overBecause"] = jstr("finished") } }
        if (told) copy(tides, this.told, "Sort the apple photos by variety", null) { it["sealed"] = sealed(9, told = true) }
        snap["sealedLine"] = line(waiting("wait-1", 1, "Write the change log", by(chart)), waiting("wait-2", 2, "Update the readme", jobj("kind" to jstr("computer")), onCopy = false))
    }

    /** Two schedules of the contract's own sample, for the page of what waits. */
    fun later(snap: JsonObject) {
        val all = nebrio.testing.Fixtures.obj("schedules_changed").a("schedules").items
        snap["schedules"] = JsonArray(all.filterTo(ArrayList()) { (it as JsonObject).s("id") in setOf("sch-backup-1", "sch-w") })
    }
}
