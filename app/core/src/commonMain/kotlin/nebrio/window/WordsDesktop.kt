package nebrio.window

/** What only a computer's app says: its dialogs, its start, a page in the browser, where its keys lie, the older program beside it. */
object WordsDesktop {
    // The system's file dialog, from the message box's attach sheet.
    const val choosePictures = "Choose pictures"
    const val chooseFiles = "Choose files"
    // A second start that the first didn't answer.
    const val notAnswering = "Nebrio runs here already but doesn't respond. Quit it, then start it again."
    // Started where there is no screen to show the window on.
    const val noDisplay = "Nebrio shows a window, and there is no screen here to show it on. Start it from your desktop."
    // A page of a server that stands in the browser. A line of the tray's menu closes one.
    const val pageOpened = "Opened in your browser"
    const val closePage = "Close there"
    fun closePageOf(server: String) = "Close $server's page in the browser"
    const val pageOpening = "Opening in your browser…"
    const val pageOpenNote = "You can see it there for three hours, as long as its computer can be reached."
    const val pageClosed = "Your browser doesn't get this page any more."
    const val pageCantOpen = "The page hasn't opened. Check that its computer is connected, then try again."
    // Said by the door in the page's place.
    const val pageCantReach = "This page couldn't be fetched. Go back to Nebrio and open it again."
    // Where there is no keychain (the settings, nebrio.manage.WordsUpkeep).
    const val keysInFile = "There is no keychain on this computer. Nebrio's key lies in a file that only you can read."
    // The older program's desktop app beside this one.
    fun olderOnLinux(name: String) = "The Nebrio from before is still here. To remove it: sudo apt remove $name"
    fun olderOnMac(name: String) = "“$name”, the Nebrio from before, is still here. Drag it from Applications to the Trash."
    fun olderOnWindows(name: String) = "“$name”, the Nebrio from before, is still here. Uninstall it in the settings, under Apps."
}
