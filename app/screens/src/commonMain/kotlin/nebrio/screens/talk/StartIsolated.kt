package nebrio.screens.talk

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ChoiceGroup
import atlas.OneOfRow
import atlas.CodeKind
import atlas.ContentRow
import atlas.IconKey
import atlas.LinkRow
import atlas.Note
import atlas.NoteKind
import atlas.Section
import atlas.Sheet
import atlas.SwitchRow
import atlas.Text
import atlas.TextInput
import atlas.TickRow
import atlas.codeStyle
import nebrio.isolated.FormField
import nebrio.isolated.FormSwitch
import nebrio.isolated.IsolatedForm
import nebrio.isolated.IsolatedReach
import nebrio.isolated.ListOffer
import nebrio.isolated.WordsIsolated
import nebrio.manage.WordsAccounts
import nebrio.manage.WordsCommon
import nebrio.model.sealed.SealedImage
import nebrio.screens.parts.Said
import nebrio.screens.parts.SheetTitle
import nebrio.screens.parts.lastOf
import nebrio.talk.Offer
import nebrio.talk.WordsTalkFrame

object StartMoreTags {
    const val preset = "start-more-preset"
    const val minutes = "start-more-minutes"
    const val reach = "start-more-reach"
    const val more = "start-more-fold"
    const val unusual = "start-more-unusual"
    const val clean = "start-more-clean"
    const val withoutProject = "start-more-without-project"
    const val copy = "start-more-copy"
    const val place = "start-more-place"
    const val placeAdd = "start-more-place-add"
    const val browser = "start-more-browser"
    const val tools = "start-more-tools"
    const val finish = "start-more-finish"
    const val signIn = "start-more-sign-in"
    const val home = "start-more-home"
    const val shut = "start-more-shut"
    const val unread = "start-more-unread"
    const val disk = "start-more-disk"
    const val image = "start-more-image"
    const val noPreset = "start-more-preset-none"
    fun imageRow(i: SealedImage) = "start-more-image-${i.name}"
    fun tool(name: String) = "start-more-tool-$name"
    fun list(id: String) = "start-more-list-$id"
    fun presetRow(id: String) = "start-more-preset-$id"
    fun reachRow(r: IsolatedReach) = "start-more-reach-${r.name}"
}

/** What the isolated part of the form can do (the core's StartSheet, by the same names). */
interface IsolatedStartDoes {
    fun reach(r: IsolatedReach) {}
    fun preset(id: String) {}
    /** The plain form again. */
    fun noPreset() {}
    /** Which of the two images it runs in. */
    fun image(i: SealedImage) {}
    fun minutes(n: Int) {}
    fun finish(minutes: Int?) {}
    fun list(id: String, on: Boolean) {}
    /** Null: added; else what is wrong with the name. */
    fun place(name: String): String? = null
    fun removePlace(name: String) {}
    fun copy(on: Boolean) {}
    fun cleanStart(on: Boolean, withoutProject: Boolean) {}
    fun browser(on: Boolean) {}
    fun toolsShow() {}
    fun tool(name: String, on: Boolean) {}
    /** The agent's page of accounts, where it signs in for them. */
    fun accounts() {}
    /** Room on the disk for this one; null: as the server is set. */
    fun disk(size: nebrio.model.sealed.RoomSize?) {}
    /** The page where the internet is switched on for isolated sessions. */
    fun internetSwitch() {}
}

internal enum class StartPick { Preset, Minutes, Reach, Tools, Finish, Image, Disk }

/** The fields behind "More": what a refusal says of one of them opens it. */
private val Folded = setOf(FormField.OnCopy, FormField.CleanStart, FormField.ReadFolders, FormField.WriteFolders, FormField.Tools, FormField.Finish, FormField.Browser, FormField.Image, FormField.Disk)

/**
 * The isolated part of the form: the preset, how long, and what it may reach on top, with what goes
 * there and whose sign-in it can use always beside them (TS-58, TS-88); the rest under "More", with one line above it for
 * whatever there isn't as usual, so the fold hides nothing. [folders]: the form's own rows for folders. [wrongAt]: what a
 * refusal was about, marked and brought on the screen.
 */
@Composable
internal fun IsolatedStart(m: IsolatedForm, does: IsolatedStartDoes, wrongAt: FormField?, onPick: (StartPick) -> Unit, folders: @Composable () -> Unit) {
    val c = Atlas.colors
    var folded by remember { mutableStateOf(true) }
    LaunchedEffect(wrongAt) { if (wrongAt in Folded) folded = false }
    fun wrong(vararg f: FormField) = if (wrongAt in f) c.stop else null
    m.fixed?.let { Note(NoteKind.Warning, it) }
    if (m.presets.isNotEmpty()) LinkRow(WordsIsolated.presetLine, { onPick(StartPick.Preset) }, Modifier.testTag(StartMoreTags.preset), value = m.presets.firstOrNull { it.chosen }?.name ?: WordsIsolated.presetNone)
    if (m.minutes.isNotEmpty()) LinkRow(WordsIsolated.howLong, { onPick(StartPick.Minutes) }, Modifier.testTag(StartMoreTags.minutes).seen(wrongAt == FormField.Minutes), value = m.minutes.firstOrNull { it.chosen }?.label, titleColor = wrong(FormField.Minutes))
    LinkRow(WordsIsolated.mayReach, { onPick(StartPick.Reach) }, Modifier.testTag(StartMoreTags.reach).seen(wrongAt == FormField.Reach || wrongAt == FormField.Places), value = m.reach.firstOrNull { it.chosen }?.label, titleColor = wrong(FormField.Reach, FormField.Places))
    if (m.reach.any { it.reach == IsolatedReach.Places && it.chosen }) Places(m, does)
    m.internetShut?.let { s -> Note(NoteKind.Info, s.says, Modifier.testTag(StartMoreTags.shut), action = s.switchOn, onAction = does::internetSwitch) }
    Text(m.sends, color = c.second)
    m.makerUnread?.let { Text(it, Modifier.testTag(StartMoreTags.unread), color = c.yoursNow) }
    m.signIn?.let { Text(it, Modifier.testTag(StartMoreTags.signIn), color = c.yoursNow) }
    m.signInFirst?.let { Note(NoteKind.Warning, it, action = nebrio.manage.WordsAgentAccounts.title, onAction = does::accounts) }
    m.unusual?.let { Text(it, Modifier.testTag(StartMoreTags.unusual), color = c.yoursNow) }
    Section(m.more, Modifier.testTag(StartMoreTags.more), folded = folded, onFold = { folded = it }) {
        Switch(m.cleanStart, StartMoreTags.clean, wrongAt == FormField.CleanStart) { does.cleanStart(it, false) }
        Switch(m.withoutProject, StartMoreTags.withoutProject, false) { does.cleanStart(true, it) }
        folders()
        Switch(m.onCopy, StartMoreTags.copy, wrongAt == FormField.OnCopy) { does.copy(it) }
        Switch(m.browser, StartMoreTags.browser, wrongAt == FormField.Browser) { does.browser(it) }
        if (m.toolsOffer.can || m.toolsOffer.why != null) LinkRow(WordsIsolated.toolsTitle, { does.toolsShow(); onPick(StartPick.Tools) }, Modifier.testTag(StartMoreTags.tools).seen(wrongAt == FormField.Tools), subtitle = m.toolsOffer.why,
            value = m.tools?.let { "${it.size}" }, enabled = m.toolsOffer.can, titleColor = wrong(FormField.Tools))
        if (m.finish.isNotEmpty()) LinkRow(WordsIsolated.finishTitle, { onPick(StartPick.Finish) }, Modifier.testTag(StartMoreTags.finish).seen(wrongAt == FormField.Finish), value = m.finish.firstOrNull { it.chosen }?.label, titleColor = wrong(FormField.Finish))
        Switch(m.home, StartMoreTags.home, false) { does.reach(if (it) IsolatedReach.HomeNetwork else IsolatedReach.Internet) }
        if (m.images.isNotEmpty()) LinkRow(WordsIsolated.imageTitle, { onPick(StartPick.Image) }, Modifier.testTag(StartMoreTags.image).seen(wrongAt == FormField.Image), value = m.images.firstOrNull { it.chosen }?.label, titleColor = wrong(FormField.Image))
        if (m.disk.isNotEmpty()) LinkRow(WordsIsolated.roomDisk, { onPick(StartPick.Disk) }, Modifier.testTag(StartMoreTags.disk).seen(wrongAt == FormField.Disk), value = m.disk.firstOrNull { it.chosen }?.label, titleColor = wrong(FormField.Disk))
    }
}

@Composable
private fun Switch(s: FormSwitch, tag: String, wrong: Boolean, on: (Boolean) -> Unit) {
    if (s.offer.can || s.offer.why != null || s.on) SwitchRow(s.label, s.on, on, Modifier.testTag(tag).seen(wrong), subtitle = listOfNotNull(s.says, s.offer.why).joinToString(" "), enabled = s.offer.can)
}

/** Brought on the screen as soon as [now] is so. */
@Composable
private fun Modifier.seen(now: Boolean): Modifier {
    val r = remember { BringIntoViewRequester() }
    LaunchedEffect(now) { if (now) { repeat(2) { withFrameNanos { } }; runCatching { r.bringIntoView() } } }
    return bringIntoViewRequester(r)
}

/** The chosen places on the form itself, never folded: the lists with every warning, and single names to add and take away. */
@Composable
private fun Places(m: IsolatedForm, does: IsolatedStartDoes) {
    val c = Atlas.colors
    for (l in m.lists) ListTick(l, l.chosen || m.listsFull == null) { does.list(l.listId, it) }
    m.listsFull?.let { Text(it, color = c.second) }
    m.names.zip(m.shownNames).forEach { (n, shown) -> RemovableRow(shown) { does.removePlace(n) } }
    PlaceAdd { does.place(it) }
    m.namesWrong?.let { Text(it, color = c.yoursNow) }
    m.neighbours?.let { Text(it, color = c.second) }
}

/** A list with its places and what the server warns of, to be ticked. */
@Composable
internal fun ListTick(l: ListOffer, enabled: Boolean = true, onTick: (Boolean) -> Unit) {
    TickRow(l.name, l.chosen, onTick, Modifier.testTag(StartMoreTags.list(l.listId)), subtitle = l.places, enabled = enabled)
    for (w in l.warns) Text(w, color = Atlas.colors.yoursNow)
}

/** One name to add to the places; [add] says what is wrong with it, and then the words stay. */
@Composable
internal fun PlaceAdd(add: (String) -> String?) = EntryAdd(WordsIsolated.placeName, WordsIsolated.placeAdd, Modifier.testTag(StartMoreTags.place), Modifier.testTag(StartMoreTags.placeAdd), add)

/** Something that was added, with taking it away: a folder or an address, else ([path] false) a file by its name. */
@Composable
internal fun RemovableRow(shown: String, path: Boolean = true, onRemove: () -> Unit) = ContentRow {
    Text(shown, Modifier.weight(1f), style = if (path) codeStyle(CodeKind.Path) else Atlas.type.strong)
    IconKey(AtlasIcon.Close, onRemove, label = WordsTalkFrame.pickSpoken(WordsAccounts.remove, shown))
}

/** A field with the button that adds what stands in it; [add] says what is wrong with it, and then the words stay. */
@Composable
internal fun EntryAdd(label: String, button: String, field: Modifier = Modifier, key: Modifier = Modifier, add: (String) -> String?) {
    var typed by remember { mutableStateOf("") }
    var wrong by remember { mutableStateOf<String?>(null) }
    TextInput(typed, { typed = it; wrong = null }, field, label = label, error = wrong, code = true)
    Button(button, { wrong = add(typed); if (wrong == null) typed = "" }, key.fillMaxWidth(), icon = AtlasIcon.Plus, enabled = typed.isNotBlank())
}

/** The choices behind the lines, each a sheet over the form. */
@Composable
internal fun IsolatedPicks(m: IsolatedForm?, does: IsolatedStartDoes, open: StartPick?, onDone: () -> Unit) {
    val form = lastOf(m)
    @Composable fun pick(which: StartPick, title: String, choices: @Composable (IsolatedForm) -> Unit) = Sheet(open == which && m != null, onDone, title = title) {
        SheetTitle(title)
        form?.let { choices(it) }
    }
    /** One of a sheet's choices, with what is said of it and why it can't be chosen; chosen, the sheet goes. */
    @Composable fun way(label: String, chosen: Boolean, choose: () -> Unit, modifier: Modifier = Modifier, says: String? = null, offer: Offer = Offer.Yes) =
        OneOfRow(label, chosen, { choose(); onDone() }, modifier, subtitle = says?.ifBlank { null }?.let { s -> offer.why?.let { WordsCommon.sentences(s, it) } ?: s } ?: offer.why, enabled = offer.can)

    pick(StartPick.Preset, WordsIsolated.presetLine) { f ->
        ChoiceGroup {
            way(WordsIsolated.presetNone, f.presets.none { it.chosen }, does::noPreset, Modifier.testTag(StartMoreTags.noPreset))
            for (x in f.presets) way(x.name, x.chosen, { does.preset(x.presetId) }, Modifier.testTag(StartMoreTags.presetRow(x.presetId)), x.says, x.offer)
        }
    }
    pick(StartPick.Minutes, WordsIsolated.howLong) { f -> ChoiceGroup { for (x in f.minutes) way(x.label, x.chosen, { does.minutes(x.minutes) }) } }
    pick(StartPick.Finish, WordsIsolated.finishTitle) { f -> ChoiceGroup { for (x in f.finish) way(x.label, x.chosen, { does.finish(x.minutes) }) } }
    pick(StartPick.Reach, WordsIsolated.mayReach) { f ->
        ChoiceGroup { for (x in f.reach) way(x.label, x.chosen, { does.reach(x.reach) }, Modifier.testTag(StartMoreTags.reachRow(x.reach)), x.says, x.offer) }
        Text(f.sends, color = Atlas.colors.second)
    }
    pick(StartPick.Disk, WordsIsolated.roomDisk) { f ->
        Text(WordsIsolated.roomDiskSays, color = Atlas.colors.second)
        ChoiceGroup { for (x in f.disk) way(x.label, x.chosen, { does.disk(x.size) }, offer = x.offer) }
    }
    pick(StartPick.Image, WordsIsolated.imageTitle) { f ->
        ChoiceGroup { for (x in f.images) way(x.label, x.chosen, { does.image(x.image) }, Modifier.testTag(StartMoreTags.imageRow(x.image)), x.says, x.offer) }
    }
    // Several of these can be ticked, so the sheet stays.
    pick(StartPick.Tools, WordsIsolated.toolsTitle) { f ->
        f.toolsSays?.let { Said { Text(it, color = Atlas.colors.second) } }
        for (x in f.toolChoices) TickRow(x.label, x.chosen, { does.tool(x.name, it) }, Modifier.testTag(StartMoreTags.tool(x.name)))
    }
}
