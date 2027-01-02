package nebrio.screens.home

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.CommandBox
import atlas.Dialog
import atlas.Note
import atlas.NoteKind
import atlas.Text
import atlas.TextInput
import nebrio.home.MenuItem
import nebrio.screens.parts.BackHold

private fun iconOf(d: MenuItem.Does) = when (d) {
    MenuItem.Does.Rename -> AtlasIcon.Edit
    MenuItem.Does.Files -> AtlasIcon.Folder
    MenuItem.Does.Changes -> AtlasIcon.Branch
    MenuItem.Does.End -> AtlasIcon.Stop
    MenuItem.Does.StopTurn -> AtlasIcon.Stop
    MenuItem.Does.Restart -> AtlasIcon.Restart
    MenuItem.Does.TakeOff -> AtlasIcon.Trash
    MenuItem.Does.ToolServers -> AtlasIcon.Rack
    MenuItem.Does.HowFreely -> AtlasIcon.ModeHand
    MenuItem.Does.MarkRead -> AtlasIcon.Check
    MenuItem.Does.Model -> AtlasIcon.Sizes
    MenuItem.Does.Effort -> AtlasIcon.Gauge
    MenuItem.Does.Rules -> AtlasIcon.ListBullets
}

/**
 * The card's choices as the core holds them (`Home.menu`, `renaming`, `confirming`): the sheet of choices (rename first,
 * each that can't apply saying why), the rename box, and the server's demand for a yes, shown whole.
 */
@Composable
fun CardChoices(h: HomeIn) {
    val c = Atlas.colors
    val t = Atlas.type
    val home = h.does.home
    val p by h.pics.home.collectAsState()
    val menu = p.menu
    val changes = LocalHomeWays.current.changes
    val renaming = p.renaming
    val confirming = p.confirming
    BackHold(menu != null || renaming != null) { home.closeMenu() }
    BackHold(confirming != null) { home.confirm(false) }

    // One list of the card's actions, drawn by the look: a sheet from below under a finger, a menu where the pointer
    // pressed under a pointer (the card's secondary press, or its Menu key, asked for it there).
    val state = atlas.rememberMenu()
    LaunchedEffect(menu) {
        if (menu != null) { state.openAtPoint(h.ui.menuAt); h.ui.menuAt = null } else state.close()
    }
    // Closed by the person (a press outside, Back, Escape): the core's menu closes too. Only after it was open, and not
    // when a choice closed it: the choice is the core's to finish, and the picture may still show the menu for a moment
    // (closing it then would take away the rename box the choice has just opened).
    var shown by remember { mutableStateOf(false) }
    var chosen by remember { mutableStateOf(false) }
    LaunchedEffect(state.isOpen) {
        if (state.isOpen) { shown = true; chosen = false }
        else if (shown) { shown = false; if (!chosen && h.pics.home.value.menu != null) home.closeMenu() }
    }
    if (menu != null) {
        // The core's items in the core's order, each with what it is now; what opens a part of the session goes there
        // through the core (Home.choose), and what can't be undone stands apart.
        val items = menu.items.filter { it.does != MenuItem.Does.Changes || changes != null }.map { item ->
            atlas.MenuItem(item.label, { chosen = true; home.choose(item); if (item.does == MenuItem.Does.Changes) item.folder?.let { changes?.invoke(menu.server, it) } }, icon = iconOf(item.does), danger = item.does == MenuItem.Does.TakeOff, enabled = item.available,
                detail = listOfNotNull(item.why, item.value).joinToString(" · ").ifEmpty { null }, apart = item.does == MenuItem.Does.TakeOff)
        }
        // One session against the setting of what hangs under it: only where something does.
        val under = listOfNotNull(menu.hanging?.let { s ->
            atlas.MenuItem(s.label, { chosen = true; home.hangingFor(menu.server, menu.sessionId, !s.on) }, icon = if (s.on) AtlasIcon.EyeOff else AtlasIcon.Eye, detail = s.says) })
        // The core's own items, in its order; what stands apart stays last.
        atlas.Menu(state, items.filterNot { it.apart } + under + items.filter { it.apart }, title = menu.title)
    }

    nebrio.screens.parts.AccountAsked(p.account, { home.chooseAccount(it) }, { home.accountYes(it) }, { home.accountNo() })

    val field = remember { FocusRequester() }
    Dialog(renaming != null, { home.closeMenu() }, title = renaming?.save, initialFocus = field) {
        if (renaming != null) {
            TextInput(renaming.text, { home.renameText(it) }, Modifier.focusRequester(field), label = nebrio.home.WordsHome.rename, help = renaming.hint)
            nebrio.screens.parts.Answers(no = { Button(nebrio.home.WordsHome.dontConfirm, { home.closeMenu() }, Modifier.fillMaxWidth(), answer = true) },
                yes = { Button(renaming.save, { home.saveName() }, Modifier.fillMaxWidth(), ButtonKind.Main, enabled = renaming.canSave, answer = true) })
        }
    }

    Dialog(confirming != null, { home.confirm(false) }, title = confirming?.says, outline = c.yoursNow) {
        if (confirming != null) {
            Text(confirming.says, style = t.title, heading = true)
            confirming.command?.let { CommandBox(it) }
            confirming.warning?.let { Note(NoteKind.Warning, it) }
            Spacer(Modifier.size(4.dp))
            nebrio.screens.parts.Answers(
                no = { Button(confirming.no, { home.confirm(false) }, Modifier.fillMaxWidth(), answer = true) },
                yes = { Button(confirming.yes, { home.confirm(true) }, Modifier.fillMaxWidth(), ButtonKind.Danger, answer = true) },
            )
        }
    }
}
