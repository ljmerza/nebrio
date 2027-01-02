package nebrio.screens.manage

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.Code
import atlas.CodeKind
import atlas.LinkRow
import atlas.Metrics
import atlas.Note
import atlas.NoteKind
import atlas.Panel
import atlas.Section
import atlas.Sheet
import atlas.SwitchRow
import atlas.Tabs
import atlas.Tag
import atlas.TagStyle
import atlas.Text
import atlas.TextInput
import atlas.TopBar
import nebrio.home.WordsHome
import nebrio.home.WordsHomeFrame
import nebrio.manage.AddingAccount
import nebrio.manage.AgentAccountLine
import nebrio.manage.AgentAccountsPicture
import nebrio.manage.InsideSignInPicture
import nebrio.manage.SignInPage
import nebrio.manage.SigningInPicture
import nebrio.manage.WordsAgentAccounts
import nebrio.manage.WordsCommon
import nebrio.model.accounts.SharedPart
import nebrio.model.common.AgentKind
import nebrio.screens.parts.BackHold
import nebrio.screens.parts.Buttons
import nebrio.screens.parts.KeptHidden
import nebrio.screens.parts.PressNote
import nebrio.screens.parts.Quiet
import nebrio.screens.parts.SaidNote
import nebrio.screens.parts.SheetTitle
import nebrio.screens.parts.TerminalAround
import nebrio.screens.parts.TerminalBarKeys
import nebrio.screens.parts.TerminalDoes
import nebrio.screens.parts.TerminalOpen
import nebrio.screens.parts.drawn
import nebrio.screens.parts.lastOf
import nebrio.talk.TerminalPicture
import nebrio.talk.WordsTalkFrame

/** What the page of an agent's accounts can do: the core's `AgentAccountsScreen`, by the same names. */
interface AgentAccountsDoes : AnswersYes {
    fun startAdding() {}
    /** What is to be added. True: a subscription, whose form is here; false: the page opens the other form. */
    fun choose(kind: nebrio.model.accounts.EntryKind): Boolean = false
    fun cancelChoosing() {}
    fun addName(text: String) {}
    fun share(part: SharedPart, on: Boolean) {}
    fun cancelAdding() {}
    fun add() {}
    fun signIn(id: String) {}
    fun signInIsolated() {}
    fun showTerminal(attemptId: String) {}
    fun openPage(page: SignInPage) {}
    fun stop(attemptId: String) {}
    fun use(id: String) {}
    fun rename(id: String, name: String) {}
    /** What is wrong with a name for [id], as it is typed; null: fine. */
    fun nameWrong(id: String, name: String): String? = null
    fun makeMain(id: String) {}
    fun remove(id: String) {}
    /** The sign-in's terminal; closing it stops nothing. */
    val terminal: TerminalDoes get() = object : TerminalDoes {}
}

object AccountTags {
    fun account(id: String) = "account:$id"
    const val isolated = "account-isolated"; const val add = "account-add"; const val adding = "account-adding"; const val name = "account-name"
    const val choosing = "account-choosing"; fun kind(k: nebrio.model.accounts.EntryKind) = "account-kind:${k.wire}"
    const val terminal = "account-terminal"; const val rename = "account-rename"; const val signing = "account-signing"
}

/**
 * One agent's accounts on one server: each a folder the agent signs in to by itself,
 * what it shares, using, naming and removing it; and the isolated sessions' own sign-in with what it means. No allowance and
 * no limit is ever drawn here. While a sign-in's terminal is up it takes the page's place.
 */
@Composable
internal fun AgentAccountsPage(p: AgentAccountsPicture, does: AgentAccountsDoes, around: TerminalAround, host: ManageNav, place: Place.Accounts, agents: List<AgentKind>) {
    KeptHidden(p.secure)
    val up = p.terminal != TerminalPicture.Closed
    BackHold(up && host.onTop(place)) { does.terminal.close() }
    if (up) SignInTerminalPage(p, does, around)
    else PageFrame(p.title, subtitle = "${p.agent} · ${p.serverName}", onBack = host::leave, state = host.list(place)) {
        if (agents.size > 1) item("agents") {
            Tabs(agents.map { WordsCommon.agent(it) }, agents.indexOf(place.agent).takeIf { it >= 0 }, { i -> Place.Accounts(place.server, agents[i]).let { if (it != place) host.swapTop(it) } })
        }
        p.state?.let { item("state") { Note(NoteKind.Warning, it) } }
        // A server without accounts of its own: the page of the agent's one account has something to say.
        if (!p.known) { item("older") { LinkRow(p.agent, { host.go(Place.Agents(place.server, place.agent)) }, icon = AtlasIcon.Folder) }; return@PageFrame }
        item("intro") { Quiet(p.intro) }
        // One sign-in at a time: said once, here, and not again under every button it holds back.
        val runs = p.signIns.any { !it.over }
        val said = p.state ?: p.add.why?.takeIf { runs }
        if (p.state == null && said != null) item("runs") { SaidNote(NoteKind.Info, said) }
        items(p.accounts, key = { it.accountId }) { AccountView(it, does, said) }
        p.entries?.let { l -> items(l, key = { it.entryId }) { e -> EntryView(e, does) { host.go(Place.ProviderEntry(place.server, nebrio.model.common.ProviderId(e.entryId))) } } }
        if (p.add.drawn || p.accounts.isNotEmpty()) item("add") {
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
                OfferButton(p.addLabel, p.add, does::startAdding, Modifier.fillMaxWidth().testTag(AccountTags.add), icon = AtlasIcon.Plus)
                Whys(p.add, said = said)
            }
        }
        p.isolated?.let { item("isolated") { IsolatedView(it, does, said) } }
    }
    val top = host.onTop(place)
    ChoosingSheet(p.choosing.takeIf { top && !up }, p.addAccount, does) { kind -> if (!does.choose(kind)) host.go(Place.ProviderEntry(place.server, null, kind)) }
    AddingSheet(p.adding.takeIf { top && !up }, if (p.entries != null) WordsAgentAccounts.add else p.addLabel, does)
    YesDialog(p.question.takeIf { top }, does::yes, does::no)
}

/** Every sign-in there is on the page, the isolated sessions' last. */
private val AgentAccountsPicture.signIns: List<SigningInPicture> get() = accounts.mapNotNull { it.signingIn } + listOfNotNull(isolated?.signingIn)

/** One account: whose it is, how it stands, its folder and what it shares, a sign-in as it goes on, and what can be done. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AccountView(a: AgentAccountLine, does: AgentAccountsDoes, said: String?) {
    val c = Atlas.colors
    var more by remember(a.accountId) { mutableStateOf(false) }
    var naming by remember(a.accountId) { mutableStateOf(false) }
    Panel(Modifier.testTag(AccountTags.account(a.accountId))) {
        Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = a.spoken }, verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(a.name, style = Atlas.type.title)
            if (a.marks.isNotEmpty()) FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                a.marks.forEachIndexed { i, m -> Tag(m, if (i == 0 && a.marks.size > 1 || m == WordsAgentAccounts.inUse || m == nebrio.manage.WordsRunsOn.forNew) c.go else c.second, style = TagStyle.Outline) }
            }
            Text(a.state, color = if (a.needsSigningIn) c.yoursNow else c.words)
            a.paid?.let { Text(it, color = c.second) }
            listOfNotNull(a.what, a.whose, a.plan).takeIf { it.isNotEmpty() }?.let { Text(it.joinToString(" · "), color = c.second) }
            a.says?.let { Text(it, color = c.second) }
            a.ends?.let { Text(it, color = c.second) }
            a.running?.let { Text(it, color = c.second) }
        }
        a.signingIn?.let { SigningPart(it, does) }
        // While its own sign-in goes on, that is what there is to do.
        if (a.signingIn?.over != false) Buttons {
            OfferButton(WordsAgentAccounts.use, a.use, { does.use(a.accountId) }, kind = ButtonKind.Main, busy = a.press.busy)
            OfferButton(a.signInKey, a.signIn, { does.signIn(a.accountId) }, busy = a.press.busy)
        }
        if (a.signingIn?.over != false) Whys(a.use, a.signIn, said = said)
        CardFold(WordsHomeFrame.iconMore, more, { more = it }) {
            Text(a.whyShared ?: WordsAgentAccounts.shareTitle, color = if (a.whyShared != null) c.second else c.words, style = if (a.whyShared != null) Atlas.type.body else Atlas.type.strong)
            for (s in a.shares) Column(Modifier.fillMaxWidth()) {
                Text(s.label); Quiet(s.how); s.leftOut?.let { Quiet(it) }
            }
            Code(a.folder, CodeKind.Path, color = c.second)
            a.asked?.let { Quiet(it) }
            Buttons {
                OfferButton(WordsAgentAccounts.rename, a.rename, { naming = true })
                OfferButton(WordsAgentAccounts.makeMain, a.makeMain, { does.makeMain(a.accountId) })
                OfferButton(WordsAgentAccounts.remove, a.remove, { does.remove(a.accountId) }, kind = ButtonKind.Danger, icon = AtlasIcon.Trash)
            }
            Whys(a.rename, a.makeMain, a.remove, said = said)
        }
        PressNote(a.press)
    }
    RenameSheet(naming, a, does) { naming = false }
}

/** One with a key, or the usual folder as it was set up: what it is, who is paid, how it stands, and what can be done. */
@Composable
private fun EntryView(e: nebrio.manage.EntryLine, does: AgentAccountsDoes, onChange: () -> Unit) {
    val c = Atlas.colors
    var more by remember(e.entryId) { mutableStateOf(false) }
    Panel(Modifier.testTag(AccountTags.account(e.entryId))) {
        Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = e.spoken }, verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(e.name, style = Atlas.type.title)
            if (e.forNew) Tag(nebrio.manage.WordsRunsOn.forNew, c.go, style = TagStyle.Outline)
            Text(e.state, color = if (e.needsLook) c.yoursNow else c.words)
            e.says?.let { Text(it, color = if (e.needsLook) c.yoursNow else c.second) }
            Text(e.what, color = c.second)
            Text(e.paid, color = c.second)
            e.running?.let { Text(it, color = c.second) }
        }
        Buttons {
            OfferButton(WordsAgentAccounts.use, e.use, { does.use(e.entryId) }, kind = ButtonKind.Main, busy = e.press.busy)
            OfferButton(WordsTalkFrame.change, e.change, onChange, icon = AtlasIcon.Edit)
        }
        if (e.facts.isNotEmpty() || e.notIsolated != null || e.remove.drawn) CardFold(WordsHomeFrame.iconMore, more, { more = it }) {
            e.facts.forEach { Text(it, color = c.second) }
            e.notIsolated?.let { Quiet(it) }
            Buttons { OfferButton(WordsAgentAccounts.remove, e.remove, { does.remove(e.entryId) }, kind = ButtonKind.Danger, icon = AtlasIcon.Trash, busy = e.press.busy) }
            Whys(e.remove)
        }
        PressNote(e.press)
    }
}

/** What is it? Asked before anything else: what comes next is only what that needs. */
@Composable
private fun ChoosingSheet(kinds: List<nebrio.manage.AddChoice>?, account: nebrio.talk.Offer, does: AgentAccountsDoes, onKind: (nebrio.model.accounts.EntryKind) -> Unit) {
    val last = lastOf(kinds)
    Sheet(kinds != null, does::cancelChoosing, title = nebrio.manage.WordsRunsOn.whatIsIt) {
        Column(Modifier.fillMaxWidth().testTag(AccountTags.choosing), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
            SheetTitle(nebrio.manage.WordsRunsOn.whatIsIt)
            for (k in last.orEmpty()) {
                val own = k.kind == nebrio.model.accounts.EntryKind.Subscription
                atlas.LinkRow(k.label, { onKind(k.kind) }, Modifier.testTag(AccountTags.kind(k.kind)), subtitle = (if (own) account.why else null) ?: k.means, enabled = !own || account.can)
            }
        }
    }
}

@Composable
private fun RenameSheet(open: Boolean, a: AgentAccountLine, does: AgentAccountsDoes, onDone: () -> Unit) {
    Sheet(open, onDone, title = WordsAgentAccounts.rename) {
        var name by remember { mutableStateOf(a.name) }
        val wrong = does.nameWrong(a.accountId, name)
        SheetTitle(WordsAgentAccounts.rename)
        TextInput(name, { name = it }, Modifier.testTag(AccountTags.rename), label = WordsAgentAccounts.nameLabel, error = wrong)
        Button(WordsHome.save, { does.rename(a.accountId, name); onDone() }, Modifier.fillMaxWidth(), kind = ButtonKind.Main, enabled = wrong == null && name.trim() != a.name)
    }
}

/** The isolated sessions' own sign-in. What it means stands whole beside the button, always (TS-88). */
@Composable
private fun IsolatedView(i: InsideSignInPicture, does: AgentAccountsDoes, said: String?) {
    val c = Atlas.colors
    Section(i.title, Modifier.testTag(AccountTags.isolated)) {
        Panel {
            Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = i.spoken }, verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(i.state, style = Atlas.type.strong, color = if (i.needsSigningIn) c.yoursNow else c.words)
                listOfNotNull(i.whose, i.plan).takeIf { it.isNotEmpty() }?.let { Text(it.joinToString(" · "), color = c.second) }
                Text(i.says, color = c.second)
                i.note?.let { Text(it, color = c.second) }
                i.asked?.let { Quiet(it) }
            }
            Text(i.warns, color = c.yoursNow)
            i.signingIn?.let { SigningPart(it, does) }
            if (i.signingIn?.over != false) Buttons { OfferButton(i.signInKey, i.signIn, does::signInIsolated, busy = i.press.busy) }
            Whys(i.signIn, said = said)
            PressNote(i.press)
        }
    }
}

/** A sign-in as it goes on: its step, the page the agent asks to open (its host said before the press), its terminal, and stopping it. */
@Composable
private fun SigningPart(s: SigningInPicture, does: AgentAccountsDoes, inTerminal: Boolean = false) {
    Column(Modifier.fillMaxWidth().testTag(AccountTags.signing), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
        SaidNote(NoteKind.Info, s.words)
        s.timeLeft?.let { Quiet(it) }
        s.page?.let { page -> Quiet(page.says) }
        Buttons {
            s.page?.let { page -> Button(page.label, { does.openPage(page) }, kind = ButtonKind.Main, icon = AtlasIcon.External) }
            if (!inTerminal) OfferButton(WordsAgentAccounts.showTerminal, s.terminal, { does.showTerminal(s.attemptId) }, icon = AtlasIcon.Terminal)
            OfferButton(WordsAgentAccounts.stop, s.stop, { does.stop(s.attemptId) }, busy = s.press.busy)
        }
        PressNote(s.press)
    }
}

/** The terminal the agent's own sign-in runs in, in the page's place: what it is at, the page to open, and its cells. Nothing of it is kept, and that is said. */
@Composable
private fun SignInTerminalPage(p: AgentAccountsPicture, does: AgentAccountsDoes, around: TerminalAround) {
    val t = p.terminal
    val running = p.signIns.let { all -> all.firstOrNull { !it.over } ?: all.firstOrNull() }
    Column(Modifier.fillMaxSize().testTag(AccountTags.terminal)) {
        TopBar(title = WordsAgentAccounts.signIn, subtitle = "${p.agent} · ${p.serverName}", onBack = { does.terminal.close() }, keys = { if (t is TerminalPicture.Open) TerminalBarKeys(around, does.terminal) })
        Column(Modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge).padding(bottom = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Quiet(p.terminalNote)
            running?.let { SigningPart(it, does, inTerminal = t is TerminalPicture.Open || t is TerminalPicture.Opening) }
        }
        when (t) {
            is TerminalPicture.Open -> TerminalOpen(t, around, does.terminal, Modifier.weight(1f))
            is TerminalPicture.Opening, TerminalPicture.Closed -> atlas.EmptyState(WordsTalkFrame.openingTerminal, icon = AtlasIcon.Terminal)
            is TerminalPicture.Failed -> Over(NoteKind.Warning, t.says, does)
            is TerminalPicture.Ended -> Over(NoteKind.Info, t.says, does)
        }
    }
}

@Composable
private fun Over(kind: NoteKind, says: String, does: AgentAccountsDoes) = Column(Modifier.fillMaxWidth().padding(Metrics.screenEdge), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
    SaidNote(kind, says)
    Button(nebrio.screens.parts.ScreenStrings.close, { does.terminal.close() }, Modifier.fillMaxWidth())
}

/** A new account: its name, and part by part whether it shares what the usual folder has. Nothing is chosen beforehand (TS-87). */
@Composable
private fun AddingSheet(a: AddingAccount?, title: String, does: AgentAccountsDoes) {
    val last = lastOf(a)
    Sheet(a != null, does::cancelAdding, title = title, dismissible = a?.press?.busy != true, wide = true) {
        val f = last ?: return@Sheet
        Column(Modifier.fillMaxWidth().testTag(AccountTags.adding), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
            SheetTitle(title)
            TextInput(f.name, does::addName, Modifier.testTag(AccountTags.name), label = WordsAgentAccounts.nameLabel, error = f.nameWrong, enabled = !f.press.busy)
            Text(WordsAgentAccounts.shareTitle, style = Atlas.type.strong, heading = true)
            for (s in f.shares) SwitchRow(s.label, s.chosen, { does.share(s.part, it) }, subtitle = s.means, enabled = !f.press.busy)
            Quiet(f.note)
            PressNote(f.press)
            Button(WordsAgentAccounts.addYes, does::add, Modifier.fillMaxWidth(), kind = ButtonKind.Main, enabled = f.add.can, busy = f.press.busy)
            if (f.name.isNotBlank() && f.nameWrong == null) Whys(f.add)
        }
    }
}
