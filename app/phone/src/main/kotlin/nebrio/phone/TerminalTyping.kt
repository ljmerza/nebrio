package nebrio.phone

import android.os.Bundle
import android.view.KeyEvent
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.InputMethodManager
import nebrio.screens.apps.KeyPress
import nebrio.screens.apps.KeyPress.Named

/**
 * What an on-screen keyboard believes it edits, over a terminal that only takes keys.
 *
 * Android's keyboards speak of a text with a cursor in it: put this in, this is still being composed, take that away. A
 * terminal has no such text, only the program's screen. So the letters typed here since the line began are remembered
 * ([before] and [after] the cursor, never shown to anyone but the keyboard they came from), and each wish becomes the keys a
 * person would press for it:
 *
 * - **Put in**: the letters, once, whole. What was being composed goes, the new text stands in its place.
 * - **Being composed** ([composing]): shown at the cursor and not sent, since the next letter may change it. Finished, it is sent.
 * - **Composed again** (a word already sent is taken up once more): it is taken back with Backspace when it first changes.
 * - **Deleted** around the cursor: Backspace and Delete, one for each character a person sees as one (never half of a pair),
 *   and never anything of what is being composed. Beyond what is remembered the keyboard is believed for a line's length.
 *
 * Any key after which the line can't be known (Enter, Tab, an arrow up, a program's screen drawn anew, something pasted)
 * makes the memory empty, as a cursor put into an empty text.
 */
class TerminalTyping(
    private val send: (String) -> Unit,
    private val press: (Named) -> Unit,
    private val paste: (String) -> Unit,
    /** Characters in one line of the terminal. */
    private val line: () -> Int,
) {
    var before = ""; private set
    var after = ""; private set
    var composing = ""; private set
    /** The part of the remembered text the keyboard took up again or selected: what is written next takes its place. */
    private var region: IntRange? = null

    private val all get() = before + after

    fun commit(text: String, cursor: Int = 1) {
        composing = ""
        takeRegionBack()
        val words = text.replace("\r\n", "\n")
        when {
            words.isEmpty() -> {}
            // A keyboard's own clipboard hands its words in like typed ones: several lines are pasted, so they are asked about.
            words.trimEnd('\n').contains('\n') -> { forget(); paste(words) }
            '\n' in words -> { forget(); send(words.replace('\n', '\r')) }
            else -> {
                send(words)
                before = (before + words).takeLast(Remembered)
                // 1 is right after the text; 0 and below count back from its start, above 1 on from its end.
                if (cursor <= 0) goTo(before.length - words.length + cursor) else if (cursor > 1) goTo(before.length + cursor - 1)
            }
        }
    }

    fun compose(text: String) {
        takeRegionBack()
        composing = text
    }

    /** What is being composed is what the person meant: it stays. */
    fun finish() {
        region = null
        val c = composing
        composing = ""
        if (c.isNotEmpty()) commit(c)
    }

    /** The keyboard takes up [start] until [end] of the remembered text again. */
    fun composeAgain(start: Int, end: Int) {
        finish()
        val a = minOf(start, end).coerceIn(0, all.length); val b = maxOf(start, end).coerceIn(0, all.length)
        region = if (a == b) null else a until b
    }

    fun select(start: Int, end: Int) {
        if (start < 0 || end < 0 || start > all.length || end > all.length) return
        if (start != end) return composeAgain(start, end)
        finish()
        goTo(start)
    }

    /** [n] and [m] as Java counts characters, or as people do ([codePoints]). */
    fun deleteAround(n: Int, m: Int, codePoints: Boolean = false) {
        region = null
        back(howMany(before.reversed(), n, codePoints))
        val forward = howMany(after, m, codePoints)
        repeat(forward) { press(Named.Delete) }
        after = after.drop(unitsOf(after, forward))
    }

    /** A key pressed, from this keyboard or another: what it does to the line, if that can be known. */
    fun pressed(k: KeyPress) {
        val plain = !k.ctrl && !k.alt && !k.meta
        val char = k.char
        when {
            plain && char != null -> before = (before + String(Character.toChars(char))).takeLast(Remembered)
            plain && k.key == Named.Backspace -> before = before.dropLast(unitsOf(before.reversed(), 1))
            plain && k.key == Named.Delete -> after = after.drop(unitsOf(after, 1))
            plain && k.key == Named.Left && before.isNotEmpty() -> move(before.length - unitsOf(before.reversed(), 1))
            plain && k.key == Named.Right && after.isNotEmpty() -> move(before.length + unitsOf(after, 1))
            else -> forget()
        }
        region = null
    }

    /** One character less of what is being composed; false when nothing is. */
    fun shortenComposing(): Boolean {
        if (composing.isEmpty()) return false
        composing = composing.dropLast(unitsOf(composing.reversed(), 1))
        return true
    }

    fun forget() { before = ""; after = ""; region = null }

    /** What the keyboard may read back before and after the cursor. */
    fun textBefore(n: Int): String = whole((before + composing).takeLast(n.coerceAtLeast(0)), first = true)
    fun textAfter(n: Int): String = whole(after.take(n.coerceAtLeast(0)), first = false)
    fun selected(): String? = region?.let { all.substring(it) }

    private fun takeRegionBack() {
        val r = region ?: return
        region = null
        val n = all.substring(r).let { it.codePointCount(0, it.length) }
        goTo(r.last + 1)
        back(n)
    }

    private fun back(n: Int) {
        repeat(n) { press(Named.Backspace) }
        before = before.dropLast(unitsOf(before.reversed(), n))
    }

    private fun goTo(place: Int) {
        val to = place.coerceIn(0, all.length)
        if (to < before.length) before.substring(to).let { s -> repeat(s.codePointCount(0, s.length)) { press(Named.Left) } }
        else after.take(to - before.length).let { s -> repeat(s.codePointCount(0, s.length)) { press(Named.Right) } }
        move(to)
    }

    private fun move(to: Int) { val t = all; before = t.take(to); after = t.drop(to) }

    /** How many keys [n] of [text] (read away from the cursor) are: a pair cut in half counts whole; what isn't remembered counts by itself, a line at most. */
    private fun howMany(text: String, n: Int, codePoints: Boolean): Int {
        if (n <= 0) return 0
        var units = 0; var points = 0
        while (units < text.length && (if (codePoints) points else units) < n) { units += unitsOf(text.substring(units), 1); points++ }
        val beyond = (n.toLong() - if (codePoints) points else units).coerceIn(0, line().toLong()).toInt()
        return points + beyond
    }

    private companion object {
        /** A keyboard looks back over a sentence at most to propose a word: more would only hold more of what may be a secret. */
        const val Remembered = 256

        /** How many of Java's characters the first [points] of [text] take, read in either direction. */
        fun unitsOf(text: String, points: Int): Int {
            var at = 0
            repeat(points) { if (at < text.length) at += if (at + 1 < text.length && text[at].isSurrogate() && text[at + 1].isSurrogate()) 2 else 1 }
            return at
        }

        fun whole(s: String, first: Boolean): String = when {
            first && s.firstOrNull()?.isLowSurrogate() == true -> s.drop(1)
            !first && s.lastOrNull()?.isHighSurrogate() == true -> s.dropLast(1)
            else -> s
        }
    }
}

/** Android's side of [TerminalTyping]: each of the keyboard's calls as `InputConnection` documents it. */
class TerminalInput(private val view: TerminalCanvasView, private val typing: TerminalTyping) : BaseInputConnection(view, false) {
    /** Told what became of it, as the documents ask of an editor: else the keyboard goes on from a text that isn't there. */
    private fun done(work: () -> Unit): Boolean { work(); tell(); view.typed(); return true }

    private fun tell() {
        val at = typing.before.length + typing.composing.length
        val from = if (typing.composing.isEmpty()) -1 else typing.before.length
        view.context.getSystemService(InputMethodManager::class.java)?.updateSelection(view, at, at, from, if (from < 0) -1 else at)
    }

    override fun commitText(text: CharSequence, newCursorPosition: Int) = done { typing.commit(text.toString(), newCursorPosition) }
    override fun setComposingText(text: CharSequence, newCursorPosition: Int) = done { typing.compose(text.toString()) }
    override fun setComposingRegion(start: Int, end: Int) = done { typing.composeAgain(start, end) }
    override fun finishComposingText() = done { typing.finish() }
    override fun setSelection(start: Int, end: Int) = done { typing.select(start, end) }
    override fun deleteSurroundingText(beforeLength: Int, afterLength: Int) = done { typing.deleteAround(beforeLength, afterLength) }
    override fun deleteSurroundingTextInCodePoints(beforeLength: Int, afterLength: Int) = done { typing.deleteAround(beforeLength, afterLength, codePoints = true) }
    override fun getTextBeforeCursor(length: Int, flags: Int): CharSequence = typing.textBefore(length)
    override fun getTextAfterCursor(length: Int, flags: Int): CharSequence = typing.textAfter(length)
    override fun getSelectedText(flags: Int): CharSequence? = typing.selected()
    override fun getCursorCapsMode(reqModes: Int): Int = 0   // commands begin small

    override fun sendKeyEvent(event: KeyEvent): Boolean {
        @Suppress("DEPRECATION")   // How a keyboard hands over characters that no key has.
        if (event.action == KeyEvent.ACTION_MULTIPLE && event.keyCode == KeyEvent.KEYCODE_UNKNOWN) return event.characters?.let { commitText(it, 1) } ?: false
        if (event.action != KeyEvent.ACTION_DOWN) return true
        if (event.keyCode == KeyEvent.KEYCODE_DEL && typing.shortenComposing()) return done { }
        if (TerminalCanvasView.pressOf(event) == null) return super.sendKeyEvent(event)   // the system's own: volume, back
        return done { typing.finish(); view.key(event) }
    }

    /** The keyboard's action key: a terminal has only Enter. */
    override fun performEditorAction(actionCode: Int): Boolean = done { typing.finish(); view.key(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_ENTER)) }

    override fun performContextMenuAction(id: Int): Boolean = when (id) {
        android.R.id.paste, android.R.id.pasteAsPlainText -> done { typing.finish(); view.paste() }
        android.R.id.copy -> done { view.copySelection() }
        android.R.id.selectAll -> done { view.selectAll() }
        else -> false
    }

    override fun performPrivateCommand(action: String?, data: Bundle?): Boolean = false
}
