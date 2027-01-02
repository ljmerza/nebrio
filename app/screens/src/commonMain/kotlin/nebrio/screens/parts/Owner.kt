package nebrio.screens.parts

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.platform.testTag
import atlas.Atlas
import atlas.Button
import atlas.ButtonKind
import atlas.Dialog
import atlas.Text
import nebrio.window.OwnerQuestion

object OwnerTags { const val yes = "owner-yes"; const val no = "owner-no" }

/**
 * Makes sure in words that it is the owner (TS-19, TS-31), over whatever is shown: on a computer, which has no finger to
 * ask for. The cursor is on the no, and Enter never presses the yes: it takes a click, or the space bar on it.
 */
@Composable
fun OwnerAsked(q: OwnerQuestion?, onYes: () -> Unit, onNo: () -> Unit) {
    val no = remember { FocusRequester() }
    BackHold(q != null, onNo)
    Dialog(q != null, onNo, title = q?.title, outline = Atlas.colors.yoursNow, initialFocus = no) {
        if (q == null) return@Dialog
        Text(q.title, style = Atlas.type.title, heading = true)
        Text(q.says)
        Answers(
            no = { Button(q.no, onNo, Modifier.fillMaxWidth().focusRequester(no).testTag(OwnerTags.no)) },
            yes = { Button(q.yes, onYes, Modifier.fillMaxWidth().testTag(OwnerTags.yes).onPreviewKeyEvent { it.key == Key.Enter || it.key == Key.NumPadEnter }, kind = ButtonKind.Danger) },
        )
    }
}
