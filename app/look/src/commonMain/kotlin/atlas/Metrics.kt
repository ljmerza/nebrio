package atlas

import androidx.compose.ui.unit.dp

/** Every measure in one place. Corners are square everywhere, so there is no radius. */
object Metrics {
    /** Room at each side of a screen. */
    val screenEdge = 12.dp
    /** The least target for anything that can be pressed. */
    val target = 48.dp
    /** The least target for a small key in a crowded bar. */
    val smallTarget = 44.dp
    /** The least target under a pointer (a mouse or a trackpad aims better than a finger); never under a finger. */
    val pointerTarget = 32.dp
    /**
     * What is taken hold of to drag (the line between panes, a scrollbar): Android's published smallest target under a finger;
     * a mouse points to a unit, and this many are found without aiming and don't cover what is beside them.
     */
    val fingerHandle = 48.dp
    val pointerHandle = 8.dp
    /** The shortest a scrollbar's thumb gets, however long the list: three times as long as wide, so it is seen as one and hit without aiming. */
    val thumbLeast = 24.dp
    /** How far a key moves the line between panes: two handles, so a step is seen. */
    val dragStep = 16.dp
    /** How far in a row that belongs to the one above it stands ([Nested]); its line turns in at the middle of a row of one line, at the first words of a taller one. */
    val nestIndent = 14.dp
    /** How long a pointer rests on a key before its name and shortcut show, in ms: longer than passing over it takes. */
    const val tipDelay = 500L
    /** How long a passing note stays, in ms: thirteen words at 200 a minute. */
    const val noteStays = 4_000L
    /** …and one that offers something to press: as long as a card that was put away can be brought back, time to find a button. */
    const val actionStays = 10_000L
    /** How long a press still counts as what opened a box, in ms: a server on the network has answered by then. */
    const val openerCounts = 2_000L
    /** A piece taller than this isn't a button: a box opens at the press inside it, not under it all. A row of two lines at the largest type is less. */
    val openerTall = 72.dp
    /** The widest a sheet or a question gets: about 90 letters to a line of body text; longer lines are lost on the way back. */
    val paneWide = 560.dp
    /** The most of the window's height it takes: what is behind stays in sight, and can be pressed to leave. */
    const val paneTall = 0.9f
    /** How far a sheet comes up as it opens: the height of a finger's row, enough to say from where. A passing note, a row itself, half of it. */
    val paneRises = 48.dp
    /** How far a small box keeps from the window's edge: as far as rows keep from one another. */
    val boxEdge = 8.dp
    /** The width of a small box under a pointer: a phone's, so what is made for a sheet fits it. */
    val boxWide = 400.dp
    /** The least room a box opens in under its piece: three rows of a finger's height; with less it moves over the piece. */
    val boxLeast = 160.dp
    /** How far down a sheet is dragged, or how fast it is flung (a second), to put it away: well past a finger's slip, and as fast as crosses a phone in two seconds. */
    val sheetLetGo = 72.dp
    val sheetFlung = 400.dp
    /** The part of its width a card is swiped before that does something: past any slip, within a thumb's reach. */
    const val swipeShare = 1f / 3f
    /** From how far on a mouse that is held and moved drags, where nothing can be dragged: a hand that presses stirs less. GTK's own measure (`gtk-dnd-drag-threshold`). */
    val dragBegins = 8.dp
    /** Padding inside a card, across. */
    val cardPadX = 12.dp
    /** Padding inside a card, up and down. */
    val cardPadY = 10.dp
    /**
     * The least a column of a table gets that has more to say, once the table scrolls sideways. On the narrowest phone (360dp, 334 within
     * page and frame) two of them stand whole, to be compared, and the edge of a third shows that there is more to the side.
     */
    val cellWide = 160.dp
    /** Round what a cell says, across: beside each other two columns stand 20dp apart, five times what parts two words, so no line is needed between them. */
    val cellPadX = 10.dp
    /** …and up and down: with the line between rows a little less than a line of text, so a cell of two lines still reads as one. */
    val cellPadY = 6.dp
    /** The least height of a picture's place, so that a very flat one can still be taken by two fingers. */
    val pictureLeast = 120.dp
    /** The least of a title that stands beside a bar's keys, at the usual size of type: about sixteen letters, two or three words to know the page by. */
    val titleLeast = 120.dp
    /** Room between rows. */
    val rowGap = 8.dp
    /** Room between a no and the yes beside it: two and a half millimetres of glass between keys that are themselves wide, so a thumb meant for one meets the other at neither. */
    val answersApart = 16.dp
    /** The least width of a column of choices ([PickPairs]), at letters of the usual size: two of them on the narrowest phone. */
    val pickLeast = 128.dp
    /** And of a weekday with its tick. */
    val dayLeast = 128.dp
    /** Between the head and the foot of a [FullPane] that stay: two rows; with less the whole page scrolls. */
    val paneRoomLeast = 96.dp
    /** The height of a key that answers, on a card, in a session and at the foot of a sheet alike, and the sign beside its words. */
    val answerKey = 48.dp
    val answerSign = 14.dp
    /** The head of the page one starts from: its keys as they are drawn, each in a [target], and the app's mark. */
    val headKey = 34.dp
    val headMark = 22.dp
    /** The mark where the computer's name needs the room, as on a phone 360 wide, and how near the first key's line then comes to it. */
    val headMarkSmall = 16.dp
    val headMarkApart = 4.dp
    /** The height of a key at the foot of the main pages. */
    val pageKey = 52.dp
    /** Over how much a list runs out at its edges. */
    val fades = 20.dp
    /** The height of a meter's bar. */
    val meterBar = 5.dp
    /** The grip of a sheet that can be dragged down: Material Design 3, "Bottom sheets", specs, drag handle: 32 by 4dp. People know it by that size from the rest of their phone. */
    val gripWide = 32.dp
    val gripTall = 4.dp
    /** A hairline. */
    val hairline = 1.dp
    /** The visible square of an icon key; its target is [target]. */
    val keyFace = 36.dp
    /** The visible square of a small icon key; its target is [smallTarget]. */
    val smallKeyFace = 32.dp
    /** An icon's grid. */
    val iconGrid = 24.dp
    /** An icon's line. */
    val iconStroke = 1.5f
    /** The focus ring's width. */
    val focusFrame = 2.dp
    /** The bar on the leading edge of a note or a quoted block. */
    val accentBar = 3.dp
    /** Room between a key and its value in a fact. */
    val factGap = 12.dp
    /** Disabled pieces are drawn at this alpha. */
    const val disabledAlpha = 0.4f
}
