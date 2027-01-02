package nebrio.window

import nebrio.model.device.KeysTo
import nebrio.model.device.PaneContent

/** The words of the window, its terminal, its tray and the question that stands in for the finger. */
object WordsWindow {
    const val ownerNo = "Not now"
    const val program = "Nebrio"
    const val command = "nebrio"
    const val noTray = "While its window is closed, Nebrio can't notify you: this computer has no tray."
    const val linkOnly = "Nebrio opens pairing links and nothing else."
    fun pane(p: PaneContent) = when (p) { PaneContent.Changes -> "Changes"; PaneContent.IsolatedWork -> "Isolated changes"; is PaneContent.Files -> "Files"; is PaneContent.Helper -> "Sub-agent"; PaneContent.Board -> "Agents"; PaneContent.Terminal -> "Terminal" }
    const val closePane = "Close this pane"
    fun keysTo(k: KeysTo, leave: String) = when (k) { KeysTo.Terminal -> "You type into the terminal. $leave brings you back to Nebrio."; KeysTo.Window -> "You type into Nebrio. Click the terminal to type there." }
    fun pasteAsk(lines: Int) = "Paste $lines lines?"
    const val pasteSays = "What runs here may execute each line at once."
    const val pasteYes = "Paste"
    const val pasteNo = "Cancel"
    const val openLink = nebrio.talk.WordsTalkFrame.linkTitle
    const val openYes = "Open"
    const val leaveKey = "Ctrl+Shift+K"
    const val findHint = "Search the terminal"
    fun found(at: Int, of: Int) = if (of == 0) "No results" else "$at of $of"
    const val dropHere = "Drop to add these files"
    const val dropCannot = "Files can be dropped on a session, or where a new one is written."
}
