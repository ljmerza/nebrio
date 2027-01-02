package nebrio.testing

import nebrio.model.wire.JsonObject

/**
 * Makes the made-up server one that can do everything the contract has: every feature, its time zone, its schedules,
 * isolated sessions with their line, choices and answers, its accounts and what it understands of speech. [without]: the
 * features it doesn't announce and the parts of the snapshot it leaves out.
 */
fun everything(vararg without: String): (JsonObject) -> Unit = { snap ->
    val whole = Fixtures.obj("snapshot~change-four")
    // That sample stands for a server that doesn't take over agents' helpers by itself and knows neither the switch for the internet nor the
    // room for isolated work; this one does all of it.
    val features = (whole.o("server").a("features").items + jstr("isolated_by_itself") + jstr("isolated_internet") + jstr("isolated_room")).filter { (it as nebrio.model.wire.JsonString).value !in without }
    snap.o("server")["features"] = jarr(*features.toTypedArray())
    snap.o("server")["timeZone"] = whole.o("server").members["timeZone"]
    snap.o("server").o("can")["sealed"] = jobj("possible" to jbool(true), "homeNetworkPossible" to jbool(true))
    for (part in listOf("schedules", "sealedStatus", "sealedLine", "accounts", "speech", "isolatedAnswers", "isolatedChoices")) if (part !in without) snap[part] = whole.members[part]
    snap["sealedStatus"] = Fixtures.obj("sealed_status_changed~two-images").members["status"]
    snap["schedules"] = jarr(whole.a("schedules").items[0], everythingsStart())
    snap["toolServerSignIn"] = jnull
    snap.o("settings").members.putAll(Fixtures.obj("settings_changed~agents-no-internet").o("settings").members)
    snap.o("settings").let { s -> s["agentsNoInternet"] = jbool(false); s["newestModel"] = jbool(false); s["sealedHomeNetwork"] = jbool(true) }
}

/** The start set for later that stands in [everything], beside the sample's message: isolated, with a folder to write in and a file attached. */
private fun everythingsStart(): JsonObject = Fixtures.obj("schedules_changed~own-question").a("schedules").items.map { it as JsonObject }.single().also { s ->
    s["id"] = jstr("sch-parts-1"); s["revision"] = jstr("sr-4"); s["state"] = jobj("kind" to jstr("waiting")); s["nextAt"] = jnum(1_797_322_800_000)
    s["when"] = jobj("kind" to jstr("days"), "days" to jarr(jnum(1), jnum(3), jnum(5)), "time" to jstr("02:15")); s.members.remove("last")
    s.o("what").let { w ->
        w["caution"] = jstr("accept_edits"); w["sealed"] = jobj("network" to jstr("internet_only"), "readFolders" to jarr(), "writeFolders" to jarr(jstr("/home/priya/code/shared-fonts")))
        w.o("firstMessage")["attachments"] = jarr(jobj("kind" to jstr("server_file"), "path" to jstr("/home/priya/code/choirbook/docs/printing.md"), "name" to jstr("printing.md")))
    }
}

/** The household's two asks of one session given to two, so that each has a notification of its own: the command to the other session. */
fun asksApart(snap: JsonObject) {
    val (from, to) = listOf("choirbook", "spokes").map { n -> snap.a("sessions").items.map { it as JsonObject }.first { it.s("id")!!.endsWith(n) } }
    val moved = from.a("asks").items.removeAt(0) as JsonObject
    moved["sessionId"] = jstr(to.s("id")!!); to["asks"] = jarr(moved); to["state"] = from.o("state").copyDeep(); to["waitsSince"] = from["waitsSince"]
}
