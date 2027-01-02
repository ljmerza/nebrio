package nebrio.screens.manage

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.IconKey
import atlas.Metrics
import atlas.Note
import atlas.NoteKind
import atlas.Panel
import atlas.Section
import atlas.StateLine
import atlas.Text
import atlas.WorkState
import nebrio.isolated.CopyGroup
import nebrio.isolated.IsolatedSettingsPicture
import nebrio.isolated.WordsIsolated
import nebrio.later.WordsLater
import nebrio.screens.parts.Buttons
import nebrio.screens.parts.PressNote
import nebrio.screens.parts.Quiet
import nebrio.screens.parts.SaidNote
import nebrio.talk.WordsTalkPages

// ---- old copies and packages

object KeptTags { const val together = "kept-together"; fun group(k: CopyGroup.Kind) = "kept-group-${k.name}"; fun copy(id: String) = "kept-$id" }

/** The copies kept, their room and whether the work of each is back; those not needed any more thrown away by one yes, the others one by one; the packages kept once. */
@Composable
internal fun KeptPage(p: IsolatedSettingsPicture, does: IsolatedSetDoes, host: ManageNav, place: Place.Kept) {
    LaunchedEffect(place) { does.readRoom() }
    val r = p.room
    PageFrame(WordsIsolated.keptTitle, subtitle = p.serverName, onBack = host::leave, state = host.list(place),
        keys = { IconKey(AtlasIcon.Restart, does::readRoom, label = WordsTalkPages.readAgain) }) {
        p.state?.let { item("state") { Note(NoteKind.Warning, it) } }
        p.roomSays?.let { item("room-says") { SaidNote(NoteKind.Info, it) } }
        if (r == null) { if (p.state == null && p.roomSays == null) item("reading") { StateLine(WorkState.Run, WordsIsolated.copiesReading) } }
        else {
            item("total") {
                Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
                    Text(r.total, style = Atlas.type.strong)
                    Quiet(r.readAt)
                    r.more?.let { Quiet(it) }
                    OfferButton(r.throwLabel ?: WordsIsolated.discardYes, r.throwAll, does::throwTogether, Modifier.fillMaxWidth().testTag(KeptTags.together), kind = ButtonKind.Danger, icon = AtlasIcon.Trash, busy = r.throwPress.busy)
                    PressNote(r.throwPress)
                }
            }
            // By where the work is, not by age: what is done with, what has the only copy of something, what is in use.
            for (g in r.groups) {
                item("group-" + g.kind.name) { Section(g.title, Modifier.testTag(KeptTags.group(g.kind)), trailing = g.copies.size.toString()) { } }
                items(g.copies, key = { it.sessionId.value }) { k ->
                    Panel(Modifier.testTag(KeptTags.copy(k.sessionId.value))) {
                        Theirs(k.name)
                        Quiet(k.project)
                        Text(listOfNotNull(k.size, k.ended).joinToString(" · "))
                        Text(k.work, color = if (g.kind == CopyGroup.Kind.Only) Atlas.colors.yoursNow else Atlas.colors.second)
                        Buttons {
                            Button(WordsLater.open, { does.openSession(k.sessionId) }, icon = AtlasIcon.External)
                            OfferButton(WordsIsolated.discardYes, k.discard, { does.throwOne(k.sessionId) }, kind = ButtonKind.Danger, icon = AtlasIcon.Trash, busy = k.press.busy)
                        }
                        PressNote(k.press)
                    }
                }
            }
        }
        p.oldCopies?.let { l -> item("by-itself") { SettingView(l, does::oldCopies, p.state != null) } }
        if (r != null) item("packages") {
            Panel {
                Text(r.packages, style = Atlas.type.strong)
                OfferButton(WordsIsolated.emptyPackages, r.emptyPackages, does::emptyPackages, icon = AtlasIcon.Trash, busy = r.packagesPress.busy)
                PressNote(r.packagesPress)
            }
        }
    }
    YesDialog(p.question.takeIf { host.onTop(place) }, does::yes, does::no)
}
