package nebrio.screens.manage

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.ChoiceGroup
import atlas.OneOfRow
import atlas.CodeKind
import atlas.IconKey
import atlas.InputKind
import atlas.Metrics
import atlas.NoteKind
import atlas.Panel
import atlas.Section
import atlas.Segments
import atlas.SwitchRow
import atlas.Text
import atlas.TextInput
import atlas.codeStyle
import nebrio.home.WordsHomeFrame
import nebrio.manage.SetupPicture
import nebrio.manage.SetupRow
import nebrio.manage.WordsAccounts
import nebrio.manage.WordsCommon
import nebrio.manage.WordsManageFrame
import nebrio.model.setup.Level
import nebrio.model.setup.SetupChange
import nebrio.screens.parts.Buttons
import nebrio.screens.parts.Quiet
import nebrio.screens.parts.SaidNote
import nebrio.screens.parts.drawn
import nebrio.talk.WordsTalkPages
import nebrio.tools.AddToolPicture
import nebrio.tools.OfferLine
import nebrio.tools.ToolDetailsPicture
import nebrio.tools.ToolScope
import nebrio.tools.ToolSignInPicture
import nebrio.tools.WordsTools

// ---- an agent's MCP servers: what one offers, on and off for whom, its sign-in, adding one

/** How an MCP server stands (the contract's `setupToolState`), as the core hands it back beside its row. */
internal enum class ToolStands(private val wire: String) {
    Connected("connected"), Failed("failed"), NeedsSignIn("needs_sign_in"), Pending("pending"), NotApproved("not_approved"), Off("off");

    /** It waits for the person to let it run. */
    val waitsForYes get() = this == Pending || this == NotApproved
    /** What it waits for can be pressed. */
    val waits get() = waitsForYes || this == NeedsSignIn

    companion object {
        /** Null: it isn't said, or a word only a newer server knows yet, for which there is nothing to press. */
        fun of(r: SetupRow?): ToolStands? = entries.firstOrNull { it.wire == r?.handBack }
    }
}

@Composable
private fun ToolStands?.color() = when {
    this == ToolStands.Connected -> Atlas.colors.go
    this == null || this == ToolStands.Off -> Atlas.colors.second
    else -> Atlas.colors.yoursNow
}

/**
 * One MCP server: its state, on and off for everyone in the project or for the person in it (Codex: everywhere), its
 * sign-in, and what it offers as a running session saw it. What the MCP server wrote stands behind a quote's bar.
 */
@Composable
internal fun ToolServerPage(p: ToolDetailsPicture, s: SetupPicture, does: ToolDetailsDoes, setup: SetupDoes, host: ManageNav, place: Place.ToolServer) {
    val r = s.rows.firstOrNull { it.section == SetupRow.Section.ToolServers && it.key == place.name }
    val state = ToolStands.of(r)
    val busy = s.press.busy
    val live = !s.old
    var scope by remember(place) { mutableStateOf(ToolScope.Local) }
    PageFrame(p.name, subtitle = s.serverName, onBack = host::leave, state = host.list(place),
        keys = { IconKey(AtlasIcon.Restart, does::read, label = WordsTalkPages.readAgain, enabled = p.again.can) }) {
        lastKnown(s.old, s.serverName)
        pressed(s.press)
        if (r != null) item("state") {
            Panel {
                (r.value ?: p.state)?.let { Text(it, style = Atlas.type.strong, color = state.color()) }
                Quiet((listOf(r.level) + r.more).filter { it.isNotBlank() }.joinToString(" · "))
                r.cannot?.let { Text(it) }
                ToolServerPresses(r, s, setup, host, place.server, place.agent)
            }
        }
        if (r != null && r.cannot == null && r.changeable && s.second != null && state?.waitsForYes != true) item("on") {
            Section(WordsTools.onOff) {
                val turn = s.second?.switchTool ?: nebrio.talk.Offer(false, null)
                if (s.isCodex(place)) Quiet(WordsTools.codexEverywhere)
                else if (turn.can) ChoiceGroup { for (x in listOf(ToolScope.Local, ToolScope.Project)) OneOfRow(WordsTools.scope(x.wire), scope == x, { scope = x }, enabled = !busy) }
                Buttons {
                    OfferButton(WordsManageFrame.switchOn, turn, { setup.switchToolServer(place.name, true, scope) }, busy = busy)
                    OfferButton(WordsCommon.switchOff, turn, { setup.switchToolServer(place.name, false, scope) }, busy = busy)
                }
                if (live) Whys(turn)
            }
        }
        // While there is no connection the page says so once, at its top.
        p.note?.takeIf { it != WordsCommon.notConnected(s.serverName) }?.let { item("note") { SaidNote(NoteKind.Info, it) } }
        if (p.known) {
            item("whose") { Section(WordsTools.offers) { p.whose?.let { Text(it, color = Atlas.colors.yoursNow) }; p.asOf?.let { Quiet(it) } } }
            p.instructions?.let { i -> item("instructions") { Section(WordsTools.instructions) { Theirs(i) } } }
            if (p.tools.isNotEmpty()) {
                item("h-tools") { Section(WordsTools.tools, trailing = p.tools.size.toString()) { } }
                items(p.tools.size, key = { "tool-$it" }) { i ->
                    val t = p.tools[i]
                    Panel(outline = if (t.destructive) Atlas.colors.yoursNow else null) {
                        Text(t.name, style = codeStyle(CodeKind.Id, strong = true))
                        Text(t.claim, color = if (t.destructive) Atlas.colors.yoursNow else Atlas.colors.second)
                        t.takes?.let { Quiet(it) }
                        Theirs(t.about)
                    }
                }
            }
            offered(WordsTools.prompts, "prompt", p.prompts)
            offered(WordsTools.resources, "resource", p.resources)
        }
    }
    YesDialog(s.question.takeIf { host.onTop(place) }, { setup.yes() }, setup::no)
}

private fun SetupPicture.isCodex(place: Place.ToolServer) = place.agent == nebrio.model.common.AgentKind.Codex

private fun LazyListScope.offered(title: String, key: String, lines: List<OfferLine>) {
    if (lines.isEmpty()) return
    item("h-$key") { Section(title, trailing = lines.size.toString()) { } }
    items(lines.size, key = { "$key-$it" }) { i ->
        Panel {
            Text(lines[i].name, style = codeStyle(CodeKind.Id, strong = true))
            lines[i].address?.let { Written(it) }
            Theirs(lines[i].about)
        }
    }
}

/** What can be pressed for an MCP server as it stands: approve or not, sign in, sign out, remove. */
@Composable
internal fun ToolServerPresses(r: SetupRow, s: SetupPicture, mind: SetupDoes, host: ManageNav, server: nebrio.model.common.ServerKey, agent: nebrio.model.common.AgentKind, waitingOnly: Boolean = false) {
    if (!r.changeable) return
    val busy = s.press.busy
    val state = ToolStands.of(r)
    fun can(change: String) = s.second?.cannot?.get(change) == null
    val let = s.second?.approveTool ?: nebrio.talk.Offer(false, null)
    val approve = state?.waitsForYes == true && can("tool_server_approve")
    val signIn = state == ToolStands.NeedsSignIn && can("tool_server_sign_in")
    val signOut = (state == ToolStands.Connected && r.more.none { it == WordsTools.notSignedIn }) && can("tool_server_sign_out")
    val remove = !waitingOnly && can("tool_server_remove")
    if (approve || signIn || signOut || remove) Buttons {
        if (approve) {
            OfferButton(WordsManageFrame.switchOn, let, { mind.approveToolServer(r.key, true) }, kind = ButtonKind.Main)
            OfferButton(WordsCommon.switchOff, let, { mind.approveToolServer(r.key, false) })
        }
        if (signIn) Button(WordsAccounts.signIn, { host.go(Place.ToolSignIn(server, agent, r.key, s.folders.firstOrNull { it.chosen }?.path)) }, kind = ButtonKind.Main, enabled = !busy)
        if (signOut) Button(WordsAccounts.signOut, { mind.signOutToolServer(r.key) }, enabled = !busy)
        if (remove) Button(WordsAccounts.remove, { mind.change(Level.User, SetupChange.ToolServerRemove(r.key)) }, kind = ButtonKind.Danger, icon = AtlasIcon.Trash, enabled = !busy)
    }
    if (approve && !s.old) Whys(let)
}

/**
 * Signing an MCP server in. The page's whole address is shown before it opens; what the browser ended on is
 * pasted here where the app can't catch it, sent once, and never drawn again.
 */
@Composable
internal fun ToolSignInPage(p: ToolSignInPicture, serverName: String, old: Boolean, does: ToolSignInDoes, host: ManageNav, place: Place.ToolSignIn) {
    var pasted by remember(place) { mutableStateOf("") }
    if (p.stage != ToolSignInPicture.Stage.OpenPage && pasted.isNotEmpty()) pasted = ""
    nebrio.screens.parts.KeptHidden(p.secure)
    PageFrame(p.title, subtitle = p.name + " · " + serverName, onBack = host::leave, state = host.list(place)) {
        lastKnown(old, serverName)
        if (p.words != p.title) item("words") { SaidNote(if (p.stage == ToolSignInPicture.Stage.Failed) NoteKind.Warning else NoteKind.Info, p.words) }
        p.note?.let { item("note") { SaidNote(NoteKind.Warning, it) } }
        pressed(p.press)
        if (p.stage == ToolSignInPicture.Stage.OpenPage) item("page") {
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
                p.pageAddress?.let { Written(it) }
                OfferButton(WordsTools.openPage, p.page, does::openPage, Modifier.fillMaxWidth(), kind = ButtonKind.Main, icon = AtlasIcon.External)
                if (p.canPaste) {
                    TextInput(pasted, { pasted = it }, label = WordsTools.pasteLabel, code = true)
                    Buttons {
                        Button(WordsTools.pasteAddress, does::pasteFromClipboard, busy = p.press.busy)
                        Button(WordsTools.sendAddress, { val a = pasted.toCharArray(); pasted = ""; does.paste(a) }, kind = ButtonKind.Main, enabled = pasted.isNotBlank() && !p.press.busy)
                    }
                }
            }
        }
        p.timeLeft?.let { item("left") { Quiet(it) } }
        if (p.start.drawn || p.canCancel || p.stage == ToolSignInPicture.Stage.Starting || p.stage == ToolSignInPicture.Stage.Checking) item("acts") {
            Buttons {
                if (p.stage != ToolSignInPicture.Stage.Done) OfferButton(WordsTools.signIn, p.start, does::start, kind = ButtonKind.Main, busy = p.press.busy || p.stage == ToolSignInPicture.Stage.Starting || p.stage == ToolSignInPicture.Stage.Checking)
                if (p.canCancel) Button(WordsAccounts.cancel, does::cancel)
            }
        }
        if (!old) item("why") { Whys(p.start) }
    }
}

/**
 * Adding an MCP server by a form: its name and its address or command; its values, its way of answering and whom it
 * is for are folded until asked for. A value is typed hidden, sent once and never shown again.
 */
@Composable
internal fun AddToolPage(p: AddToolPicture, serverName: String, does: AddToolDoes, host: ManageNav, place: Place.AddTool) {
    var name by remember(place) { mutableStateOf(p.name) }
    var address by remember(place) { mutableStateOf(p.address) }
    var command by remember(place) { mutableStateOf(p.command) }
    var args by remember(place) { mutableStateOf(p.args.joinToString("\n")) }
    val fields = remember(place) { mutableStateListOf<Pair<String, String>>().also { l -> p.fields.forEach { l.add(it.name to "") } } }
    var more by remember(place) { mutableStateOf(false) }
    LaunchedEffect(p.added) { if (p.added) { name = ""; address = ""; command = ""; args = ""; fields.clear(); more = false } }
    PageFrame(p.title, subtitle = serverName, onBack = host::leave, state = host.list(place)) {
        if (p.added) item("added") { SaidNote(NoteKind.Info, WordsTools.added) }
        p.note?.let { item("note") { Quiet(it) } }
        item("name") { TextInput(name, { name = it; does.name(it) }, label = WordsTools.name, code = true) }
        item("kind") { Segments(listOf(WordsTools.byAddress, WordsTools.byCommand), if (p.byCommand) 1 else 0, { fields.clear(); does.byCommand(it == 1) }) }
        if (p.byCommand) {
            item("command") { TextInput(command, { command = it; does.command(it) }, label = WordsTools.command, code = true) }
            item("args") { TextInput(args, { args = it; does.args(it.lines().filter { l -> l.isNotEmpty() }) }, label = WordsTools.args, code = true, kind = InputKind.Lines(1, 6)) }
        } else item("address") { TextInput(address, { address = it; does.address(it) }, label = WordsManageFrame.address, code = true, placeholder = "https://") }
        item("more") {
            CardFold(WordsHomeFrame.iconMore, more, { more = it }) {
                Text(if (p.byCommand) WordsManageFrame.env else WordsTools.headers, style = Atlas.type.strong)
                Quiet(p.writeOnly)
                fields.forEachIndexed { i, f ->
                    Panel {
                        TextInput(f.first, { fields[i] = it to f.second; does.field(i, it) }, label = WordsManageFrame.name, code = true)
                        TextInput(f.second, { fields[i] = f.first to it; does.value(i, it.toCharArray()) }, label = WordsManageFrame.envValue, code = true, kind = InputKind.Secret)
                        Button(WordsAccounts.remove, { fields.removeAt(i); does.removeField(i) }, icon = AtlasIcon.Trash)
                    }
                }
                Button(WordsTools.addField, { fields.add("" to ""); does.addField() }, icon = AtlasIcon.Plus)
                if (!p.byCommand) SwitchRow(WordsTools.events, p.events, does::events, subtitle = WordsTools.eventsSub)
                if (p.scopes.isNotEmpty()) {
                    Text(WordsTools.forWhom, style = Atlas.type.strong)
                    ChoiceGroup { p.scopes.forEach { s -> OneOfRow(s.label, s.chosen, { does.scope(s.scope) }, subtitle = s.offer.why, enabled = s.offer.can) } }
                }
            }
        }
        pressed(p.press)
        item("add") {
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
                OfferButton(p.addLabel, p.add, does::add, Modifier.fillMaxWidth(), kind = ButtonKind.Main, icon = AtlasIcon.Plus, busy = p.press.busy)
                // Just added, the empty form doesn't ask for a name at once.
                if (!p.added) Whys(p.add)
            }
        }
    }
    YesDialog(p.question.takeIf { host.onTop(place) }, does::yes, does::no)
}
