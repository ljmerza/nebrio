package nebrio.screens.talk

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.FillFlow
import atlas.IconKey
import atlas.LinkRow
import atlas.Note
import atlas.NoteKind
import atlas.Sheet
import atlas.SwitchRow
import atlas.Text
import atlas.TextInput
import atlas.TickRow
import atlas.scrollbar
import nebrio.screens.parts.PressNote
import nebrio.screens.parts.SheetTitle
import nebrio.screens.parts.Sizes
import nebrio.talk.WalkPicture
import nebrio.talk.WordsTalkFrame

/** Walking through the computer's folders (the core's FolderWalk): the same for a new session's folder and for files to attach. */
interface WalkDoes {
    fun open(path: String? = null) {}
    fun into(name: String) {}
    fun up() {}
    fun goTo(path: String) {}
    fun type(path: String) {}
    fun go() {}
    fun showHidden(on: Boolean) {}
    fun pick(name: String) {}
    fun choose() {}
    fun close() {}
}

object WalkTags {
    const val sheet = "walk"
    const val path = "walk-path"
    const val choose = "walk-choose"
    fun row(name: String) = "walk-row-$name"
}

/**
 * The walk, while the core has it open: where it is (each step back a press), up, a path typed and gone to, hidden ones
 * shown or not, the folders to go into and (for files) the files to pick, several at once, and the one press that uses
 * what is chosen. What can't be opened or picked says why.
 */
@Composable
internal fun WalkSheet(p: WalkPicture?, does: WalkDoes) {
    val c = Atlas.colors
    Sheet(p != null, does::close, Modifier.testTag(WalkTags.sheet), title = p?.title, wide = true) {
        if (p == null) return@Sheet
        SheetTitle(p.title)
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            IconKey(AtlasIcon.ArrowUp, does::up, label = WordsTalkFrame.walkUp, enabled = p.crumbs.size > 1)
            FillFlow(Modifier.weight(1f), gap = 4.dp) {
                p.crumbs.forEach { cr -> Button(cr.name.ifEmpty { cr.path }, { does.goTo(cr.path) }, kind = ButtonKind.Quiet) }
            }
        }
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            TextInput(p.typed, does::type, Modifier.weight(1f).testTag(WalkTags.path), label = WordsTalkFrame.walkTypePath, code = true)
            Button(WordsTalkFrame.walkGo, does::go, enabled = p.typed.isNotBlank())
        }
        SwitchRow(WordsTalkFrame.walkShowHidden, p.hidden, does::showHidden)
        PressNote(p.press)
        p.note?.let { Note(NoteKind.Info, it) }
        if (p.rows.isNotEmpty()) {
            val list = rememberLazyListState()
            LazyColumn(Modifier.fillMaxWidth().heightIn(max = Sizes.WalkTall).scrollbar(list), state = list) {
                items(p.rows, key = { it.path }) { r ->
                    val m = Modifier.testTag(WalkTags.row(r.name)).semantics { contentDescription = r.spoken }
                    val sub = listOfNotNull(r.detail, r.offer.why).joinToString(" · ").ifEmpty { null }
                    if (r.folder) LinkRow(r.name, { does.into(r.name) }, m, subtitle = sub, icon = AtlasIcon.Folder, enabled = r.offer.can)
                    else TickRow(r.name, r.picked, { does.pick(r.name) }, m, subtitle = sub, enabled = r.offer.can || r.picked)
                }
            }
        }
        p.countNote?.let { Text(it, color = c.quiet) }
        p.choose.why?.let { Text(it, color = c.second) }
        Button(p.chooseLabel, does::choose, Modifier.fillMaxWidth().testTag(WalkTags.choose), kind = ButtonKind.Main, enabled = p.choose.can)
    }
}
