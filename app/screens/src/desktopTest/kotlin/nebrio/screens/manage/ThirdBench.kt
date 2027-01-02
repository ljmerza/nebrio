package nebrio.screens.manage

import nebrio.manage.SetupRow
import nebrio.model.common.AgentKind
import nebrio.model.wire.JsonObject
import nebrio.model.wire.JsonString
import nebrio.screens.Room
import nebrio.testing.a
import nebrio.testing.eventually
import nebrio.testing.everything
import nebrio.testing.o

/** Every feature there is. */
val AllFeatures = nebrio.screens.talk.AllFeatures

/** The snapshot of a server that can do everything, but announces only [features] beside the household's own; [settings]: what else is set. */
fun later(features: List<String> = AllFeatures, settings: (JsonObject) -> Unit = {}): (JsonObject) -> Unit = { snap ->
    val own = snap.o("server").a("features").items.map { (it as JsonString).value }
    everything(*AllFeatures.filter { it !in features && it !in own }.toTypedArray())(snap)
    settings(snap.o("settings"))
}

/** A bench whose server speaks the whole contract; [told] sends what a server tells by events. */
fun thirdBench(room: Room = Room.One, desktop: Boolean = false, features: List<String> = AllFeatures, name: String = "heron", settings: (JsonObject) -> Unit = {}): Bench =
    Bench(name = name, room = room, desktop = desktop, edit = later(features, settings)).stock().also {
        it.answer("release.notes") { _ -> it.ok("release.notes.answer") }
    }

/** What the server tells of its recogniser and of its presets and lists, as events. */
fun Bench.told(speech: String = "speech_changed~found", choices: String = "isolated_choices_changed"): Bench {
    live.event(fx(speech)); live.event(fx(choices))
    live.event(fx("accounts_changed")); eventually("its accounts") { app.connections.view(key)?.value?.picture?.accounts != null }
    eventually("the server has said") { app.connections.view(key)?.value?.picture.let { it?.speech != null && it.isolatedChoices != null } }
    return this
}

/** The pages of isolated sessions, MCP servers, speaking and what is new, by the gallery's names. */
fun Bench.laterPlaces(): List<Pair<String, Place>> {
    val claude = AgentKind.ClaudeCode
    return listOf(
        "on-server" to Place.OnServer(key),
        "sealed" to Place.Sealed(key),
        "later-tool-servers" to Place.Setup(key, claude, SetupRow.Section.ToolServers),
        "later-plugins" to Place.Setup(key, claude, SetupRow.Section.Plugins),
        "later-skills" to Place.Setup(key, claude, SetupRow.Section.Skills),
        "tool-server" to Place.ToolServer(key, claude, "linear"),
        "tool-sign-in" to Place.ToolSignIn(key, claude, "linear", null),
        "tool-add" to Place.AddTool(key, claude),
        "whats-new" to Place.WhatsNew(key, false),
        "speaking" to Place.Speaking,
        "server-speech" to Place.ServerSpeech(key),
        "presets" to Place.Presets(key),
        "preset-new" to Place.PresetForm(key, null),
        "preset-change" to Place.PresetForm(key, "ps-choirbook-fix"),
        "list-new" to Place.ListForm(key, null),
        "list-change" to Place.ListForm(key, "ls-docs"),
        "list-ready" to Place.ListForm(key, "packages"),
        "kept" to Place.Kept(key),
        "own-answers" to Place.OwnAnswers(key),
        "later-agents" to Place.Agents(key, claude),
        "later-settings" to Place.Settings,
    )
}
