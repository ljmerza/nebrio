package nebrio.manage

/** How the app looks and behaves for this person: each choice says what will be different. */
object WordsChoices {
    const val title = "Appearance"
    const val codeStays = "Code, commands, paths and the terminal keep a monospace font."
    const val bandNote = "What a session's status line shows, and in which order. What isn't known is left out."

    /** Letters that are easily taken for one another, in a line as the app has them. */
    const val fontSample = "Il1 and O0: 10 files changed, 1 to look at."

    fun textSize(t: TextSize): String = when (t) {
        TextSize.System -> "System default"
        TextSize.Small -> "Small"
        TextSize.Medium -> "Medium"
        TextSize.Large -> "Large"
    }

    fun font(f: WordsFont): String = when (f) {
        WordsFont.Jakarta -> "Plus Jakarta Sans"
        WordsFont.Atkinson -> "Atkinson Hyperlegible Next"
        WordsFont.Noto -> "Noto Sans"
    }

    fun enterDoes(e: EnterKey): String = when (e) {
        EnterKey.Sends -> "Enter sends"
        EnterKey.NewLine -> "Enter starts a new line"
    }

    /** What the other way is, once Enter does [e]. */
    fun otherWay(e: EnterKey, desktop: Boolean): String = when (e) {
        EnterKey.Sends -> "For a new line press Shift and Enter."
        EnterKey.NewLine -> if (desktop) "To send press Ctrl and Enter, on a Mac ⌘ and Enter." else "To send press the arrow."
    }

    fun bandSpoken(p: BandPart, place: Int?): String =
        nebrio.talk.WordsTalkFrame.band(p) + if (place == null) ", hidden" else ", number $place"

    /** The desktop's shortcuts, the keys as written. */
    fun shortcuts(desktop: Boolean): List<DesktopShortcut> = if (!desktop) emptyList() else listOf(
        DesktopShortcut("Ctrl +", "Zoom in"),
        DesktopShortcut("Ctrl −", "Zoom out"),
        DesktopShortcut("Ctrl 0", "Reset zoom"),
        DesktopShortcut("Ctrl 1 … 8", "The first to eighth computer"),
        DesktopShortcut("Ctrl 9", "The last computer"),
        // Home's sides have keys of their own, so Ctrl and a number is always a server.
        DesktopShortcut("Alt 1 … 3", "Sessions, History, Settings"),
    )

    fun spoken(c: PersonalChoices, desktop: Boolean): String = listOfNotNull(
        title,
        "Text size: " + textSize(c.textSize),
        "Font: " + font(c.font),
        enterDoes(c.enter),
        "Status line: " + c.band.joinToString(", ") { nebrio.talk.WordsTalkFrame.band(it) },
        if (desktop) "Zoom ${c.desktopScale}%" else null,
    ).joinToString(". ")
    const val headingTextSize = "Text size"
    const val headingFont = "Font"
    const val headingEnter = "Enter key"
    const val headingBand = "Status line"
    const val headingDesktop = "Zoom"
    /** Puts the line at the top back as it was at first. */
    const val bandDefault = "Reset to default"
    const val larger = "Larger"
    const val smaller = "Smaller"
    const val ownSize = "Reset to 100%"
}
