package nebrio.screens

import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.text.TextLayoutResult
import atlas.Metrics
import nebrio.screens.talk.StartTags
import nebrio.talk.WordsTalkFrame

/** Keys that stand inside something bigger (a field, a notice, a sheet's head, an ask) and take the look's small target. */
val smallKeys = setOf("Close", "Clear search", "Show", "Hide", WordsTalkFrame.whatAnswersDo, WordsTalkFrame.hideAnswersDo, WordsTalkFrame.copyTable)
private fun small(label: String?) = label != null && (label in smallKeys || label.startsWith("Dismiss"))

/** Laid out where it says it is: it and every layout above it placed and attached. */
fun SemanticsNode.placedNow(): Boolean = generateSequence(layoutInfo) { it.parentInfo }.all { it.isPlaced && it.isAttached }

private fun SemanticsNode.above(): Sequence<SemanticsNode> = generateSequence(parent) { it.parent }
private fun SemanticsNode.holds(o: SemanticsNode) = o.above().any { it.id == id }
private fun SemanticsNode.runsSideways() = above().any { it.config.getOrNull(SemanticsProperties.HorizontalScrollAxisRange) != null }
/** A box on the grid of the form for a new session: the owner has a word too long for it end in dots before the arrow. The ear has it whole. */
private fun SemanticsNode.endsInDots(said: String, lines: TextLayoutResult) = lines.layoutInput.maxLines == 1 && lines.layoutInput.overflow == androidx.compose.ui.text.style.TextOverflow.Ellipsis &&
    above().any { it.config.getOrNull(SemanticsProperties.TestTag) in gridBoxes && it.label()?.contains(said) == true }
private val gridBoxes = setOf(StartTags.agent, StartTags.model, StartTags.effort, StartTags.caution, StartTags.runsOn, StartTags.provider)
private fun SemanticsNode.label() = config.getOrNull(SemanticsProperties.ContentDescription)?.firstOrNull()
private fun SemanticsNode.onlyAMark() = label() != null && all().none { it.config.getOrNull(SemanticsProperties.Text) != null }
/** What a finding calls it: its own words, or the first ones inside it. */
private fun SemanticsNode.speaks() = all().map { it.words() }.firstOrNull { it.isNotBlank() } ?: "#$id"
/** Nothing of it scrolled out of sight: only then does its place say anything about its neighbours. */
private fun SemanticsNode.whole() = boundsInRoot.height >= size.height - 1f && boundsInRoot.width >= size.width - 1f

private fun SemanticsNode.lines(): TextLayoutResult? =
    mutableListOf<TextLayoutResult>().also { config.getOrNull(SemanticsActions.GetTextLayoutResult)?.action?.invoke(it) }.firstOrNull()

private fun TextLayoutResult.cut() = didOverflowHeight ||
    (0 until lineCount).any { isLineEllipsized(it) || getLineRight(it) - getLineLeft(it) > size.width + 0.5f }

/**
 * A word of letters alone that goes on in the next line. Links, paths and names with figures or dots may break anywhere:
 * they can be longer than any line.
 */
private fun TextLayoutResult.breaksAWord(): Boolean {
    val said = layoutInput.text.text
    return (0 until lineCount - 1).map { getLineEnd(it) }.any { end ->
        end in 1 until said.length && said[end - 1].isLetterOrDigit() && said[end].isLetterOrDigit() &&
            (said.take(end).takeLastWhile { it != ' ' } + said.drop(end).takeWhile { it != ' ' }).all { it.isLetter() || it == '-' || it == '\'' }
    }
}

/** The pairs that lie on top of one another by more than [slack] px, neither being inside the other. */
private fun overlaps(what: String, of: List<SemanticsNode>, slack: Float): List<String> {
    val whole = of.filter { it.whole() }
    return whole.flatMapIndexed { i, a ->
        whole.drop(i + 1).filter { b ->
            val r: Rect = a.boundsInRoot.intersect(b.boundsInRoot)
            r.width > slack && r.height > slack && !a.holds(b) && !b.holds(a)
        }.map { b -> "$what overlap: '${a.speaks()}' ${a.boundsInRoot} and '${b.speaks()}' ${b.boundsInRoot}" }
    }
}

/**
 * What is wrong with what a person sees now, the one check of every screen's tests: something pressable smaller than its
 * target (48dp; 44 for [smallKeys], and for every key that is only a mark where the screen is [crowded]: a session's bars
 * and lists set three and four of them side by side; 32 under a [pointer]) or on top of another; words cut, unless [mayCut] says they are
 * cut on purpose or they end in dots in a box of the form for a new session; a word broken over two lines; words outside the [widthPx] of the screen or on top of others. Half a
 * pixel is let go for rounding, a whole one between words, whose boxes are rounded up.
 */
@OptIn(ExperimentalTestApi::class)
fun ComposeUiTest.problems(widthPx: Float, density: Float, mayCut: (String) -> Boolean = { false }, pointer: Boolean = false, crowded: Boolean = false): List<String> {
    // A lazy list keeps rows scrolled away for reuse, unplaced, with the place they last had: those aren't seen.
    val every = nodes().filter { it.placedNow() }
    // A sheet or question dims the app behind it with a nameless pressable veil over the whole screen: only what comes
    // after the last veil can be seen and pressed.
    val screen = every.first().boundsInRoot
    val veil = every.indexOfLast { it.clickable() && it.words().isBlank() && it.boundsInRoot.width >= screen.width - 1f && it.boundsInRoot.height >= screen.height - 1f }
    val seen = every.drop(veil + 1).filter { it.boundsInRoot.width > 0.5f && it.boundsInRoot.height > 0.5f }
    val pressable = seen.filter { it.clickable() }
    val worded = seen.filter { it.config.getOrNull(SemanticsProperties.Text) != null && !it.runsSideways() }
    return buildList {
        for (n in pressable) {
            val least = if (pointer) Metrics.pointerTarget else if (small(n.label()) || crowded && n.onlyAMark()) Metrics.smallTarget else Metrics.target
            if (minOf(n.size.width, n.size.height) < least.value * density - 0.5f) add("target ${n.size} under $least: '${n.speaks()}'")
        }
        addAll(overlaps("targets", pressable, 0.5f))
        for (n in worded) {
            val said = n.config[SemanticsProperties.Text].joinToString { it.text }
            val lines = n.lines()
            if (lines?.cut() == true) { if (!mayCut(said) && !n.endsInDots(said, lines)) add("cut: '$said'") }
            else if (lines?.breaksAWord() == true) add("word broken: '$said'")
            val r = n.rect()
            if (r.left < -0.5f || r.right > widthPx + 0.5f) add("outside the screen: '$said' $r")
        }
        addAll(overlaps("words", worded, 1f))
    }
}
