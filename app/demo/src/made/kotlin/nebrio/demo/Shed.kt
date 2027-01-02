package nebrio.demo

import nebrio.model.wire.JsonObject
import nebrio.testing.jarr
import nebrio.testing.jnum

/** The Mac in the potting shed: a greenhouse that calls when it freezes, and labels for the shelves. */
class Shed(before: Before) : Computer("shed", "mac", "/Users/me", before) {
    override val sessions: List<JsonObject> = listOf(
        session(Frost, "Frost alarm", "greenhouse", activeAgo = 3, state = asksYou, more = arrayOf(
            "asks" to jarr(askQuestion(Frost, "frost-when", "Frost alarm", "When should the greenhouse wake you?", 3, listOf(
                "Below 3 °C" to "Time to close the windows and light the heater",
                "Below 0 °C" to "Only when it really freezes",
                "Falling fast" to "More than 4 °C in an hour, however warm it is"))),
            "turn" to turn(9, waitsSince = 3))),
        session(Labels, "Labels from the shelf list", "label-maker", model = Sonnet, effort = "medium", activeAgo = 130, state = done, more = arrayOf(
            "lastWords" to short("All 64 labels fit on three sheets. The file to print is labels.pdf."), "lastReadableAt" to jnum(before.minutes(130)))),
    )

    override val talks = mapOf(
        Frost to Talk(before).apply {
            person(9, "Let the greenhouse send me a message when it gets too cold at night.")
            read(8, "$home/code/greenhouse/sensor/main.py", 74)
            read(8, "$home/code/greenhouse/readings.csv", 52_560)
            reply(4, "The sensor measures every ten minutes, so this is easy to add. Last winter it was below 3 °C on 41 nights and below 0 °C on 12.\n\nOne thing I can't decide for you:")
        },
        Labels to Talk(before).apply {
            person(150, "Make labels for everything in shelves.csv, small enough for the drawers.")
            run(133, "python labels.py shelves.csv", 3, "64 labels, 3 sheets\n")
            reply(130, "All 64 labels fit on three sheets. The file to print is `labels.pdf`.")
            end(130, 1_140)
        },
    )

    override val uses = mapOf(Frost to Used(19, 4_300, 35), Labels to Used(41, 12_600, 46))
    override val agents = listOf(agent("claude_code", "2.1.340", "Max", window("short", 300, 57, 74), window("week", 10_080, 38, 4 * 1_440 + 210)))
    override val folders = suggested(folder("greenhouse", 3), folder("label-maker", 130))

    companion object {
        const val Frost = "7be20f94-frost"
        const val Labels = "e91d6a07-labels"
    }
}
