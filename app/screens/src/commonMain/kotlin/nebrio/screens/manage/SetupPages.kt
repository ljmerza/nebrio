package nebrio.screens.manage


import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.Chips
import atlas.ChoiceGroup
import atlas.OneOfRow
import atlas.CodeBlock
import atlas.CodeKind
import atlas.CommandBox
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
import atlas.SwitchRow
import atlas.Text
import atlas.TextInput
import atlas.TickRow
import atlas.codeStyle
import kotlin.math.roundToInt
import nebrio.home.WordsHome
import nebrio.home.WordsHomeFrame
import nebrio.manage.AgentUpdatePicture
import nebrio.manage.HealthPicture
import nebrio.manage.SetupPicture
import nebrio.manage.SetupRow
import nebrio.manage.UpkeepPicture
import nebrio.manage.WordsAccounts
import nebrio.manage.WordsAgentUpdate
import nebrio.manage.WordsCommon
import nebrio.manage.WordsManageFrame
import nebrio.manage.WordsSetup
import nebrio.model.common.AgentKind
import nebrio.model.setup.Level
import nebrio.model.setup.SetupChange
import nebrio.screens.parts.Buttons
import nebrio.screens.parts.LabelValue
import nebrio.screens.parts.PressNote
import nebrio.screens.parts.Quiet
import nebrio.screens.parts.SaidNote
import nebrio.screens.parts.drawn
import nebrio.talk.WordsTalkFrame
import nebrio.talk.WordsTalkPages
import nebrio.tools.WordsTools

/** Where a row is set (`SetupRow.at`); a row without a place is changed at the user level. */
private fun levelOf(r: SetupRow): Level = r.at ?: Level.User

private fun sectionTitle(s: SetupRow.Section) = when (s) {
    SetupRow.Section.Everyday -> WordsManageFrame.everyday; SetupRow.Section.Settings -> WordsManageFrame.allSettings; SetupRow.Section.Rules -> WordsHomeFrame.rules
    SetupRow.Section.Env -> WordsManageFrame.env; SetupRow.Section.ToolServers -> WordsManageFrame.toolServers; SetupRow.Section.Plugins -> WordsManageFrame.plugins; SetupRow.Section.Skills -> WordsManageFrame.skills
}

/** The three lists a rule can be in, by their wire names; a rule row names its list in the core's words. */
private val ruleLists = listOf("allow", "ask", "deny")
private fun ruleWords(list: String) = WordsSetup.ruleList(list)
/** A rule's list, as the core hands it back (`SetupRow.handBack`). */
private fun listNameOf(r: SetupRow): String? = r.handBack?.takeIf { it in ruleLists }

/**
 * The agent's own setup. The page itself holds what is set every day and leads to each long part; each
 * part is a page of its own over the same mind, so a change counts everywhere at once.
 */
@Composable
internal fun SetupPage(p: SetupPicture, mind: SetupDoes, host: ManageNav, place: Place.Setup) {
    val section = place.section
    val rows = p.rows.filter { it.section == (section ?: SetupRow.Section.Everyday) }
    val busy = p.press.busy
    var query by remember(place) { mutableStateOf("") }
    PageFrame(if (section == null) WordsManageFrame.setup(p.agentName) else sectionTitle(section), subtitle = p.serverName, onBack = host::leave, state = host.list(place),
        keys = { IconKey(AtlasIcon.Restart, mind::read, label = WordsTalkPages.readAgain, enabled = !p.loading) }) {
        lastKnown(p.old, p.serverName)
        if (!p.known) { item("unknown") { Note(NoteKind.Info, p.note ?: WordsCommon.needsUpdating(p.serverName)) }; return@PageFrame }
        if (p.loading && p.rows.isEmpty()) item("loading") { Quiet(WordsManageFrame.opening) }
        p.note?.let { item("note") { SaidNote(NoteKind.Info, it) } }
        pressed(p.press)
        // On every page of the setup, at its top, which folder it is seen from.
        if (p.folders.isNotEmpty() || p.seenFrom.isNotEmpty()) item("seen-from") { SeenFrom(p, mind, busy) }
        if (section == null) {
            item("head") {
                Panel {
                    p.account?.let { Text(it) }
                    p.allowance?.let { a -> a.fill?.let { Meter(a.short, it.toFloat(), figure = nebrio.manage.WordsAccounts.used((it * 100).roundToInt())) } ?: Quiet(a.short) }
                    p.version?.let { LabelValue(p.agentName, it, code = atlas.CodeKind.Id) }
                }
            }
            p.undo?.let { u -> item("undo") { LinkRow(WordsManageFrame.undo, { mind.undo() }, subtitle = u, icon = AtlasIcon.Restart, enabled = !busy && !p.old, chevron = false) } }
        }
        when (section) {
            null, SetupRow.Section.Everyday -> items(rows, key = { it.key }) { r -> EverydayRow(mind, r, busy) }
            SetupRow.Section.Settings -> {
                item("search") { TextInput(query, { query = it; mind.search(it) }, placeholder = WordsManageFrame.search, kind = InputKind.Search) }
                items(rows, key = { it.key }) { r -> SettingRow(mind, r, busy) }
            }
            SetupRow.Section.Rules -> {
                for (list in ruleLists) {
                    val these = rows.filter { listNameOf(it) == list }
                    item("h-$list") { Section(ruleWords(list), trailing = these.size.toString()) { } }
                    items(these, key = { it.key }) { r -> RuleRow(mind, r, busy) }
                }
                item("add") { AddRule(mind, busy) }
            }
            SetupRow.Section.Env -> {
                items(rows, key = { it.key }) { r -> EnvRow(mind, r, busy) }
                item("add") { AddEnv(mind, busy) }
            }
            SetupRow.Section.ToolServers -> {
                val more = p.second
                // What this agent has no way to do is said once, before the person tries.
                cannotDo(more, "tool_server_switch", "tool_server_add", "tool_server_sign_in")
                items(rows, key = { it.key }) { r -> ToolServerRow(mind, r, p, host, place) }
                if (more != null) {
                    if (more.cannot["tool_server_add"] == null && more.add.drawn) item("add") { Button(WordsTools.addTitle, { host.go(Place.AddTool(place.server, place.agent)) }, Modifier.fillMaxWidth(), icon = AtlasIcon.Plus, enabled = more.add.can) }
                    if (more.cannot["approvals_forget"] == null && more.forget.drawn) item("forget") {
                        Panel { Quiet(more.forgetWhy); OfferButton(more.forgetLabel, more.forget, { mind.forgetApprovals() }, icon = AtlasIcon.Restart); if (!p.old) Whys(more.forget) }
                    }
                }
            }
            SetupRow.Section.Plugins -> {
                cannotDo(p.second, "plugin_switch", "plugin_install", "plugin_option", "marketplace_update")
                items(rows, key = { it.key }) { r -> PluginRow(mind, r, p) }
                item("find") { FindPlugins(mind, p) }
                p.second?.let { m -> if (m.marketplaces.isNotEmpty() && m.cannot["marketplace_update"] == null) item("marketplaces") { Marketplaces(mind, m) } }
            }
            SetupRow.Section.Skills -> {
                cannotDo(p.second, "skill_set")
                items(rows, key = { it.key }) { r -> SkillRow(mind, r, busy) }
            }
        }
        // Not before the first reading is there: what isn't known yet has no number, and these rows would move away under a finger.
        if (section == null && !(p.loading && p.rows.isEmpty())) {
            item("parts") {
                Section(WordsHomeFrame.iconMore) {
                    for (s in listOf(SetupRow.Section.ToolServers, SetupRow.Section.Plugins, SetupRow.Section.Skills, SetupRow.Section.Env, SetupRow.Section.Rules, SetupRow.Section.Settings)) {
                        val n = p.rows.count { it.section == s }
                        LinkRow(sectionTitle(s), { host.go(Place.Setup(place.server, place.agent, s)) }, value = n.toString().takeIf { p.rows.isNotEmpty() })
                    }
                }
            }
            if (p.files.isNotEmpty()) item("files") {
                Section(WordsManageFrame.filesItReads) {
                    p.files.forEach { (path, state) -> Column { Text(path, style = codeStyle(CodeKind.Path)); state?.let { Quiet(it) } } }
                    p.leftOut?.let { Quiet(it) }
                }
            }
            if (place.agent == AgentKind.ClaudeCode) item("text") { FileText(mind, p.text, busy, p.old) }
        }
    }
    YesDialog(p.question.takeIf { host.onTop(place) }, { mind.yes() }, mind::no)
}

/** Each of [changes] this agent has no way to do, in the core's words, once. */
private fun LazyListScope.cannotDo(m: nebrio.manage.SetupMore?, vararg changes: String) {
    val says = changes.mapNotNull { m?.cannot?.get(it) }.distinct()
    if (says.isNotEmpty()) item("cannot") { Note(NoteKind.Info, says.first(), body = says.drop(1).joinToString("\n").ifEmpty { null }) }
}

/**
 * Which folder the setup is seen from ("As seen from …"), and the folders to see it from, the home folder
 * first. Choosing one reads the setup again from there (`AgentSetupScreen.chooseFolder`).
 */
@Composable
private fun SeenFrom(p: SetupPicture, mind: SetupDoes, busy: Boolean) {
    Panel(Modifier.testTag(SetupTags.seenFrom)) {
        Text(p.seenFrom)
        if (p.folders.size > 1) Chips(p.folders.map { it.name }, p.folders.indices.filter { p.folders[it].chosen }.toSet(),
            { i -> if (!busy && !p.folders[i].chosen) mind.chooseFolder(p.folders[i].path) }, tick = false)
    }
}

/** Test tags of the setup page. */
object SetupTags {
    const val seenFrom = "setup:seen-from"
}

@Composable
private fun EverydayRow(mind: SetupDoes, r: SetupRow, busy: Boolean) {
    val key = r.key.substringBefore('/')
    val model = r.key.substringAfter('/', "").ifEmpty { null }
    Panel {
        val turn = r.turn
        if (turn != null) SwitchRow(r.label, r.value == turn.on, { mind.setEveryday(key, if (it) turn.on else turn.off, model) }, subtitle = r.counts, enabled = r.changeable && !busy)
        else { LabelValue(r.label, r.value ?: WordsManageFrame.usual, code = r.value?.let { atlas.CodeKind.Source }); r.counts?.let { Quiet(it) } }
        r.note?.let { Text(it, color = Atlas.colors.yoursNow) }
        if (turn == null && r.choices.isNotEmpty()) {
            ChoiceGroup { r.choices.forEach { c -> OneOfRow(c, c == r.value, { mind.setEveryday(key, c, model) }, enabled = r.changeable && !busy) } }
        }
    }
}

/** A value beside its name: a setting can hold a whole list, so no more of it than a phone's line takes; pressed, the row shows it whole. */
private fun inOneLine(value: String) = if (value.length > LINE_LETTERS) value.take(LINE_LETTERS - 1).trimEnd() + "…" else value
/** The narrowest phones are 320 dp wide; less the edges that is about forty letters of the text's usual size. */
private const val LINE_LETTERS = 40

@Composable
private fun SettingRow(mind: SetupDoes, r: SetupRow, busy: Boolean) {
    var open by remember(r.key) { mutableStateOf(false) }
    var text by remember(r.key, r.value) { mutableStateOf(if (r.value == WordsSetup.hidden) "" else r.value ?: "") }
    Panel {
        LinkRow(r.label, { open = !open }, subtitle = r.key, value = r.value?.let(::inOneLine) ?: "—", chevron = r.changeable)
        Quiet(listOfNotNull(r.level, r.counts).joinToString(" · "))
        r.note?.let { Text(it, color = Atlas.colors.yoursNow) }
        if (open && r.changeable) {
            TextInput(text, { text = it }, label = r.key, code = true, kind = InputKind.Lines(1, 6))
            Buttons {
                Button(WordsHome.save, { mind.change(levelOf(r), SetupChange.SetSetting(r.key, text)) }, kind = ButtonKind.Main, enabled = !busy)
                Button(WordsAccounts.remove, { mind.change(levelOf(r), SetupChange.RemoveSetting(r.key)) }, kind = ButtonKind.Danger, enabled = !busy)
            }
        }
    }
}

@Composable
private fun RuleRow(mind: SetupDoes, r: SetupRow, busy: Boolean) {
    var editing by remember(r.key) { mutableStateOf(false) }
    var text by remember(r.key, r.value) { mutableStateOf(r.value ?: "") }
    var keep by remember(r.key) { mutableStateOf(false) }
    val level = levelOf(r)
    Panel(outline = if (r.note == WordsSetup.wouldBeIgnored) Atlas.colors.yoursNow else null) {
        Text(r.value ?: "", style = codeStyle(CodeKind.Source))
        Quiet(r.level)
        r.note?.let { Text(it, color = Atlas.colors.yoursNow) }
        if (r.changeable) {
            if (editing) {
                TextInput(text, { text = it }, label = r.label, code = true)
                TickRow(WordsManageFrame.keepAsTyped, keep, { keep = it })
                Buttons { Button(WordsHome.save, { mind.change(level, SetupChange.ChangeRule(r.key, text, keep)); editing = false }, kind = ButtonKind.Main, enabled = !busy && text.isNotBlank()) }
            }
            Segments(ruleLists.map(::ruleWords), ruleLists.indexOf(listNameOf(r)).takeIf { it >= 0 },
                { i -> val to = ruleLists[i]; if (to != listNameOf(r)) mind.change(level, SetupChange.MoveRule(r.key, to)) }, enabled = { !busy })
            Buttons {
                Button(WordsTalkFrame.change, { editing = !editing }, icon = AtlasIcon.Edit, enabled = !busy)
                Button(WordsAccounts.remove, { mind.change(level, SetupChange.RemoveRule(r.key)) }, kind = ButtonKind.Danger, icon = AtlasIcon.Trash, enabled = !busy)
            }
        }
    }
}

@Composable
private fun AddRule(mind: SetupDoes, busy: Boolean) {
    var list by remember { mutableStateOf(1) }
    var text by remember { mutableStateOf("") }
    var keep by remember { mutableStateOf(false) }
    Section(WordsManageFrame.newRule) {
        Segments(ruleLists.map(::ruleWords), list, { list = it })
        TextInput(text, { text = it }, label = WordsManageFrame.newRule, code = true)
        TickRow(WordsManageFrame.keepAsTyped, keep, { keep = it })
        Button(WordsTalkFrame.add, { mind.change(Level.User, SetupChange.AddRule(ruleLists[list], text.trim(), keep)); text = "" }, kind = ButtonKind.Main, icon = AtlasIcon.Plus, enabled = !busy && text.isNotBlank())
    }
}

@Composable
private fun EnvRow(mind: SetupDoes, r: SetupRow, busy: Boolean) {
    val level = levelOf(r)
    var value by remember(r.key, r.value) { mutableStateOf("") }
    Panel {
        if (r.choices.isNotEmpty()) SwitchRow(r.label, r.value == "on", { mind.switchEnv(r.key, level, it) }, subtitle = r.level, enabled = r.changeable && !busy)
        else {
            Text(r.label, style = codeStyle(CodeKind.Id, strong = true))
            Quiet(listOfNotNull(r.level, r.value?.ifEmpty { null }).joinToString(" · "))
            if (r.changeable) {
                TextInput(value, { value = it }, label = WordsManageFrame.envValue, code = true, kind = if (r.value == WordsSetup.hidden) InputKind.Secret else InputKind.Line)
                Buttons { Button(WordsHome.save, { mind.change(level, SetupChange.SetEnv(r.key, value, false)); value = "" }, kind = ButtonKind.Main, enabled = !busy && value.isNotEmpty()) }
            }
        }
        r.note?.let { Quiet(it) }
        if (r.changeable) Button(WordsAccounts.remove, { mind.change(level, SetupChange.RemoveEnv(r.key)) }, kind = ButtonKind.Danger, icon = AtlasIcon.Trash, enabled = !busy)
    }
}

@Composable
private fun AddEnv(mind: SetupDoes, busy: Boolean) {
    var name by remember { mutableStateOf("") }
    var value by remember { mutableStateOf("") }
    Section(WordsTalkFrame.add) {
        TextInput(name, { name = it }, label = WordsManageFrame.envName, code = true)
        TextInput(value, { value = it }, label = WordsManageFrame.envValue, code = true)
        Button(WordsTalkFrame.add, { mind.change(Level.User, SetupChange.SetEnv(name.trim(), value, false)); name = ""; value = "" }, kind = ButtonKind.Main, icon = AtlasIcon.Plus, enabled = !busy && name.isNotBlank())
    }
}

/** An MCP server in the list: its state and what it waits for; everything else is on its own page. */
@Composable
private fun ToolServerRow(mind: SetupDoes, r: SetupRow, p: SetupPicture, host: ManageNav, place: Place.Setup) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
        LinkRow(nebrio.talk.Visible.line(r.label), { host.go(Place.ToolServer(place.server, place.agent, r.key)) }, subtitle = (listOfNotNull(r.value, r.level) + r.more).filter { it.isNotBlank() }.joinToString("\n"))
        // What it waits for is pressed here too; on, off, signing out and removing are on its page.
        if (r.changeable && ToolStands.of(r)?.waits == true) ToolServerPresses(r, p, mind, host, place.server, place.agent, waitingOnly = true)
    }
}

@Composable
private fun PluginRow(mind: SetupDoes, r: SetupRow, p: SetupPicture) {
    val busy = p.press.busy
    fun can(change: String) = p.second?.cannot?.get(change) == null
    val options = p.second?.options.orEmpty().filter { it.plugin == r.key }
    var open by remember(r.key) { mutableStateOf(false) }
    Panel {
        if (r.cannot == null) SwitchRow(r.label, r.value == "on", { mind.change(Level.User, SetupChange.PluginSwitch(r.key, it)) }, subtitle = r.level, enabled = r.changeable && !busy)
        else { Text(r.label, style = Atlas.type.strong); Quiet(listOfNotNull(r.level, r.value?.let(WordsSetup::skillState)).joinToString(" · ")) }
        r.note?.let { Quiet(it) }
        val update = r.note?.contains(WordsSetup.updateAvailable) == true && can("plugin_update")
        if (r.changeable && (update || can("plugin_remove"))) Buttons {
            if (update) Button(WordsManageFrame.updateNow, { mind.change(Level.User, SetupChange.PluginUpdate(r.key)) }, kind = ButtonKind.Main, enabled = !busy)
            if (can("plugin_remove")) Button(WordsAccounts.remove, { mind.change(Level.User, SetupChange.PluginRemove(r.key)) }, kind = ButtonKind.Danger, icon = AtlasIcon.Trash, enabled = !busy)
        }
        if (options.isNotEmpty() && can("plugin_option")) CardFold(WordsManageFrame.pluginOptions, open, { open = it }) { options.forEach { PluginOption(mind, it, busy) } }
    }
}

/** An option of a plugin: a yes or no as a switch, else a field; a hidden one is only ever written. */
@Composable
private fun PluginOption(mind: SetupDoes, o: nebrio.manage.PluginOptionLine, busy: Boolean) {
    var text by remember(o.plugin, o.key, o.value) { mutableStateOf(o.value ?: "") }
    if (o.hidden == null && (o.value == "true" || o.value == "false")) {
        SwitchRow(o.key, o.value == "true", { mind.setPluginOption(o.plugin, o.key, it.toString().toCharArray()) }, enabled = o.can.can && !busy)
        return
    }
    TextInput(text, { text = it }, label = o.key, code = true, kind = if (o.hidden != null) InputKind.Secret else InputKind.Line, help = o.hidden, enabled = o.can.can)
    OfferButton(WordsHome.save, if (text.isEmpty() || text == o.value) nebrio.talk.Offer(false, "") else o.can, { val t = text.toCharArray(); if (o.hidden != null) text = ""; mind.setPluginOption(o.plugin, o.key, t) }, busy = busy)
}

/** Finding a plugin in the known marketplaces, and installing one for the person or for the project chosen above. */
@Composable
private fun FindPlugins(mind: SetupDoes, p: SetupPicture) {
    var q by remember { mutableStateOf("") }
    val s = p.plugins
    val install = p.second?.cannot?.get("plugin_install") == null
    Section(WordsManageFrame.findPlugins) {
        TextInput(q, { q = it }, placeholder = WordsManageFrame.pluginQuery, kind = InputKind.Search)
        Button(WordsManageFrame.findPlugins, { mind.findPlugins(q.trim()) }, icon = AtlasIcon.Search, enabled = q.isNotBlank() && s?.can != false, busy = s?.press?.busy == true)
        if (s == null) { p.found.forEach { Text(it) }; return@Section }
        s.why?.takeIf { !p.old }?.let { Quiet(it) }
        PressNote(s.press)
        s.empty?.let { Quiet(it) }
        s.found.forEach { f ->
            val here = p.rows.any { it.section == SetupRow.Section.Plugins && it.key == f.id }
            Panel {
                Text(f.name, style = Atlas.type.strong)
                Quiet(f.marketplace)
                f.description?.let { atlas.QuoteBar { Text(it, color = Atlas.colors.second) } }
                if (here) Text(WordsManageFrame.installedHere, color = Atlas.colors.go)
                else if (install && !p.old) Buttons {
                    Button(WordsManageFrame.installForMe, { mind.installPlugin(f.id, f.marketplace, false) }, kind = ButtonKind.Main, enabled = !p.press.busy)
                    p.second?.installForProject?.let { o -> if (o.can) Button(WordsManageFrame.installForProject, { mind.installPlugin(f.id, f.marketplace, true) }, enabled = !p.press.busy) }
                }
            }
        }
        // For a project one has to be chosen: said once, not under each.
        if (s.found.any { f -> p.rows.none { it.section == SetupRow.Section.Plugins && it.key == f.id } } && install && !p.old) p.second?.installForProject?.takeIf { !it.can }?.why?.let { Column { Text(WordsManageFrame.installForProject, style = Atlas.type.strong); Quiet(it) } }
    }
}

/** The marketplaces the plugins come from, brought up to date one by one or all at once. */
@Composable
private fun Marketplaces(mind: SetupDoes, m: nebrio.manage.SetupMore) {
    Section(WordsManageFrame.marketplaces, subtitle = m.updateNote) {
        Buttons {
            if (m.marketplaces.size > 1) OfferButton(m.updateAllLabel, m.updateAll, { mind.updateMarketplace(null) }, icon = AtlasIcon.Download)
            m.marketplaces.forEach { x -> OfferButton(x.label, x.offer, { mind.updateMarketplace(x.name) }) }
        }
    }
}

@Composable
private fun SkillRow(mind: SetupDoes, r: SetupRow, busy: Boolean) {
    // The chosen state is the one the core hands back (`handBack`); each choice is worded by `WordsSetup.skillState`.
    Panel {
        Text(r.label, style = codeStyle(CodeKind.Id, strong = true))
        r.note?.let { Quiet(it) }
        r.more.forEach { Quiet(it) }
        if (r.cannot != null) Text(r.value ?: "", color = Atlas.colors.second)
        else ChoiceGroup {
            for (st in r.choices) {
                val words = WordsSetup.skillState(st)
                OneOfRow(words, r.handBack == st, { if (r.handBack != st) mind.switchSkill(r.key, st) }, enabled = r.changeable && !busy)
            }
        }
    }
}

/** The levels whose settings are a file of the person's own to change; what an organisation sets or a start passes on isn't. */
private val withFile = listOf(Level.User, Level.Project, Level.Local)

@Composable
private fun FileText(mind: SetupDoes, t: nebrio.manage.SetupPicture.Text?, busy: Boolean, old: Boolean) {
    var edit by remember(t) { mutableStateOf(t?.text ?: "") }
    Section(WordsManageFrame.settingsFile) {
        Segments(withFile.map { WordsSetup.level(it) }, withFile.indexOfFirst { t?.level == it.wire }.takeIf { it >= 0 }, { mind.showText(withFile[it]) }, enabled = { !old })
        if (t != null) {
            Text(t.path, style = codeStyle(CodeKind.Path), color = Atlas.colors.second)
            if (t.canChange) {
                TextInput(edit, { edit = it }, code = true, kind = InputKind.Lines(4, 16), label = t.path)
                Button(WordsManageFrame.replaceText, { mind.replaceText(Level.entries.firstOrNull { it.wire == t.level } ?: Level.User, edit) }, kind = ButtonKind.Main, enabled = !busy && edit != t.text)
            } else CodeBlock(t.text)
        }
    }
}

// ---- keeping a program current

/** What is installed and what is out, updating now, the switch by which the server does it, and what was updated. */
@Composable
internal fun UpdatePage(p: AgentUpdatePicture, mind: AgentUpdateDoes, host: ManageNav, place: Place.Update) {
    PageFrame(WordsManageFrame.updatePage, subtitle = p.name + " · " + p.serverName, onBack = host::leave, state = host.list(place)) {
        lastKnown(p.old, p.serverName)
        item("versions") {
            Panel {
                Text(p.installed)
                p.newer?.let { Text(it, color = Atlas.colors.yoursNow) }
                p.standing?.let { Text(it) }
                p.lookedAt?.let { Quiet(it) }
                p.running?.let { Text(it, color = Atlas.colors.go) }
                p.only?.let { Quiet(it) }
            }
        }
        p.notFromPhone?.let { n -> item("cant") { Panel { Text(n); ByHand(p.command) { mind.copyCommand(false) } } } }
        pressed(p.press)
        if (p.canLook || p.canUpdate || p.press.busy) item("acts") {
            Buttons {
                Button(WordsManageFrame.lookForUpdate, mind::check, enabled = p.canLook, busy = p.press.busy)
                if (p.canUpdate) Button(WordsManageFrame.updateNow, mind::start, kind = ButtonKind.Main)
            }
        }
        p.upkeep?.let { k -> item("upkeep") { Upkeep(k, mind, p.old) } }
        if (p.output.isNotEmpty()) item("output") { Section(WordsManageFrame.output) { CodeBlock(p.output.joinToString("\n")) } }
        if (p.history.isNotEmpty()) item("history") {
            Section(WordsAgentUpdate.history) { p.history.forEach { h -> Panel { Text(h.words); Quiet(h.at); h.says?.let { Quiet(it) } } } }
        }
    }
    YesDialog(p.question, mind::yes, mind::no)
}

/** The switch, or why there is none; beside it who else updates the program, and the buttons that change that. */
@Composable
private fun Upkeep(k: UpkeepPicture, mind: AgentUpdateDoes, old: Boolean) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
        k.switch?.let { OnOff(it, k.press, mind::keep, saidAbove = old) }
        Panel {
            k.cannot?.let { Text(it); ByHand(k.command) { mind.copyCommand(true) } }
            k.onBy?.let { Quiet(it) }
            k.waiting?.let { Text(it) }
            k.gaveUp?.let { Text(it, color = Atlas.colors.yoursNow) }
            Quiet(k.itself)
            if (k.own.any { it.offer.drawn }) Buttons { k.own.forEach { o -> OfferButton(o.label, o.offer, { mind.own(o.on) }) } }
            if (k.switch == null) PressNote(k.press)
        }
    }
}

/** The command to run on the computer itself, whole, to copy. */
@Composable
private fun ByHand(command: String?, copy: () -> Unit) {
    if (command == null) return
    Quiet(WordsAgentUpdate.runIt)
    CommandBox(command)
    Button(WordsAccounts.copyCommand, copy, icon = AtlasIcon.Copy)
}

// ---- Claude Code's health

@Composable
internal fun HealthPage(p: HealthPicture, mind: HealthDoes, host: ManageNav, place: Place.Health) {
    PageFrame(WordsManageFrame.health, subtitle = p.serverName, onBack = host::leave, state = host.list(place),
        keys = { IconKey(AtlasIcon.Restart, { mind.read() }, label = WordsTalkPages.readAgain, enabled = !p.reading && !p.old) }) {
        lastKnown(p.old, p.serverName)
        p.note?.let { item("note") { SaidNote(if (p.known) NoteKind.Info else NoteKind.Warning, it) } }
        p.summary?.let { item("summary") { Text(it, style = Atlas.type.title) } }
        items(p.problems.size, key = { i -> "problem-$i-" + p.problems[i].says.hashCode() }) { i ->
            val pr = p.problems[i]
            Panel(outline = Atlas.colors.yoursNow) {
                Text(pr.says)
                pr.file?.let { f -> Text(f, style = codeStyle(CodeKind.Path), color = Atlas.colors.second); Button(WordsManageFrame.copyPath, { mind.copyPath(pr) }, icon = AtlasIcon.Copy) }
            }
        }
        if (p.facts.isNotEmpty()) item("facts") { Panel { p.facts.forEach { Text(it) } } }
        p.age?.let { item("age") { Quiet(it) } }
    }
}
