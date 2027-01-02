package nebrio.screens.manage


import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.ChoiceGroup
import atlas.OneOfRow
import atlas.CommandBox
import atlas.Heading
import atlas.IconKey
import atlas.InputKind
import atlas.LinkRow
import atlas.Meter
import atlas.Metrics
import atlas.Note
import atlas.NoteKind
import atlas.Panel
import atlas.Section
import atlas.Segments
import atlas.Sheet
import atlas.SwitchRow
import atlas.Tabs
import atlas.Text
import atlas.TextInput
import atlas.TickRow
import nebrio.home.WordsHome
import nebrio.home.WordsHomeFrame
import nebrio.manage.AgentAccountPicture
import nebrio.manage.MovingSessions
import nebrio.manage.MeterLine
import nebrio.manage.ProviderFormPicture
import nebrio.manage.ProvidersPicture
import nebrio.manage.SignInPicture
import nebrio.manage.TroubleAction
import nebrio.manage.UsagePicture
import nebrio.manage.WordsAccounts
import nebrio.manage.WordsCommon
import nebrio.manage.WordsManageFrame
import nebrio.manage.kept
import nebrio.model.accounts.ProviderKind
import nebrio.model.common.AgentKind
import nebrio.screens.parts.Buttons
import nebrio.screens.parts.LabelValue
import nebrio.screens.parts.PressNote
import nebrio.screens.parts.Quiet
import nebrio.screens.parts.SaidNote
import nebrio.screens.parts.SheetTitle
import nebrio.talk.WordsTalkFrame
import nebrio.talk.WordsTalkPages

// ---- one agent's account on one server

/** One agent's account; [agents] are the agents the server shows, as tabs when there is more than one. */
@Composable
internal fun AgentsPage(p: AgentAccountPicture, does: AgentAccountDoes, host: ManageNav, place: Place.Agents, agents: List<AgentKind>, onServer: Boolean = false) {
    PageFrame(WordsManageFrame.accounts, subtitle = p.serverName, onBack = host::leave, state = host.list(place)) {
        if (agents.size > 1) item("agents") {
            Tabs(agents.map { WordsCommon.agent(it) }, agents.indexOf(place.agent).takeIf { it >= 0 }, { i ->
                val next = Place.Agents(place.server, agents[i])
                if (next != place) host.swapTop(next)
            })
        }
        lastKnown(p.old, p.serverName)
        item("head") {
            Panel {
                Heading(p.agentName)
                p.version?.let { LabelValue(p.agentName, it, code = atlas.CodeKind.Id) }
                Text(p.whose)
                p.signInEnds?.let { Quiet(it) }
            }
        }
        // Its accounts are a page of their own: nothing of them is drawn here, beside the allowance.
        p.accountsLabel?.let { l -> item("accounts") { LinkRow(l, { host.accounts(place.server, place.agent) }, icon = AtlasIcon.Folder) } }
        if (p.trouble.isNotEmpty()) item("trouble") { Trouble(does, p.trouble, p.troubleActions) }
        p.notReady?.let { n ->
            item("notready") {
                Panel {
                    Text(n)
                    p.command?.let { c -> Quiet(WordsAccounts.runCommand(p.serverName)); CommandBox(c); Button(WordsAccounts.copyCommand, { does.copyCommand() }, icon = AtlasIcon.Copy) }
                }
            }
        }
        pressed(p.press)
        item("acts") {
            Buttons {
                if (p.canSignIn) Button(WordsAccounts.signIn, { host.go(Place.SigningIn(place.server)) }, kind = ButtonKind.Main)
                if (p.installed) Button(WordsAccounts.checkAgain, does::checkAgain, enabled = !p.old, busy = p.press.busy)
                if (p.canSignOut) Button(WordsAccounts.signOut, does::signOut, kind = ButtonKind.Danger)
            }
        }
        if (p.meters.isNotEmpty() || p.meterNotes.isNotEmpty()) item("meters") {
            Section(WordsHomeFrame.whatIsLeft) {
                p.meters.forEach { MeterView(it) }
                p.meterNotes.forEach { Quiet(it) }
            }
        }
        if (p.installed || p.companions.isNotEmpty()) item("programs") {
            Section(WordsManageFrame.programs) {
                if (p.installed) {
                    LinkRow(WordsManageFrame.updatePage, { host.go(Place.Update(place.server, place.agent.kept())) }, subtitle = p.update, iconTint = if (p.update != null) Atlas.colors.yoursNow else Atlas.colors.quiet, icon = AtlasIcon.Download)
                    if (place.agent == AgentKind.ClaudeCode) {
                        LinkRow(WordsManageFrame.healthPage, { host.go(Place.Health(place.server)) }, icon = AtlasIcon.Info)
                        if (!p.oneList) LinkRow(WordsManageFrame.providersPage, { host.go(Place.Providers(place.server)) }, icon = AtlasIcon.Rack)
                    }
                }
                // Only kept current: a row to its version, and no way to start it.
                p.companions.forEach { k -> LinkRow(k.name, { host.go(Place.Update(place.server, k.program)) }, subtitle = k.says, icon = AtlasIcon.Download) }
            }
        }
        if (p.switches.isNotEmpty() || p.installed || onServer) item("switches") {
            Section(WordsManageFrame.switches) {
                p.switches.forEach { s ->
                    SwitchRow(s.label, s.on == true, { does.setSwitch(s.id, it) }, subtitle = s.needsUpdating ?: s.detail, enabled = s.on != null && !p.old && !p.press.busy)
                }
                if (p.installed) LinkRow(WordsManageFrame.setupPage, { host.go(Place.Setup(place.server, place.agent)) }, icon = AtlasIcon.Sliders)
                if (onServer) LinkRow(nebrio.home.WordsServers.serverSettings, { host.go(Place.OnServer(place.server)) }, icon = AtlasIcon.Computer)
            }
        }
        item("links") {
            Section(WordsHomeFrame.iconMore) {
                LinkRow(WordsManageFrame.usage, { host.go(Place.Usage(place.server)) }, icon = AtlasIcon.Gauge)
                LinkRow(WordsManageFrame.reportPage, { host.go(Place.Report(place.server)) }, icon = AtlasIcon.Clock)
            }
        }
    }
    YesDialog(p.question, { does.yes() }, does::no)
}

/** What is wrong and the card's own buttons; a sign-in opens here, the rest go to managing's `act`. */
@Composable
private fun Trouble(does: AgentAccountDoes, lines: List<String>, actions: List<TroubleAction>) {
    Panel(outline = Atlas.colors.stop) {
        Text(lines.first(), style = Atlas.type.strong)
        lines.drop(1).forEach { Text(it) }
        Buttons {
            actions.forEachIndexed { i, a ->
                Button(a.label, { does.act(a) }, kind = if (i == 0) ButtonKind.Main else ButtonKind.Outline)
            }
        }
    }
}

/** One allowance: the meter (its words read aloud), when it starts again, and the week's pace. */
@Composable
internal fun MeterView(m: MeterLine) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Dp(2f))) {
        Meter(m.label, m.fill.toFloat(), figure = WordsAccounts.used(m.percent))
        Quiet(m.endsWords)
        m.pace?.let { Quiet(it) }
    }
}


// ---- the usage panel

/** The usage panel: a part per agent and, when every server is shown, per server by name. */
@Composable
fun UsageView(p: UsagePicture, does: UsageDoes, onBack: (() -> Unit)?, state: LazyListState = rememberLazyListState()) {
    PageFrame(WordsManageFrame.usage, onBack = onBack, state = state, keys = { IconKey(AtlasIcon.Restart, does::refresh, label = WordsTalkPages.readAgain, enabled = !p.refreshing) }) {
        p.note?.let { item("note") { SaidNote(NoteKind.Info, it) } }
        items(p.parts, key = { "${it.server.value}|${it.agent.wire}" }) { part ->
            Section("${part.agentName} · ${part.serverName}") {
                if (part.old) Note(NoteKind.Warning, WordsCommon.notConnected(part.serverName))
                part.lines.forEach { MeterView(it) }
                part.notes.forEach { Quiet(it) }
            }
        }
    }
}

// ---- signing in

@Composable
internal fun SignInPage(p: SignInPicture, mind: SignInDoes, host: ManageNav, place: Place) {
    var code by remember(place) { mutableStateOf("") }
    nebrio.screens.parts.KeptHidden(p.secure)
    PageFrame(WordsManageFrame.signIn, subtitle = p.serverName, onBack = host::leave, state = host.list(place)) {
        lastKnown(p.old, p.serverName)
        item("words") { SaidNote(if (p.stage == SignInPicture.Stage.Failed || p.stage == SignInPicture.Stage.Gone) NoteKind.Warning else NoteKind.Info, p.words) }
        // One press goes on as before; the two kinds stand below it for whoever wants the other now.
        p.again?.let { item("again") { Button(it, mind::again, Modifier.fillMaxWidth(), kind = ButtonKind.Main, busy = p.press.busy) } }
        p.replacing?.let { item("replacing") { Note(NoteKind.Warning, it) } }
        when (p.stage) {
            SignInPicture.Stage.Choose, SignInPicture.Stage.Gone, SignInPicture.Stage.SignedIn, SignInPicture.Stage.Failed, SignInPicture.Stage.Unknown -> if (!p.onAccountsPage) item("choose") {
                ChoiceGroup {
                    OneOfRow(WordsAccounts.kindChoice(true), p.forPlan == true, { mind.start(true) }, subtitle = WordsAccounts.forPlanDetail, enabled = !p.old && !p.press.busy)
                    OneOfRow(WordsAccounts.kindChoice(false), p.forPlan == false, { mind.start(false) }, subtitle = WordsAccounts.forApiDetail, enabled = !p.old && !p.press.busy)
                }
            }
            SignInPicture.Stage.Starting, SignInPicture.Stage.Checking -> item("busy") { Button(WordsAccounts.signIn, {}, busy = true, enabled = false) }
            SignInPicture.Stage.OpenPage -> item("page") {
                Column(verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
                    Button(WordsAccounts.openPage, { mind.openPage() }, Modifier.fillMaxWidth(), kind = ButtonKind.Main, icon = AtlasIcon.External)
                    if (p.canPaste) {
                        TextInput(code, { code = it }, label = WordsManageFrame.pasteHere, code = true)
                        Buttons {
                            Button(WordsAccounts.pasteCode, { mind.pasteFromClipboard() }, busy = p.press.busy)
                            Button(WordsManageFrame.send, { val chars = code.toCharArray(); code = ""; mind.paste(chars) }, kind = ButtonKind.Main, busy = p.press.busy, enabled = code.isNotBlank())
                        }
                    }
                    if (p.canOnComputer) Button(WordsAccounts.onComputer, { mind.onComputer() }, icon = AtlasIcon.Computer)
                }
            }
        }
        // On a server with accounts one signs in on their page: the way there.
        if (p.onAccountsPage) (place as? Place.SigningIn)?.let { at -> item("accounts") { LinkRow(nebrio.manage.WordsAgentAccounts.title, { host.accounts(at.server, AgentKind.ClaudeCode) }, icon = AtlasIcon.Folder) } }
        p.timeLeft?.let { item("left") { Quiet(it) } }
        p.note?.let { item("note") { SaidNote(NoteKind.Info, it) } }
        pressed(p.press)
        if (p.canCancel) item("cancel") { Button(WordsAccounts.cancel, { mind.cancel() }) }
    }
    YesDialog(p.question, { mind.yes() }, mind::no)
}

// ---- providers

@Composable
internal fun ProvidersPage(p: ProvidersPicture, mind: ProvidersDoes, host: ManageNav, place: Place.Providers) {
    PageFrame(WordsManageFrame.providers, subtitle = p.serverName, onBack = host::leave, state = host.list(place),
        keys = { IconKey(AtlasIcon.Restart, mind::readCredit, label = WordsTalkPages.readAgain) }) {
        lastKnown(p.old, p.serverName)
        p.note?.let { item("note") { Note(NoteKind.Info, it) } }
        items(p.rows, key = { it.id.value }) { r ->
            Panel(outline = if (r.trouble != null) Atlas.colors.yoursNow else null) {
                Text(r.name, style = Atlas.type.title)
                Quiet(r.sendsTo)
                r.models?.let { Text(it) }
                r.key?.let { Text(it, color = Atlas.colors.go) }
                r.credit.forEach { Text(it, color = Atlas.colors.go) }
                r.trouble?.let { Text(it, color = Atlas.colors.yoursNow) }
                Quiet(r.sessions)
                if (r.editable || r.removable) Buttons {
                    if (r.editable) Button(WordsTalkFrame.change, { host.go(Place.ProviderEntry(place.server, r.id)) }, icon = AtlasIcon.Edit)
                    if (r.removable) Button(WordsAccounts.remove, { mind.remove(r.id) }, kind = ButtonKind.Danger, icon = AtlasIcon.Trash)
                }
            }
        }
        pressed(p.press)
        if (p.known && !p.old) item("add") { Button(WordsManageFrame.newProvider, { host.go(Place.ProviderEntry(place.server, null)) }, Modifier.fillMaxWidth(), kind = ButtonKind.Main, icon = AtlasIcon.Plus) }
    }
    YesDialog(p.question, { mind.yes() }, mind::no)
}

/**
 * Adding or changing a provider. The key is typed once and goes to the core as characters; the field is emptied once
 * it was saved, and nothing ever shows a stored key again: only that there is one.
 */
@Composable
internal fun ProviderFormPage(p: ProviderFormPicture, mind: ProviderFormDoes, host: ManageNav, place: Place.ProviderEntry) {
    var key by remember(place) { mutableStateOf("") }
    if (p.saved && key.isNotEmpty() && !p.keyTyped) key = ""
    nebrio.screens.parts.KeptHidden(p.secure)
    val list = p.services
    PageFrame(p.what ?: if (p.editing) WordsManageFrame.changeProvider else WordsManageFrame.newProvider, subtitle = p.serverName, onBack = host::leave, state = host.list(place)) {
        lastKnown(p.old, p.serverName)
        p.servicesNote?.let { item("services-note") { SaidNote(NoteKind.Info, it) } }
        // Which service comes first: the rest of the form is what that one needs.
        if (list != null) {
            if (list.isNotEmpty()) item("services") { Section(nebrio.manage.WordsRunsOn.services) { for (s in list) LinkRow(s.name, { mind.chooseService(s.serviceId) }) } }
            return@PageFrame
        }
        if (p.canChooseAgain) item("again") { Button(nebrio.manage.WordsRunsOn.otherKind, { key = ""; mind.chooseAgain() }) }
        if (p.toKnow.isNotEmpty()) item("know") { Panel { p.toKnow.forEach { Text(it) } } }
        if (!p.editing && p.what == null) item("kind") {
            Segments(listOf(WordsManageFrame.openRouter, WordsManageFrame.compatible), if (p.kind == ProviderKind.OpenRouter) 0 else 1, { mind.setKind(if (it == 0) ProviderKind.OpenRouter else ProviderKind.AnthropicCompatible) })
        }
        item("name") { TextInput(p.name, mind::setName, label = WordsManageFrame.name, error = p.problems["name"]) }
        if (p.addresses.isNotEmpty()) item("places") { ChoiceGroup { p.addresses.forEach { a -> OneOfRow(a.where ?: a.address, p.address == a.address, { mind.setAddress(a.address) }, subtitle = a.address.takeIf { a.where != null }) } } }
        if (p.asksAddress) item("address") { TextInput(p.address, mind::setAddress, label = WordsManageFrame.address, error = p.problems["address"], code = true) }
        item("key") {
            TextInput(key, { key = it; mind.setKey(it.toCharArray()) }, label = WordsManageFrame.key, kind = InputKind.Secret, error = p.problems["key"],
                help = p.keyHint ?: if (p.keyStored) WordsAccounts.keyStored(true) else null)
        }
        item("models") {
            Section(WordsTalkFrame.bandModel) {
                val m = p.models
                TextInput(m.main ?: "", { mind.setModels(m.copy(main = it.ifBlank { null })) }, label = WordsTalkFrame.bandModel, code = true)
                TextInput(m.large ?: "", { mind.setModels(m.copy(large = it.ifBlank { null })) }, label = WordsManageFrame.large, code = true)
                TextInput(m.middle ?: "", { mind.setModels(m.copy(middle = it.ifBlank { null })) }, label = WordsManageFrame.middle, code = true)
                TextInput(m.small ?: "", { mind.setModels(m.copy(small = it.ifBlank { null })) }, label = WordsManageFrame.small, code = true)
                if (p.editing && p.what == null) Button(WordsManageFrame.listModels, { mind.listModels() }, icon = AtlasIcon.ListBullets)
                p.modelNote?.let { Quiet(it) }
                if (p.modelChoices.isNotEmpty()) ChoiceGroup {
                    // A long catalogue is narrowed by what is typed above it.
                    p.modelChoices.filter { m.main.isNullOrBlank() || it in p.modelChoices && m.main in p.modelChoices || it.contains(m.main.orEmpty(), true) }.take(ModelsShown).forEach { id -> OneOfRow(id, m.main == id, { mind.setModels(m.copy(main = id)) }) }
                }
            }
        }
        p.check?.let { item("check") { SaidNote(NoteKind.Info, it) } }
        pressed(p.press)
        item("acts") {
            Buttons {
                Button(WordsManageFrame.check, mind::check, busy = p.checking, enabled = !p.old)
                Button(WordsHome.save, { mind.save() }, kind = ButtonKind.Main, busy = p.press.busy, enabled = !p.old)
            }
        }
    }
}

/** Of what a service offers, so many are drawn: more than a screen of them, and typing narrows them. */
private const val ModelsShown = 40

/**
 * Moving sessions to another provider, from a trouble's card: which of them, then where to. Without a provider there is the way to add one. Drawn once
 * over the whole app.
 */
@Composable
fun MovingSheet(p: MovingSessions.Picture?, does: MovingDoes, onAddProvider: (() -> Unit)? = null) {
    Sheet(visible = p != null, onDismiss = does::close, title = p?.words, wide = true) {
        if (p != null) {
            SheetTitle(p.words)
            p.note?.let { Quiet(it) }
            if (!p.lacksProvider && p.lines.isNotEmpty()) {
                Column { p.lines.forEach { l -> TickRow(l.name, l.picked, { does.pick(l.id, it) }, enabled = !p.press.busy) } }
                ChoiceGroup { p.providers.forEach { (id, name) -> OneOfRow(name, false, { does.choose(id) }, enabled = p.canGo) } }
            }
            if (p.lacksProvider && onAddProvider != null) Button(WordsManageFrame.newProvider, { does.close(); onAddProvider() }, kind = ButtonKind.Main, icon = AtlasIcon.Plus)
            PressNote(p.press)
        }
    }
    if (p != null) YesDialog(p.question, does::yes, does::no)
}
