package nebrio.screens.parts

import androidx.compose.ui.unit.dp

/** The screens' own measures, each with its reason. What the look's pieces measure is in the look; what the contract says is in the core. */
object Sizes {
    /** The key back from a helper's conversation: its words in one line, and the name beside it keeps the most. */
    val BackKey = 180.dp
    /** The least a sheet has for what it holds, with the keyboard over a low window: three rows, the last one cut so that it is seen to go on. */
    val SheetLeast = 160.dp
    /** Of the window above the keyboard, what a sheet takes at most: a strip of what it lies over stays in sight. */
    const val SheetShare = 0.9f
    /** How wide words and a banner get on a wide window: some 70 letters to a line, beyond which the eye loses the next one. */
    val WideWords = 560.dp
    /** The share of a session's height its box may take with everything above it: less than half, so the reply it answers stays the larger part. */
    const val BoxShare = 0.45f
    /** A list to pick from inside a sheet (days, hours, commands): five rows, and the cut sixth shows that it goes on. */
    val PickTall = 250.dp
    /** A folder walked through: seven rows and a cut one, since looking for a folder means going down many. */
    val WalkTall = 360.dp
    /** A picture or a diagram among words: under a phone's screen, so what comes after it is seen to go on. */
    val PictureTall = 420.dp
    /** Under this height (a keyboard is up, a phone lies on its side) a file's page scrolls whole, for its head and foot would leave the file a few lines. */
    val ShortWindow = 440.dp
    /** One line's state beside its name: longer ones wrap, and the name keeps the wider part of a phone. */
    val StateWide = 120.dp
    /** The names of facts in a column: the longest of them on one line. */
    val FactName = 110.dp
    /** A picture in the chat, on its long side: sharp across a phone, some 10 MB drawn. */
    const val PictureInChat = 1_600
    /** A picture opened by itself: sharp when made larger, and as large as every phone's drawing takes. */
    const val PictureAlone = 4_096
    /** One press on the key that makes a picture larger: twice pressed is over double. */
    const val ZoomStep = 1.5f
    /** One press on smaller or larger letters: a tenth, the least one sees. */
    const val LetterStep = 0.1f
    /** The least and the most a file's letters are, as the core keeps them: half, where a phone still shows a line of 120, and three times. */
    const val LettersLeast = 0.5f
    const val LettersMost = 3.0f
}
