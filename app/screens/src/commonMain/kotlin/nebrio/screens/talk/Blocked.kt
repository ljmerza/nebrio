package nebrio.screens.talk

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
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
import atlas.CommandBox
import atlas.Metrics
import atlas.Note
import atlas.NoteKind
import atlas.Panel
import atlas.Text
import nebrio.isolated.WordsIsolated
import nebrio.manage.WordsCommon
import nebrio.model.asks.TerminalMenu.AllowBlocked.Choice
import nebrio.screens.parts.PressNote
import nebrio.talk.StuckPicture
import nebrio.talk.WordsTalkFrame

object BlockedTags { const val card = "blocked-card"; fun choice(c: Choice) = "blocked-" + c.name }

/**
 * Allowing what was blocked, after a turn (PROTOCOL §11.8): what it was, whole, and by what; then the ways this showing
 * takes, each saying what it does. What stays from now on needs the owner first (TS-31), who the core asks for; where
 * that can't be made sure of ([ownerAsks]), it isn't offered and the card says so.
 */
@Composable
internal fun StuckView(b: StuckPicture, does: SessionDoes, ui: PaneState, ownerAsks: Boolean) {
    val c = Atlas.colors
    Box(Modifier.padding(horizontal = Metrics.screenEdge)) {
        Panel(Modifier.testTag(BlockedTags.card), outline = c.yoursNow) {
            Text(b.title, Modifier.semantics { contentDescription = b.spoken }, style = Atlas.type.strong, color = c.yoursNow, heading = true)
            Text(b.by)
            CommandBox(b.what)
            if (b.cleaned) Note(NoteKind.Warning, WordsTalkFrame.cleaned)
            PressNote(b.press)
            // What is allowed under what it is about, what stays from now on after it; leaving it blocked at the foot, where the thumb rests.
            for (w in b.choices.sortedBy { if (it.choice == Choice.Leave) 2 else if (it.asksOwner) 1 else 0 }) {
                if (w.asksOwner && !ownerAsks) { Column { Text(w.label, style = Atlas.type.strong, color = c.second); Text(WordsIsolated.ownerCannot, color = c.quiet) }; continue }
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Button(w.label, { does.asks.allowBlocked(w.choice) }, Modifier.fillMaxWidth().testTag(BlockedTags.choice(w.choice)).semantics { contentDescription = WordsCommon.sentences(w.label, w.does) },
                        kind = if (w.asksOwner) ButtonKind.Danger else if (w.choice == Choice.Leave) ButtonKind.Outline else ButtonKind.Main, enabled = w.offer.can)
                    Text(w.does, color = c.second)
                }
            }
            b.choices.mapNotNull { it.offer.why }.distinct().forEach { Text(it, color = c.second) }
            if (ui.offers(nebrio.model.device.PaneContent.Terminal)) Button(WordsTalkFrame.openTerminal, { does.openPane(nebrio.model.device.PaneContent.Terminal) }, Modifier.fillMaxWidth(), kind = ButtonKind.Quiet, icon = AtlasIcon.Terminal)
        }
    }
}
