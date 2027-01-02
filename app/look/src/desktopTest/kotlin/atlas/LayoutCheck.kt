package atlas

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onRoot
import atlas.uitest.runComposeUiTest
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.dp
import kotlin.test.assertTrue

/** The one title the tests ask to have cut. */
internal const val CutOnPurpose = "A rather long title for a session that is cut on purpose because the caller asked"
private val SmallKeys = setOf("Close", "Clear search", "Show", "Hide", "Small")

private fun SemanticsNode.all(): List<SemanticsNode> = listOf(this) + children.flatMap { it.all() }

private fun SemanticsNode.rect(): Rect {
    val p = positionInRoot
    return Rect(p.x, p.y, p.x + size.width, p.y + size.height)
}

private fun SemanticsNode.inScroller(): Boolean {
    var p = parent
    while (p != null) {
        if (p.config.getOrNull(SemanticsProperties.HorizontalScrollAxisRange) != null) return true
        p = p.parent
    }
    return false
}

private fun SemanticsNode.isAncestorOf(o: SemanticsNode): Boolean {
    var p = o.parent
    while (p != null) { if (p.id == id) return true; p = p.parent }
    return false
}

/**
 * Lays [content] out [width] wide and fails with everything that is wrong at once: targets too small or over one another,
 * words cut that weren't meant to be, outside the screen or over one another.
 */
@OptIn(ExperimentalTestApi::class)
internal fun checkLayout(width: Int, scale: Float, font: FontChoice, rtl: Boolean = false, palette: Palette = Palette.Dark, content: @Composable () -> Unit): Unit = runComposeUiTest {
    setContent {
        Themed(font = font, fontScale = scale, rtl = rtl, palette = palette) {
            Column(Modifier.width(width.dp).wrapContentHeight(unbounded = true)) { content() }
        }
    }
    waitForIdle()
    // Read from right to left what is narrower than the window stands at its right.
    val left = onRoot(useUnmergedTree = true).fetchSemanticsNode().let { if (rtl) it.size.width - width * density.density else 0f }
    val d = density.density
    val where = "at ${width}dp, ${(scale * 100).toInt()}%, $font" + if (rtl) ", right to left" else ""
    val nodes = onRoot(useUnmergedTree = true).fetchSemanticsNode().all()
    val problems = mutableListOf<String>()

    // targets
    val pressable = nodes.filter { it.config.getOrNull(SemanticsActions.OnClick) != null }
    for (n in pressable) {
        val label = n.config.getOrNull(SemanticsProperties.ContentDescription)?.firstOrNull()
        val min = (if (label in SmallKeys) Metrics.smallTarget else Metrics.target).value * d - 0.5f
        if (n.size.width < min || n.size.height < min) problems += "target ${n.size} < $min: ${label ?: n.config.getOrNull(SemanticsProperties.Text)} "
    }
    // pressable things don't overlap one another
    for (i in pressable.indices) for (j in i + 1 until pressable.size) {
        val a = pressable[i]; val b = pressable[j]
        if (a.isAncestorOf(b) || b.isAncestorOf(a)) continue
        val r = a.rect().intersect(b.rect())
        if (r.width > 0.5f && r.height > 0.5f) problems += "targets overlap: ${a.rect()} ${b.rect()}"
    }

    // words: not cut unless asked, inside the screen, not on top of one another
    val texts = nodes.filter { it.config.getOrNull(SemanticsProperties.Text) != null && !it.inScroller() }
    for (n in texts) {
        val text = n.config[SemanticsProperties.Text].joinToString { it.text }
        val results = mutableListOf<TextLayoutResult>()
        n.config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(results)
        val r = results.firstOrNull()
        val cut = r != null && (r.didOverflowHeight || (0 until r.lineCount).any { k ->
            r.isLineEllipsized(k) || r.getLineRight(k) - r.getLineLeft(k) > r.size.width + 0.5f
        })
        if (cut && text != CutOnPurpose) problems += "cut: '$text' size=${r.size} lines=${r.lineCount}"
        // A word that goes on in the next line. What isn't letters alone (a path, a link) may: it can be longer than any line.
        if (r != null && !cut) (0 until r.lineCount - 1).map { r.getLineEnd(it) }.filter { it in 1 until text.length && text[it - 1].isLetter() && text[it].isLetter() }.forEach { end ->
            val word = text.take(end).takeLastWhile { it != ' ' } + text.drop(end).takeWhile { it != ' ' }
            if (word.all { it.isLetter() || it in "-'’" }) problems += "word broken: '$word' in '$text'"
        }
        val rect = n.rect()
        if (rect.left < left - 0.5f || rect.right > left + width * d + 0.5f) problems += "outside the screen: '$text' $rect"
    }
    for (i in texts.indices) for (j in i + 1 until texts.size) {
        val r = texts[i].rect().intersect(texts[j].rect())
        if (r.width > 1f && r.height > 1f) problems += "words overlap: '${texts[i].config[SemanticsProperties.Text]}' and '${texts[j].config[SemanticsProperties.Text]}'"
    }
    assertTrue(problems.isEmpty(), "$where:\n" + problems.joinToString("\n"))
}

