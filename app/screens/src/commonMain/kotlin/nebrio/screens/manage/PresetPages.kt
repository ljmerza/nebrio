package nebrio.screens.manage

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.CodeKind
import atlas.Metrics
import atlas.Note
import atlas.NoteKind
import atlas.Panel
import atlas.Section
import atlas.SwitchRow
import atlas.Text
import atlas.TextInput
import atlas.codeStyle
import nebrio.home.WordsHome
import nebrio.isolated.FormField
import nebrio.isolated.IsolatedReach
import nebrio.isolated.IsolatedSettingsPicture
import nebrio.isolated.ListedPlace
import nebrio.isolated.WordsIsolated
import nebrio.isolated.WordsIsolatedSettings
import nebrio.manage.Press
import nebrio.manage.WordsManageFrame
import nebrio.screens.parts.Buttons
import nebrio.screens.parts.PressNote
import nebrio.screens.parts.Quiet
import nebrio.screens.parts.drawn
import nebrio.screens.talk.EntryAdd
import nebrio.screens.talk.RemovableRow
import nebrio.screens.talk.IsolatedPicks
import nebrio.screens.talk.IsolatedStart
import nebrio.screens.talk.IsolatedStartDoes
import nebrio.screens.talk.StartPick
import nebrio.talk.Offer
import nebrio.talk.WordsTalkFrame

private val W = WordsIsolatedSettings

object PresetTags { const val name = "preset-name"; const val save = "preset-save"; const val newPreset = "preset-new"; const val newList = "list-new"; const val folder = "preset-folder" }

/** The presets and the lists of places of one server, who may use each, what is warned of; how long an agent may let one run. */
@Composable
internal fun PresetsPage(p: IsolatedSettingsPicture, does: IsolatedSetDoes, host: ManageNav, place: Place.Presets) {
    PageFrame(W.presets, subtitle = p.serverName, onBack = host::leave, state = host.list(place)) {
        p.state?.let { item("state") { Note(NoteKind.Warning, it) } }
        val presets = p.presets
        if (presets == null) { if (p.state == null) item("not-said") { Quiet(nebrio.sealing.WordsSealing.notToldYet) }; return@PageFrame }
        if (presets.isEmpty()) item("no-presets") { Quiet(WordsIsolated.noPresets) }
        items(presets, key = { "p:" + it.presetId }) { r ->
            Panel(outline = if (r.broken != null) Atlas.colors.yoursNow else null) {
                Text(r.name, style = Atlas.type.title)
                r.broken?.let { Text(it, color = Atlas.colors.yoursNow) }
                Text(r.says)
                // A folder stands on a line of its own: a path is broken badly between other words.
                r.forFolder?.let { Quiet(WordsIsolated.onlyIn(it)) }
                Text(r.agents, color = if (r.agentsMay) Atlas.colors.yoursNow else Atlas.colors.second)
                Quiet(r.setBy)
                Changing(r.edit, { host.go(Place.PresetForm(place.server, r.presetId)) }, r.remove, W.remove, { does.removePreset(r.presetId) }, r.press, saidAbove = p.state != null)
            }
        }
        item("new-preset") { OfferButton(WordsIsolated.newPreset, p.add, { host.go(Place.PresetForm(place.server, null)) }, Modifier.fillMaxWidth().testTag(PresetTags.newPreset), icon = AtlasIcon.Plus) }
        item("h-lists") { Section(W.lists) { } }
        items(p.lists.orEmpty(), key = { "l:" + it.listId }) { l ->
            var open by remember(l.listId) { mutableStateOf(false) }
            Panel {
                Text(l.name, style = Atlas.type.title)
                l.forFolder?.let { Quiet(WordsIsolated.onlyIn(it)) }
                l.places.flatMap { it.warns }.distinct().forEach { Text(it, color = Atlas.colors.yoursNow) }
                Text(l.agents, color = if (l.agentsMay) Atlas.colors.yoursNow else Atlas.colors.second)
                Quiet(l.setBy)
                CardFold(WordsIsolated.placesOf(l.places.size), open, { open = it }) { l.places.forEach { PlaceView(it, warned = false) } }
                Changing(l.edit, { host.go(Place.ListForm(place.server, l.listId)) }, l.remove, l.removeLabel, { does.removeList(l.listId) }, l.press, saidAbove = p.state != null)
            }
        }
        item("new-list") { OfferButton(WordsIsolated.newList, p.add, { host.go(Place.ListForm(place.server, null)) }, Modifier.fillMaxWidth().testTag(PresetTags.newList), icon = AtlasIcon.Plus) }
        p.agentsMost?.let { m -> item("minutes") { SettingView(m, does::agentsMost, p.state != null) } }
    }
    YesDialog(p.question.takeIf { host.onTop(place) }, does::yes, does::no)
}

/** Changing one and taking it away, each only where it is offered, with why it can't be where it is dead. */
@Composable
private fun Changing(edit: Offer, onEdit: () -> Unit, remove: Offer, removeLabel: String, onRemove: () -> Unit, press: Press, saidAbove: Boolean) {
    if (edit.drawn || remove.drawn) Buttons {
        OfferButton(WordsTalkFrame.change, edit, onEdit, icon = AtlasIcon.Edit)
        if (removeLabel == W.putBack) OfferButton(removeLabel, remove, onRemove, icon = AtlasIcon.Restart)
        else OfferButton(removeLabel, remove, onRemove, kind = ButtonKind.Danger, icon = AtlasIcon.Trash)
    }
    if (!saidAbove) Whys(edit, remove)
    PressNote(press)
}

/** One place: its name as it is written, how it is reached, and what is warned of. */
@Composable
private fun PlaceView(r: ListedPlace, warned: Boolean) {
    Column(Modifier.fillMaxWidth()) {
        Text(r.name, style = codeStyle(CodeKind.Id))
        if (r.how.isNotEmpty()) Quiet(r.how)
        if (warned) r.warns.forEach { Text(it, color = Atlas.colors.yoursNow) }
    }
}

/** Opens what is written on this page once, and goes back when it was saved: the core closes it then. */
@Composable
private fun OpenedOnce(place: Any, open: Boolean, begin: () -> Unit, leave: () -> Unit) {
    var began by remember(place) { mutableStateOf(false) }
    var seen by remember(place) { mutableStateOf(false) }
    val out = rememberUpdatedState(leave)
    LaunchedEffect(place) { if (!began) { began = true; if (!open) begin() } }
    LaunchedEffect(open) { if (open) seen = true else if (seen) out.value() }
}

private fun LazyListScope.head(p: IsolatedSettingsPicture, takeNew: String?, press: Press, does: IsolatedSetDoes) {
    p.state?.let { item("state") { Note(NoteKind.Warning, it) } }
    pressed(press)
    takeNew?.let { item("take-new") { Button(it, does::takeNew, Modifier.fillMaxWidth()) } }
}

@Composable
private fun ForFolder(folder: String?, wrong: FormField?, does: IsolatedSetDoes) =
    Typed(folder.orEmpty(), { does.forFolder(it.trim().ifEmpty { null }) }, WordsIsolated.oneProject, Modifier.testTag(PresetTags.folder), code = true, help = WordsIsolated.oneProjectHelp, wrong = wrong == FormField.Folder)

@Composable
private fun SaveKey(save: Offer, press: Press, does: IsolatedSetDoes) {
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
        OfferButton(WordsHome.save, save, does::save, Modifier.fillMaxWidth().testTag(PresetTags.save), kind = ButtonKind.Main, busy = press.busy)
        Whys(save)
    }
}

/** Making or changing a preset: the same form an isolated session is started with, under a name. */
@Composable
internal fun PresetFormPage(p: IsolatedSettingsPicture, does: IsolatedSetDoes, host: ManageNav, place: Place.PresetForm) {
    val e = p.editing
    val form = remember(does) { PresetStart(does) }
    var pick by remember(place) { mutableStateOf<StartPick?>(null) }
    OpenedOnce(place, e != null, { place.id?.let(does::editPreset) ?: does.newPreset() }, host::leave)
    PageFrame(if (place.id == null) WordsIsolated.newPreset else WordsIsolated.changePreset, subtitle = p.serverName, onBack = host::leave, state = host.list(place)) {
        if (e == null) { p.state?.let { item("state") { Note(NoteKind.Warning, it) } }; return@PageFrame }
        head(p, e.takeNew, e.press, does)
        item("name") { Typed(e.name, does::name, WordsManageFrame.name, Modifier.testTag(PresetTags.name), wrong = e.wrongAt == FormField.Name) }
        item("form") {
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
                IsolatedStart(e.form, form, e.wrongAt, { pick = it }) {
                    Text(nebrio.talk.WordsTalkFrame.readFolders, style = Atlas.type.strong)
                    e.readFolders.forEach { f -> RemovableRow(f) { does.readFolder(f, false) } }
                    EntryAdd(WordsIsolated.readFolder, WordsIsolated.addFolder) { f -> if (f.trim().startsWith("/")) { does.readFolder(f.trim(), true); null } else WordsIsolated.folderWhole }
                }
            }
        }
        item("agents") { SwitchRow(W.agentsMay, e.agentsMay, does::agentsMay) }
        item("folder") { ForFolder(e.forFolder, e.wrongAt, does) }
        item("save") { SaveKey(e.save, e.press, does) }
    }
    IsolatedPicks(e?.form, form, pick) { pick = null }
    YesDialog(p.question.takeIf { host.onTop(place) }, does::yes, does::no)
}

/** The form of an isolated start, writing into the preset. */
private class PresetStart(private val does: IsolatedSetDoes) : IsolatedStartDoes {
    override fun reach(r: IsolatedReach) = does.reach(r)
    override fun minutes(n: Int) = does.minutes(n)
    override fun finish(minutes: Int?) = does.finish(minutes)
    override fun list(id: String, on: Boolean) = does.list(id, on)
    override fun place(name: String) = does.addPlace(name)
    override fun removePlace(name: String) = does.removePlace(name)
    override fun copy(on: Boolean) = does.onCopy(on)
    override fun cleanStart(on: Boolean, withoutProject: Boolean) = does.cleanStart(on, withoutProject)
    override fun browser(on: Boolean) = does.browser(on)
    override fun image(i: nebrio.model.sealed.SealedImage) = does.image(i)
}

/** Making or changing a list of places: its name and the names on it, each with what the server says beside it. */
@Composable
internal fun ListFormPage(p: IsolatedSettingsPicture, does: IsolatedSetDoes, host: ManageNav, place: Place.ListForm) {
    val e = p.editingList
    OpenedOnce(place, e != null, { place.id?.let(does::editList) ?: does.newList() }, host::leave)
    PageFrame(if (place.id == null) WordsIsolated.newList else WordsIsolated.changeList, subtitle = p.serverName, onBack = host::leave, state = host.list(place)) {
        if (e == null) { p.state?.let { item("state") { Note(NoteKind.Warning, it) } }; return@PageFrame }
        head(p, e.takeNew, e.press, does)
        item("name") { Typed(e.name, does::name, WordsManageFrame.name, Modifier.testTag(PresetTags.name), wrong = e.wrongAt == FormField.Name) }
        item("says") { Quiet(WordsIsolated.listsSay) }
        items(e.places, key = { "pl:" + it.name }) { l ->
            Column(Modifier.fillMaxWidth()) {
                RemovableRow(l.name) { does.removePlace(l.name) }
                if (l.how.isNotEmpty()) Quiet(l.how)
                l.warns.forEach { Text(it, color = Atlas.colors.yoursNow) }
            }
        }
        item("add") {
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
                nebrio.screens.talk.PlaceAdd { does.addPlace(it) }
                Quiet(WordsIsolated.placesHelp)
            }
        }
        item("agents") { SwitchRow(W.agentsMay, e.agentsMay, does::agentsMay) }
        item("folder") { ForFolder(e.forFolder, e.wrongAt, does) }
        item("save") { SaveKey(e.save, e.press, does) }
    }
    YesDialog(p.question.takeIf { host.onTop(place) }, does::yes, does::no)
}

/** Changes told and not yet back: as many as are typed in some 20 seconds; what is on its way longer than that isn't coming. */
private const val ToldMost = 200

/** A field whose text is held here while it is typed (the picture comes a moment later), taken anew when it changes from elsewhere. */
@Composable
private fun Typed(value: String, set: (String) -> Unit, label: String, modifier: Modifier = Modifier, code: Boolean = false, help: String? = null, wrong: Boolean = false) {
    var text by remember { mutableStateOf(value) }
    // What was told and hasn't come back yet: only a value that isn't on its way back is somebody else's.
    val told = remember { ArrayDeque<String>() }
    LaunchedEffect(value) { val i = told.indexOf(value); if (i >= 0) repeat(i + 1) { told.removeFirst() } else if (value != text.trim()) { told.clear(); text = value } }
    TextInput(text, { text = it; told.addLast(it); if (told.size > ToldMost) told.removeFirst(); set(it) }, modifier, label = label, code = code, help = help, error = if (wrong) WordsManageFrame.lookHere else null)
}
