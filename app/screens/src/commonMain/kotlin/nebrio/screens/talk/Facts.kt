package nebrio.screens.talk

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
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
import atlas.Note
import atlas.NoteKind
import atlas.Section
import atlas.Text
import nebrio.changes.WordsChanges
import nebrio.isolated.WordsIsolated
import nebrio.model.device.PaneContent
import nebrio.sealing.LookPicture
import nebrio.sealing.WordsSealing
import nebrio.screens.parts.PressNote
import nebrio.talk.Press
import nebrio.talk.SessionFacts
import nebrio.talk.ViewedPicture

object FactTags {
    const val changed = "details-what-changed"
    const val work = "details-work"
    const val look = "details-look"
    const val facts = "details-more-facts"
}

/** The panes that open beside the session (narrow, in its place), each only where the session's server gives it. */
@Composable
internal fun PageRows(p: ViewedPicture, does: SessionDoes, ui: PaneState) {
    fun open(pane: PaneContent) { ui.details = ui.details && ui.wasDocked; does.openPane(pane) }
    if (p.filesAndCommits.can || p.filesAndCommits.why != null)
        LinkRow(WordsChanges.title, { open(PaneContent.Changes) }, Modifier.testTag(FactTags.changed), subtitle = p.filesAndCommits.why, icon = AtlasIcon.Branch, enabled = p.filesAndCommits.can)
    // On a copy: what it did there, brought or pushed from its page.
    val iso = ui.isolated
    if (iso != null && (iso.work != null || iso.read.can || iso.read.why != null || iso.push.can || iso.discard.can)) LinkRow(workTitle, { open(PaneContent.IsolatedWork) }, Modifier.testTag(FactTags.work), subtitle = iso.brought ?: iso.pushed, icon = AtlasIcon.Copy)
}

/** The facts the server told of late: who started it, how long it worked, its branch, what else it may change, when it is ended. */
@Composable
internal fun MoreFacts(f: SessionFacts) {
    val c = Atlas.colors
    Column(Modifier.fillMaxWidth().testTag(FactTags.facts), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Column(Modifier.semantics(mergeDescendants = true) { contentDescription = f.spoken }, verticalArrangement = Arrangement.spacedBy(2.dp)) {
            for (l in listOfNotNull(f.account, f.startedBy, f.started, f.worked)) Text(l, color = c.second)
            f.branch?.let { b ->
                Text(listOfNotNull(b.branch, b.worktree).joinToString(" · "), style = Atlas.type.strong)
                Text(b.upstream, color = c.second)
                b.upstreamNote?.let { Text(it, color = c.quiet) }
                Text(b.uncommitted, color = c.second)
            }
            f.ends?.let { Text(it, color = c.yoursNow) }
        }
        if (f.writeFolders.isNotEmpty()) {
            f.foldersTitle?.let { Text(it, style = Atlas.type.strong) }
            for (w in f.writeFolders) Code(w, CodeKind.Path, color = c.second)
        }
    }
}

/**
 * What a sealed session left behind (NS-19, NS-20). Only a look at everything that found nothing may look like good news;
 * "not looked", "couldn't finish" and "can't be shown here" each say so and none of them is green.
 */
@Composable
internal fun LookSection(l: LookPicture, press: Press = Press.Idle, dealtWith: (String) -> Unit = {}) {
    val c = Atlas.colors
    Section(l.title, Modifier.testTag(FactTags.look), trailing = l.at) {
        when (l.state) {
            LookPicture.State.Clean -> Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                atlas.Icon(AtlasIcon.Check, tint = c.go, size = 16.dp)
                Text(l.says, Modifier.weight(1f), color = c.go)
            }
            LookPicture.State.NotLooked, LookPicture.State.Looking -> Text(l.says, color = c.second)
            else -> Note(NoteKind.Warning, l.says)
        }
        for (f in l.findings) {
            Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = f.spoken }, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(f.title, style = Atlas.type.strong, color = c.yoursNow)
                Code(f.path, CodeKind.Path, color = c.words)
                if (f.says.isNotBlank()) Text(f.says, color = c.second)
            }
            f.fileId?.takeIf { f.toDealWith }?.let { id -> Button(WordsSealing.dealtWith, { dealtWith(id) }, Modifier.fillMaxWidth(), kind = ButtonKind.Outline, busy = press == Press.OnItsWay) }
        }
        PressNote(press)
    }
}
