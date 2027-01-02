package nebrio.screens.talk

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.EmptyState
import atlas.Metrics
import atlas.Note
import atlas.NoteKind
import atlas.TopBar
import nebrio.screens.parts.TerminalAround
import nebrio.screens.parts.TerminalBarKeys
import nebrio.screens.parts.TerminalOpen
import nebrio.talk.ViewedPicture
import nebrio.talk.TerminalPicture
import nebrio.talk.WordsTalkFrame

/**
 * A session's own terminal, beside it or in its place: its state, and while it is open its cells and what
 * stands around them ([TerminalOpen]). Closing it stops nothing. Watching never takes the size over. [onClose] null:
 * closed over it, by [PaneTabs].
 */
@Composable
internal fun TerminalPane(p: ViewedPicture, a: TerminalAround, does: SessionDoes, modifier: Modifier, onClose: (() -> Unit)?) {
    val tp = p.terminal
    val term = does.terminal
    Column(modifier.fillMaxWidth().testTag("terminal")) {
        if (onClose != null) TopBar(title = WordsTalkFrame.iconTerminal, onBack = onClose, keys = { if (tp is TerminalPicture.Open) TerminalBarKeys(a, term) })
        when (tp) {
            TerminalPicture.Closed, TerminalPicture.Opening -> Box(Modifier.weight(1f).padding(horizontal = Metrics.screenEdge)) {
                EmptyState(WordsTalkFrame.openingTerminal, icon = AtlasIcon.Terminal)
            }
            is TerminalPicture.Failed -> Column(Modifier.weight(1f).padding(Metrics.screenEdge)) {
                Note(NoteKind.Error, tp.says, action = WordsTalkFrame.tryAgain, onAction = { term.open() })
            }
            is TerminalPicture.Ended -> Column(Modifier.weight(1f).padding(Metrics.screenEdge), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Note(NoteKind.Info, tp.says)
                if (tp.canPickUp && p.changes.pickUp.can) Button(WordsTalkFrame.pickUp, { does.changes.pickUp() }, kind = ButtonKind.Main)
            }
            is TerminalPicture.Open -> TerminalOpen(tp, a, term, Modifier.weight(1f).padding(top = if (onClose == null) 6.dp else 0.dp), barKeys = if (onClose == null) ({ TerminalBarKeys(a, term) }) else null)
        }
    }
}
