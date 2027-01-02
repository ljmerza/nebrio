package nebrio.manage.testing

import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonObject
import nebrio.testing.copyDeep
import nebrio.testing.jarr
import nebrio.testing.jbool
import nebrio.testing.jnum
import nebrio.testing.jobj
import nebrio.testing.jstr
import nebrio.testing.o
import nebrio.testing.s
import nebrio.testing.set

/** The present snapshot as the made-up server would send it (times moved, its own identity). */
fun Bed.snapshotNow(): JsonObject = s.snapshot(live.device.deviceId)

/** Sends `agent_changed` for the agent [which], made from the snapshot's own entry and [edit]. */
fun Bed.agent(which: String = "claude_code", edit: (JsonObject) -> Unit) {
    val a = (snapshotNow().members["agents"] as JsonArray).items.map { it as JsonObject }.first { it.s("agent") == which }.copyDeep()
    edit(a)
    live.event(jobj("type" to jstr("agent_changed"), "agent" to a))
}

/** Sends `session_changed` for session [id] from the snapshot, edited. */
fun Bed.session(id: String, edit: (JsonObject) -> Unit) {
    val x = (snapshotNow().members["sessions"] as JsonArray).items.map { it as JsonObject }.first { it.s("id") == id }.copyDeep()
    edit(x)
    live.event(jobj("type" to jstr("session_changed"), "session" to x))
}

/** Sends `server_changed` from the snapshot's server, edited. */
fun Bed.serverFacts(edit: (JsonObject) -> Unit) {
    val x = snapshotNow().o("server").copyDeep()
    edit(x)
    live.event(jobj("type" to jstr("server_changed"), "server" to x))
}

/** Sends `providers_changed` from the snapshot's providers, edited. */
fun Bed.providers(edit: (List<JsonObject>) -> List<JsonObject>) {
    val l = (snapshotNow().members["providers"] as JsonArray).items.map { (it as JsonObject).copyDeep() }
    live.event(jobj("type" to jstr("providers_changed"), "providers" to jarr(*edit(l).toTypedArray())))
}

/** Edits the snapshot's agent entry [which] (for a [Bed]'s `edit`). */
fun JsonObject.agentIn(which: String = "claude_code"): JsonObject =
    (members["agents"] as JsonArray).items.map { it as JsonObject }.first { it.s("agent") == which }

fun fine(plan: String = "Max") = jobj("state" to jstr("fine"), "via" to jstr("plan"), "plan" to jstr(plan))

fun window(which: String, used: Long, resetsAt: Long, atLimit: Boolean = false, minutes: Long = if (which == "week") 10080 else 300) =
    jobj("which" to jstr(which), "lengthMinutes" to jnum(minutes), "usedPercent" to jnum(used), "resetsAt" to jnum(resetsAt), "atLimit" to jbool(atLimit))

fun readAllowance(readAt: Long, vararg windows: JsonObject) =
    jobj("state" to jstr("read"), "readAt" to jnum(readAt), "trust" to jstr("fresh"), "windows" to jarr(*windows), "perModel" to jobj("state" to jstr("missing")))

/**
 * The cards about [server] as Home shows them now: managing words them ([nebrio.manage.Standing.cards]); Home keeps which are
 * put away (Home's dismissals in `home.json`, with the same tolerance Home draws by).
 */
fun Bed.cards(server: nebrio.model.common.ServerKey = key): List<nebrio.manage.TroubleCard> =
    m.standing.cards(server).value.filter { c -> c.dismissKey.isEmpty() || home.home.picture.value.notices.any { !it.away && it.key.substringBefore('#') == "${server.value}|${c.dismissKey}" } }

fun Bed.cards(kind: nebrio.manage.TroubleCard.Kind, server: nebrio.model.common.ServerKey = key): List<nebrio.manage.TroubleCard> = cards(server).filter { it.kind == kind }

/** Puts [c] away on Home, as a swipe would (Home must be showing it). */
fun Bed.putAway(c: nebrio.manage.TroubleCard, server: nebrio.model.common.ServerKey = key): Boolean {
    // Home's picture is drawn a moment after a change: one drawn before it may still be followed by another without the card.
    nebrio.testing.eventually("put away on Home", 15) { home.home.picture.value.notices.firstOrNull { it.key.substringBefore('#') == "${server.value}|${c.dismissKey}" }?.let { home.home.putAway(it.key) } == true }
    return true
}

/** Every notification of [kind] the phone posted (Home's alerts). */
fun Bed.posted(kind: nebrio.home.PhoneNotification.Kind): List<nebrio.home.PhoneNotification> = posted.filter { it.kind == kind }
