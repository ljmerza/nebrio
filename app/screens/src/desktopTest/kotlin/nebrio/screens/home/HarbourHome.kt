package nebrio.screens.home

import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonObject
import nebrio.screens.Kit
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
 * A small harbour's computer with one session for each thing a card's lines can say: an ask with its command, a file being
 * written, tests that count, last words of an hour, a day and a minute ago, with an effort and without one. Each is made
 * from the fixture's own session in that state, so every field is one the contract has.
 */
object HarbourHome {
    const val SERVER = "heron"
    const val BERTHS = "51f8c0d6-berths"
    const val CHART = "3c7d21e4-chart"
    const val TIDES = "9e05ab12-tides"
    const val JACKETS = "7ab3e910-jackets"
    const val MOORINGS = "moorings"

    /** One session: [like] is the end of the fixture's id it is made from, [says] what its card's middle line says. */
    private class Card(val like: String, val id: String, val name: String, val project: String, val effort: String?, val minutesAgo: Long, val says: String)

    private val cards = listOf(
        Card("choirbook", BERTHS, "Count the free berths", MOORINGS, "medium", 4, "psql harbour -c 'select count(*) from berths where boat is null'"),
        Card("spokes", CHART, "Redraw the harbour chart", MOORINGS, "high", 0, "Edited ChartView.kt"),
        Card("spokes", TIDES, "Read last year's tide tables", MOORINGS, "xhigh", 0, "Running the tests 12/40"),
        Card("reports", JACKETS, "List the life jackets", "store", "low", 65, "Forty-one, and two of them are torn"),
        Card("reports", "c4460d7f-letter", "Letter to the ferry line", "letters", "medium", 26 * 60, "The second draft is in letters/ferry.md"),
        Card("reports", "e8d2957b-photos", "Sort last summer's photos", "letters", null, 2, "Nothing is left to sort"),
    )

    fun words(text: String, cut: Boolean = false, covered: Boolean = false): JsonObject =
        jobj("text" to jstr(text), "cut" to jbool(cut), "covered" to jbool(covered), "cleaned" to jbool(false))

    fun session(snap: JsonObject, id: String): JsonObject = snap.a("sessions").items.map { it as JsonObject }.first { it.s("id")!!.endsWith(id) }

    fun edit(snap: JsonObject) {
        Kit.calm(snap)
        snap.a("providers").items.clear()
        val activity = jobj()
        val made = cards.map { c ->
            val from = session(snap, c.like)
            // What the fixture's session does now, doing this instead; without its list of steps, or the card would say the step.
            (snap.o("activity").members[from.s("id")!!] as? JsonObject)?.copyDeep()?.let { does ->
                does["doing"] = words(c.says); does["todo"] = null; activity[c.id] = does
            }
            from.copyDeep().also { it.become(c) }
        }
        snap["sessions"] = JsonArray(ArrayList(made))
        snap["activity"] = activity
    }

    private fun JsonObject.become(c: Card) {
        this["id"] = jstr(c.id); this["shortId"] = jstr(c.id.take(4))
        o("name").o("text")["text"] = jstr(c.name)
        o("project")["name"] = jstr(c.project); o("project")["folder"] = jstr("/home/owner/${c.project}")
        this["effort"] = c.effort?.let(::jstr); this["caution"] = jstr("ask")
        this["stirredAt"] = jnum(T0 - c.minutesAgo * 60_000)
        // Only what the card is there to show: no marks of a queue, a refusal, a stop or something running beside it.
        this["queue"] = jarr(); this["refusedCalls"] = jnum(0); this["backgroundCommands"] = jobj("running" to jnum(0), "cantTell" to jnum(0))
        this["agentBehind"] = jbool(false); this["stop"] = null; this["turn"] = null; this["lastReadableAt"] = null
        if (c.like == "reports") this["lastWords"] = words(c.says)
        if (c.like == "choirbook") this["asks"] = jarr((a("asks").items[0] as JsonObject).copyDeep().also { ask ->
            ask["id"] = jstr("ask-${c.id}"); ask["sessionId"] = jstr(c.id); ask["short"] = words(c.says); ask.o("action")["command"] = jstr(c.says); ask["ruleOffers"] = jarr()
        })
    }

    /** The ask's command shown as the server shortens one, or covers a secret in it. */
    fun asksFor(snap: JsonObject, command: String, cut: Boolean, covered: Boolean) {
        (session(snap, BERTHS).a("asks").items[0] as JsonObject)["short"] = words(command, cut, covered)
    }
}
