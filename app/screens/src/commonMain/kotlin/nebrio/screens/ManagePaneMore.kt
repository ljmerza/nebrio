package nebrio.screens

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import kotlinx.coroutines.flow.MutableStateFlow
import nebrio.app.App
import nebrio.isolated.IsolatedReach
import nebrio.isolated.IsolatedSettings
import nebrio.manage.AgentSetupScreen
import nebrio.model.common.AgentKind
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.connection.Feature
import nebrio.model.connection.ServerView
import nebrio.model.device.LastScreen
import nebrio.model.sealed.IsolatedNote
import nebrio.model.speech.SpeechChoice
import nebrio.news.WhatsNewScreen
import nebrio.screens.manage.AddToolDoes
import nebrio.screens.manage.AddToolPage
import nebrio.screens.manage.IsolatedSetDoes
import nebrio.screens.manage.KeptPage
import nebrio.screens.manage.ListFormPage
import nebrio.screens.manage.ManageHost
import nebrio.screens.manage.OnServerPage
import nebrio.screens.manage.OnServerPicture
import nebrio.screens.manage.Place
import nebrio.screens.manage.PresetFormPage
import nebrio.screens.manage.PresetsPage
import nebrio.screens.manage.SealedDoes
import nebrio.screens.manage.SealedPage
import nebrio.screens.manage.ServerSpeechDoes
import nebrio.screens.manage.ServerSpeechPage
import nebrio.screens.manage.SpeakingPage
import nebrio.screens.manage.SpeakingSetDoes
import nebrio.screens.manage.ToolDetailsDoes
import nebrio.screens.manage.ToolServerPage
import nebrio.screens.manage.ToolSignInDoes
import nebrio.screens.manage.ToolSignInPage
import nebrio.screens.manage.WhatsNewDoes
import nebrio.screens.manage.WhatsNewPage
import nebrio.sealing.SealedScreen
import nebrio.sealing.SealedSwitchLine
import nebrio.speaking.ServerSpeechScreen
import nebrio.speaking.TestLine
import nebrio.tools.AddToolScreen
import nebrio.tools.ToolScope
import nebrio.tools.ToolSignInScreen

// The joint of a server's own pages (its isolated sessions, its speech, an agent's tools on it, what's new in it), beside ManagePane.kt.

internal fun has(v: ServerView?, f: Feature): Boolean = f in v?.picture?.facts?.features.orEmpty()
/** Whether there is anything its page of settings can show: every server has isolated sessions' settings, once heard from. */
internal fun hasSettings(v: ServerView?): Boolean = v?.picture != null
/** Whether it said how it understands speech. */
internal fun hasSpeech(v: ServerView?): Boolean = v?.picture?.speech != null

/** The server as it is now; null: not paired any more. */
@Composable
internal fun viewOf(app: App, server: ServerKey): ServerView? = remember(app, server) { app.connections.view(server) ?: MutableStateFlow(null) }.now()

/** One mind for every page of an agent's setup, its MCP servers among them: a change counts on each at once. */
@Composable
internal fun setupOf(app: App, host: ManageHost, place: Place, server: ServerKey, agent: AgentKind): AgentSetupScreen =
    host.mindOf(place, "setup|${server.value}|${agent.wire}") { app.manage.setup(server, agent) }

@Composable
internal fun ServerPageOf(app: App, host: ManageHost, place: Place.OfServer) {
    val m = app.manage
    when (place) {
        is Place.OnServer -> {
            val mind = host.mindOf(place) { app.newestModel(place.server) }
            val p by mind.picture.collectAsState()
            val v = viewOf(app, place.server)
            val sealed = v?.picture?.settings?.sealed?.let { if (it) nebrio.manage.WordsSetup.skillState("on") else nebrio.manage.WordsSetup.skillState("off") }
            OnServerPage(OnServerPicture(v?.name ?: "", v?.live != true, hasSettings(v), sealed, hasSpeech(v), WhatsNewScreen.offer(v), p), { mind.set(it) }, host, place)
        }
        is Place.Sealed -> {
            val mind = host.mindOf(place) { m.sealed(place.server) }
            val mine = isolated(app, host, place, place.server)
            val q by mine.picture.collectAsState()
            val v = viewOf(app, place.server)
            SealedPage(mind.picture.now(), q, remember(mind) { SealedMindDoes(mind) }, remember(mine) { IsolatedSetMindDoes(app, mine) }, v?.live != true, has(v, Feature.IsolatedKept), host, place, answers = v?.picture?.isolatedAnswers != null, named = { id -> v?.picture?.sessions?.get(id)?.name?.text ?: nebrio.isolated.WordsIsolated.session })
        }
        is Place.ToolServer -> {
            val setup = setupOf(app, host, place, place.server, place.agent)
            val s by setup.picture.collectAsState()
            val mind = host.mindOf(place) { setup.toolServer(place.name) }
            ToolServerPage(mind.picture.now(), s, remember(mind) { object : ToolDetailsDoes { override fun read() { mind.read(); setup.read() } } }, remember(setup) { SetupMindDoes(setup) }, host, place)
        }
        is Place.ToolSignIn -> {
            val mind = host.mindOf(place) { m.toolSignIn(place.server, place.agent, place.name, place.folder) }
            val v = viewOf(app, place.server)
            ToolSignInPage(mind.picture.now(), v?.name ?: "", v?.live != true, remember(mind) { ToolSignInMindDoes(mind) }, host, place)
        }
        is Place.AddTool -> {
            val setup = setupOf(app, host, place, place.server, place.agent)
            val mind = host.mindOf(place) { setup.addToolServer() }
            val s by setup.picture.collectAsState()
            AddToolPage(mind.picture.now(), s.serverName, remember(mind) { AddToolMindDoes(mind) }, host, place)
        }
        is Place.WhatsNew -> {
            val mind = host.mindOf(place) { m.whatsNew(place.server, place.app) }
            val v = viewOf(app, place.server)
            WhatsNewPage(mind.picture.now(), v?.name ?: "", v?.live != true, remember(mind) { WhatsNewMindDoes(mind, app.talk::copyText) }, host, place)
        }
        Place.Speaking -> {
            val mind = host.mindOf(place) { app.speech() }
            SpeakingPage(mind.picture.now(), remember(mind) { object : SpeakingSetDoes {
                override fun chooseHold(h: nebrio.model.device.HoldSend) = mind.chooseHold(h)
                override fun choose(c: SpeechChoice) { mind.choose(c) }
                override fun tryOne(line: TestLine) { mind.tryOne(line) }
            } }, host, place)
        }
        is Place.ServerSpeech -> {
            val mind = host.mindOf(place) { app.speech(place.server) }
            ServerSpeechPage(mind.picture.now(), remember(mind) { ServerSpeechMindDoes(mind) }, host, place)
        }
        is Place.Presets -> {
            val mind = isolated(app, host, place, place.server)
            PresetsPage(mind.picture.now(), remember(mind) { IsolatedSetMindDoes(app, mind) }, host, place)
        }
        is Place.PresetForm -> {
            val mind = isolated(app, host, place, place.server)
            DisposableEffect(place) { host.gone(place) { mind.closeEditing() }; onDispose { } }
            PresetFormPage(mind.picture.now(), remember(mind) { IsolatedSetMindDoes(app, mind) }, host, place)
        }
        is Place.ListForm -> {
            val mind = isolated(app, host, place, place.server)
            DisposableEffect(place) { host.gone(place) { mind.closeEditing() }; onDispose { } }
            ListFormPage(mind.picture.now(), remember(mind) { IsolatedSetMindDoes(app, mind) }, host, place)
        }
        is Place.Kept -> {
            val mind = isolated(app, host, place, place.server)
            KeptPage(mind.picture.now(), remember(mind) { IsolatedSetMindDoes(app, mind) }, host, place)
        }
        is Place.OwnAnswers -> {
            val mind = host.mindOf(place) { app.ownAnswers(place.server) }
            nebrio.screens.manage.OwnAnswersPage(mind.picture.now(), remember(mind) { object : nebrio.screens.manage.OwnAnswersDoes {
                override fun askAnew(agent: AgentKind, q: nebrio.model.sealed.OwnQuestion) { mind.askAnew(agent, q) }
                override fun askAgainFor(agent: AgentKind, folder: String) { mind.askAgainFor(agent, folder) }
                override fun askAgainForAll(agent: AgentKind) { mind.askAgainForAll(agent) }
                override fun answer(agent: AgentKind) { app.askOwn(place.server, agent) }
            } }, host, place)
        }
    }
}

/** One mind for all pages of a server's isolated sessions: what is being written and what was read of its copies is the same on each. */
@Composable
private fun isolated(app: App, host: ManageHost, place: Place, server: ServerKey): IsolatedSettings =
    host.mindOf(place, "isolated|${server.value}") { app.isolatedSettings(server) }

internal class IsolatedSetMindDoes(private val app: App, private val m: IsolatedSettings) : IsolatedSetDoes {
    override fun yes() { m.yes() }
    override fun no() { m.no() }
    override fun limit(n: Int?) { m.limit(n) }
    override fun note(n: IsolatedNote) { m.note(n) }
    override fun workflows(w: nebrio.model.sealed.IsolatedWorkflows) { m.workflows(w) }
    override fun image(i: nebrio.model.sealed.SealedImage) { m.image(i) }
    override fun disk(s: nebrio.model.sealed.RoomSize) { m.disk(s) }
    override fun memory(s: nebrio.model.sealed.RoomSize) { m.memory(s) }
    override fun agentsNoInternet(on: Boolean) { m.agentsNoInternet(on) }
    override fun agentsMost(minutes: Int) { m.agentsMost(minutes) }
    override fun oldCopies(days: Int?) { m.oldCopies(days) }
    override fun newPreset() { m.newPreset() }
    override fun editPreset(id: String) { m.editPreset(id) }
    override fun removePreset(id: String) { m.removePreset(id) }
    override fun newList() { m.newList() }
    override fun editList(id: String) { m.editList(id) }
    override fun removeList(id: String) { m.removeList(id) }
    override fun name(t: String) { m.name(t) }
    override fun forFolder(path: String?) { m.forFolder(path) }
    override fun agentsMay(on: Boolean) { m.agentsMay(on) }
    override fun reach(r: IsolatedReach) { m.reach(r) }
    override fun minutes(n: Int) { m.minutes(n) }
    override fun finish(minutes: Int?) { m.finish(minutes) }
    override fun onCopy(on: Boolean) { m.onCopy(on) }
    override fun cleanStart(on: Boolean, withoutProject: Boolean) { m.cleanStart(on, withoutProject) }
    override fun browser(on: Boolean) { m.browser(on) }
    override fun readFolder(path: String, on: Boolean) { m.readFolder(path, on) }
    override fun list(id: String, on: Boolean) { m.list(id, on) }
    override fun addPlace(name: String): String? = m.addPlace(name)
    override fun removePlace(name: String) { m.removePlace(name) }
    override fun takeNew() { m.takeNew() }
    override fun save() { m.save() }
    override fun closeEditing() { m.closeEditing() }
    override fun readRoom() { m.readRoom() }
    override fun throwTogether() { m.throwTogether() }
    override fun throwOne(id: SessionId) { m.throwOne(id) }
    override fun emptyPackages() { m.emptyPackages() }
    override fun openSession(id: SessionId) { app.home.nav.open(LastScreen.Screen.Session(m.server, id)) }
}

private class ServerSpeechMindDoes(private val m: ServerSpeechScreen) : ServerSpeechDoes {
    override fun check() { m.check() }
    override fun fetch() { m.fetch() }
    override fun stop() { m.stop() }
    override fun remove() { m.remove() }
    override fun yes() { m.yes() }
    override fun no() { m.no() }
}

internal class SealedMindDoes(private val m: SealedScreen) : SealedDoes {
    override fun switch(which: SealedSwitchLine.Which, on: Boolean) { m.switch(which, on) }
    override fun lookOnceMore() { m.lookOnceMore() }
    override fun endThem() { m.endThem() }
    override fun letThem() { m.letThem() }
    override fun build(image: nebrio.model.sealed.SealedImage) { m.build(image) }
    override fun yes() { m.yes() }
    override fun no() { m.no() }
}

internal class ToolSignInMindDoes(private val m: ToolSignInScreen) : ToolSignInDoes {
    override fun start() { m.start() }
    override fun openPage() { m.openPage() }
    override fun pasteFromClipboard() { m.pasteFromClipboard() }
    override fun paste(address: CharArray) { m.paste(address) }
    override fun cancel() { m.cancel() }
}

internal class AddToolMindDoes(private val m: AddToolScreen) : AddToolDoes {
    override fun name(t: String) { m.name(t) }
    override fun byCommand(on: Boolean) { m.byCommand(on) }
    override fun address(t: String) { m.address(t) }
    override fun events(on: Boolean) { m.events(on) }
    override fun command(t: String) { m.command(t) }
    override fun args(list: List<String>) { m.args(list) }
    override fun scope(s: ToolScope) { m.scope(s) }
    override fun addField() { m.addField() }
    override fun field(index: Int, name: String) { m.field(index, name) }
    override fun value(index: Int, value: CharArray) { m.value(index, value) }
    override fun removeField(index: Int) { m.removeField(index) }
    override fun add() { m.add() }
    override fun yes() { m.yes() }
    override fun no() { m.no() }
}

internal class WhatsNewMindDoes(private val m: WhatsNewScreen, private val copy: (String) -> Unit) : WhatsNewDoes {
    override fun copyText(text: String) { copy(text) }
    override fun read() { m.read() }
    override fun pressLink(label: String, url: String) { m.pressLink(label, url) }
    override fun openLink() { m.openLink() }
    override fun closeLink() { m.closeLink() }
}
