package atlas

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.LayoutDirection
import kotlin.math.cos
import kotlin.math.sin

/**
 * The library's own icons: one style, a 1.5dp line on a 24dp grid, square ends and mitred joins
 * to go with the square corners. [mirrors] icons flip in right-to-left layouts.
 * The word a screen reader says for each comes from [AtlasStrings.icon].
 */
enum class AtlasIcon(val mirrors: Boolean = false) {
    Back(mirrors = true), Forward(mirrors = true), ArrowUp, ArrowDown,
    Close, ChevronEnd(mirrors = true), ChevronDown, CaretDown, CaretEnd(mirrors = true),
    Plus, Check, Search, Filter, Sort, Gauge, Tree, Clock, Timer, Calendar,
    Shield, ModeHand, ModePencil, ModePlan, ModeBolt, ModePadlock, ModeEye, ModeShieldOff, ModeUnknown, Isolated, Edit, ListBullets, Sizes, Rack, Stop, Restart, Trash,
    Computer, Attach, Mic, Image, Camera, File, Folder, Place, Begin, Terminal, Branch,
    Tokens, Tool,
    Link, Unlinked, Eye, EyeOff, Bell, Info, Warning, Error, More, Copy, Sliders, Download, External,
}

private class IconOp(val path: Path, val fill: Boolean)

private class IconBuilder {
    val ops = mutableListOf<IconOp>()
    fun line(vararg xy: Float, close: Boolean = false) {
        val p = Path()
        p.moveTo(xy[0], xy[1])
        var i = 2
        while (i < xy.size) { p.lineTo(xy[i], xy[i + 1]); i += 2 }
        if (close) p.close()
        ops += IconOp(p, false)
    }
    fun poly(vararg xy: Float) = line(*xy, close = true)
    fun fillPoly(vararg xy: Float) {
        val p = Path(); p.moveTo(xy[0], xy[1])
        var i = 2
        while (i < xy.size) { p.lineTo(xy[i], xy[i + 1]); i += 2 }
        p.close(); ops += IconOp(p, true)
    }
    fun rect(l: Float, t: Float, r: Float, b: Float) = poly(l, t, r, t, r, b, l, b)
    fun circle(cx: Float, cy: Float, r: Float) {
        val p = Path(); p.addOval(Rect(cx - r, cy - r, cx + r, cy + r)); ops += IconOp(p, false)
    }
    fun dot(cx: Float, cy: Float, r: Float = 1.1f) {
        val p = Path(); p.addOval(Rect(cx - r, cy - r, cx + r, cy + r)); ops += IconOp(p, true)
    }
    fun arc(cx: Float, cy: Float, r: Float, start: Float, sweep: Float) {
        val p = Path(); p.arcTo(Rect(cx - r, cy - r, cx + r, cy + r), start, sweep, true); ops += IconOp(p, false)
    }
    fun path(fill: Boolean = false, block: Path.() -> Unit) { ops += IconOp(Path().apply(block), fill) }
}

private fun build(icon: AtlasIcon): List<IconOp> = IconBuilder().apply {
    when (icon) {
        AtlasIcon.Back -> { line(19f, 12f, 5f, 12f); line(11f, 6f, 5f, 12f, 11f, 18f) }
        AtlasIcon.Forward -> { line(5f, 12f, 19f, 12f); line(13f, 6f, 19f, 12f, 13f, 18f) }
        AtlasIcon.ArrowUp -> { line(12f, 19f, 12f, 5f); line(6f, 11f, 12f, 5f, 18f, 11f) }
        AtlasIcon.ArrowDown -> { line(12f, 5f, 12f, 19f); line(6f, 13f, 12f, 19f, 18f, 13f) }
        AtlasIcon.Close -> { line(6.5f, 6.5f, 17.5f, 17.5f); line(17.5f, 6.5f, 6.5f, 17.5f) }
        AtlasIcon.ChevronEnd -> line(9.5f, 6f, 15.5f, 12f, 9.5f, 18f)
        AtlasIcon.ChevronDown -> line(6f, 9.5f, 12f, 15.5f, 18f, 9.5f)
        AtlasIcon.CaretDown -> fillPoly(7f, 9f, 17f, 9f, 12f, 15f)
        AtlasIcon.CaretEnd -> fillPoly(9f, 7f, 15f, 12f, 9f, 17f)
        AtlasIcon.Plus -> { line(12f, 5f, 12f, 19f); line(5f, 12f, 19f, 12f) }
        AtlasIcon.Check -> line(5f, 12.5f, 10f, 17.5f, 19f, 7.5f)
        AtlasIcon.Search -> { circle(10.5f, 10.5f, 5.5f); line(14.5f, 14.5f, 19.5f, 19.5f) }
        // Less comes through with every line.
        AtlasIcon.Filter -> { line(4f, 7f, 20f, 7f); line(7f, 12f, 17f, 12f); line(10f, 17f, 14f, 17f) }
        // One above, two that hang from it.
        AtlasIcon.Tree -> { rect(4f, 3.5f, 9f, 8.5f); line(6.5f, 8.5f, 6.5f, 18f, 13f, 18f); line(6.5f, 11.5f, 13f, 11.5f); rect(13f, 9f, 18f, 14f); rect(13f, 15.5f, 18f, 20.5f) }
        AtlasIcon.Sort -> {
            line(8f, 5f, 8f, 19f); line(5f, 16f, 8f, 19f, 11f, 16f)
            line(16f, 19f, 16f, 5f); line(13f, 8f, 16f, 5f, 19f, 8f)
        }
        AtlasIcon.Gauge -> { arc(12f, 16f, 8f, 180f, 180f); line(12f, 16f, 15.5f, 11f) }
        AtlasIcon.Tokens -> { circle(12f, 12f, 8f); line(8.5f, 9f, 15.5f, 9f); line(12f, 9f, 12f, 16f) }
        AtlasIcon.Tool -> { line(20f, 7f, 16f, 11f, 13f, 8f, 17f, 4f); line(17f, 4f, 13f, 4f, 10f, 7f, 10f, 10.5f, 4f, 16.5f, 7.5f, 20f, 13.5f, 14f, 17f, 14f, 20f, 11f, 20f, 7f) }
        AtlasIcon.Clock -> { circle(12f, 12f, 8f); line(12f, 7.5f, 12f, 12f, 15.5f, 14f) }
        AtlasIcon.Timer -> { circle(12f, 13.5f, 7f); line(12f, 13.5f, 12f, 9.5f); line(9.5f, 3.5f, 14.5f, 3.5f); line(18f, 6.5f, 19.5f, 8f) }
        AtlasIcon.Calendar -> { rect(4f, 6f, 20f, 20f); line(4f, 10.5f, 20f, 10.5f); line(8f, 3.5f, 8f, 7.5f); line(16f, 3.5f, 16f, 7.5f) }
        // A wall's plate, cut square at the top and to a point below, with its seam: straight cuts, as every corner here is.
        AtlasIcon.Shield -> { poly(4.5f, 4.5f, 19.5f, 4.5f, 19.5f, 12.5f, 12f, 20.5f, 4.5f, 12.5f); line(12f, 4.5f, 12f, 20.5f) }
        // The permission modes, one sign each. Manual: a raised hand, four fingers and the thumb, for the work stops and asks.
        AtlasIcon.ModeHand -> {
            path { moveTo(7f, 13.5f); lineTo(7f, 7f); moveTo(7f, 7f); lineTo(10f, 7f); moveTo(10f, 12f); lineTo(10f, 4f); lineTo(13f, 4f); lineTo(13f, 12f); moveTo(13f, 5.5f); lineTo(16f, 5.5f); lineTo(16f, 12f)
                moveTo(16f, 8f); lineTo(19f, 8f); lineTo(19f, 15f); lineTo(15.5f, 20.5f); lineTo(9.5f, 20.5f); lineTo(3.5f, 14f); lineTo(5f, 12.25f); lineTo(7f, 13.5f) }
        }
        AtlasIcon.ModePencil -> { poly(4f, 20f, 5f, 15.5f, 16f, 4.5f, 19.5f, 8f, 8.5f, 19f); line(13.5f, 7f, 17f, 10.5f) }
        // A list on a board with its clip.
        AtlasIcon.ModePlan -> { line(9f, 5f, 5f, 5f, 5f, 20.5f, 19f, 20.5f, 19f, 5f, 15f, 5f); rect(9f, 3.5f, 15f, 7f); line(8.5f, 11.5f, 15.5f, 11.5f); line(8.5f, 15.75f, 13f, 15.75f) }
        AtlasIcon.ModeBolt -> poly(13.5f, 3.5f, 5.5f, 13.5f, 11.5f, 13.5f, 10.5f, 20.5f, 18.5f, 10.5f, 12.5f, 10.5f)
        AtlasIcon.ModePadlock -> { rect(5f, 11f, 19f, 20.5f); path { moveTo(8f, 11f); lineTo(8f, 7.5f); arcTo(Rect(8f, 3.5f, 16f, 11.5f), 180f, 180f, false); lineTo(16f, 11f) }; line(12f, 14.5f, 12f, 17f) }
        AtlasIcon.ModeEye -> { path { moveTo(2.5f, 12f); quadraticTo(12f, 3f, 21.5f, 12f); quadraticTo(12f, 21f, 2.5f, 12f); close() }; circle(12f, 12f, 3f) }
        // Nothing holds it back: the shield struck through, from corner to corner.
        AtlasIcon.ModeShieldOff -> { poly(4.5f, 4.5f, 19.5f, 4.5f, 19.5f, 12.5f, 12f, 20.5f, 4.5f, 12.5f); line(3f, 21f, 21f, 3f) }
        AtlasIcon.ModeUnknown -> { circle(12f, 12f, 8.5f); path { moveTo(9f, 9.75f); arcTo(Rect(9f, 6.75f, 15f, 12.75f), 180f, 225f, false); lineTo(12f, 13.75f) }; dot(12f, 16.6f) }
        // Something works shut off from the rest: a closed box, its lid and its seam.
        AtlasIcon.Isolated -> { poly(12f, 3.5f, 20f, 7.75f, 20f, 16.25f, 12f, 20.5f, 4f, 16.25f, 4f, 7.75f); line(4f, 7.75f, 12f, 12f, 20f, 7.75f); line(12f, 12f, 12f, 20.5f) }
// Writing, and the cursor standing in it where a word is about to change.
        AtlasIcon.Edit -> { line(3f, 12f, 11.5f, 12f); line(18.5f, 12f, 21f, 12f); line(15f, 4.5f, 15f, 19.5f); line(12.5f, 4.5f, 17.5f, 4.5f); line(12.5f, 19.5f, 17.5f, 19.5f) }
        AtlasIcon.ListBullets -> {
            dot(5f, 7f); dot(5f, 12f); dot(5f, 17f)
            line(9f, 7f, 19f, 7f); line(9f, 12f, 19f, 12f); line(9f, 17f, 19f, 17f)
        }
        // What a model is to the one who chooses it: a small, a middle or a large one, standing in the same corner.
        AtlasIcon.Sizes -> { rect(4f, 4f, 20f, 20f); rect(4f, 9.5f, 14.5f, 20f); rect(4f, 15f, 9f, 20f) }
        AtlasIcon.Rack -> { rect(4f, 4.5f, 20f, 10.5f); rect(4f, 13.5f, 20f, 19.5f); dot(7.5f, 7.5f, 1f); dot(7.5f, 16.5f, 1f) }
        AtlasIcon.Stop -> rect(7f, 7f, 17f, 17f)
        // A round that is nearly closed at the foot, where one stands: a solid head comes to the place it set out from.
        AtlasIcon.Restart -> { arc(12f, 11.5f, 7.5f, 132f, 285f); fillPoly(17.6f, 21.2f, 13.9f, 14.8f, 10.4f, 19.6f) }
        AtlasIcon.Trash -> { line(4f, 7f, 20f, 7f); line(9f, 7f, 9f, 4f, 15f, 4f, 15f, 7f); line(6f, 7f, 7f, 20f, 17f, 20f, 18f, 7f); line(10f, 11f, 10f, 16f); line(14f, 11f, 14f, 16f) }
        // What stands under a desk and what stands on it: a case with its lamp, and a screen on its foot.
        AtlasIcon.Computer -> { rect(3.5f, 4.5f, 9f, 19.5f); dot(6.25f, 8f, 1f); rect(12f, 7.5f, 21f, 14.5f); line(16.5f, 14.5f, 16.5f, 19.5f); line(13.5f, 19.5f, 19.5f, 19.5f) }
        // Something is put to the message: a sheet left open at its corner, and a plus in the gap. No clip: what is added may be a photo as well.
        AtlasIcon.Attach -> { line(18.5f, 9.5f, 18.5f, 3.5f, 5.5f, 3.5f, 5.5f, 20.5f, 10.5f, 20.5f); line(17f, 14f, 17f, 21f); line(13.5f, 17.5f, 20.5f, 17.5f) }
        AtlasIcon.Mic -> { rect(9f, 3.5f, 15f, 14f); arc(12f, 11f, 6f, 0f, 180f); line(12f, 17f, 12f, 20.5f); line(8.5f, 20.5f, 15.5f, 20.5f) }
        AtlasIcon.Image -> { rect(4f, 5f, 20f, 19f); line(4f, 16f, 9f, 11f, 13f, 15f, 15f, 13f, 20f, 18f); circle(15.5f, 9f, 1.5f) }
        // A small camera from the front: its eye to one side, the window it looks through on the other, the release on top.
        AtlasIcon.Camera -> { rect(3f, 6.5f, 21f, 19f); circle(9.5f, 12.75f, 3.5f); line(16f, 10f, 18f, 10f); line(15.5f, 3.75f, 18.5f, 3.75f) }
        // A written sheet whose lower corner is turned up, as one takes hold of it to read on.
        AtlasIcon.File -> { poly(5.5f, 3.5f, 18.5f, 3.5f, 18.5f, 15f, 13f, 20.5f, 5.5f, 20.5f); line(18.5f, 15f, 13f, 15f, 13f, 20.5f); line(9f, 7.75f, 15f, 7.75f); line(9f, 11.25f, 12.5f, 11.25f) }
        // A cover of card: its back stands up behind with the tab for the name, the front is wider and lower.
        AtlasIcon.Folder -> { rect(3f, 10.5f, 21f, 19.5f); line(5f, 10.5f, 5f, 7.5f, 12f, 7.5f, 13.5f, 4.5f, 19f, 4.5f, 19f, 10.5f) }
        // Where something is to happen: a flag put up on its ground.
        AtlasIcon.Place -> { line(8f, 20f, 8f, 4f, 19f, 7.5f, 8f, 11f); line(4f, 20f, 13f, 20f) }
        // Something sets out: the app's own diamond, leaving a line behind it.
        AtlasIcon.Begin -> { poly(14f, 6f, 20f, 12f, 14f, 18f, 8f, 12f); line(2.5f, 12f, 5.5f, 12f) }
        // A screen with a written line, and a second one being written: the solid cursor stands after its last word.
        AtlasIcon.Terminal -> { rect(3f, 4.5f, 21f, 19.5f); line(6.75f, 9f, 15f, 9f); line(6.75f, 14.5f, 9.5f, 14.5f); fillPoly(12.25f, 12.25f, 15.5f, 12.25f, 15.5f, 16.75f, 12.25f, 16.75f) }
        AtlasIcon.Branch -> {
            circle(7f, 5f, 2f); circle(7f, 19f, 2f); circle(17f, 7f, 2f); line(7f, 7f, 7f, 17f)
            path { moveTo(17f, 9f); cubicTo(17f, 14f, 7f, 12f, 7f, 17f) }
        }
        AtlasIcon.Link -> { poly(9f, 7f, 14f, 12f, 9f, 17f, 4f, 12f); poly(15f, 7f, 20f, 12f, 15f, 17f, 10f, 12f) }
        AtlasIcon.Unlinked -> { poly(9f, 7f, 14f, 12f, 9f, 17f, 4f, 12f); poly(15f, 7f, 20f, 12f, 15f, 17f, 10f, 12f); line(4f, 20f, 20f, 4f) }
        AtlasIcon.Eye -> { path { moveTo(2.5f, 12f); quadraticTo(12f, 3f, 21.5f, 12f); quadraticTo(12f, 21f, 2.5f, 12f); close() }; circle(12f, 12f, 3f) }
        AtlasIcon.EyeOff -> { path { moveTo(2.5f, 12f); quadraticTo(12f, 3f, 21.5f, 12f); quadraticTo(12f, 21f, 2.5f, 12f); close() }; circle(12f, 12f, 3f); line(4f, 20f, 20f, 4f) }
        AtlasIcon.Bell -> { path { moveTo(6f, 17f); lineTo(6f, 11f); arcTo(Rect(6f, 5f, 18f, 17f), 180f, 180f, false); lineTo(18f, 17f) }; line(4f, 17f, 20f, 17f); line(10f, 20.5f, 14f, 20.5f) }
        AtlasIcon.Info -> { circle(12f, 12f, 8.5f); line(12f, 11f, 12f, 16.5f); dot(12f, 7.8f) }
        AtlasIcon.Warning -> { poly(12f, 3.5f, 21f, 19.5f, 3f, 19.5f); line(12f, 9.5f, 12f, 14f); dot(12f, 16.8f) }
        AtlasIcon.Error -> {
            val pts = FloatArray(16)
            for (k in 0 until 8) {
                val a = (22.5f + 45f * k) * (kotlin.math.PI.toFloat() / 180f)
                pts[2 * k] = 12f + 9f * cos(a); pts[2 * k + 1] = 12f + 9f * sin(a)
            }
            poly(*pts); line(12f, 7.5f, 12f, 13f); dot(12f, 16f)
        }
        AtlasIcon.More -> { dot(6f, 12f, 1.4f); dot(12f, 12f, 1.4f); dot(18f, 12f, 1.4f) }
        AtlasIcon.Copy -> { rect(8.5f, 8.5f, 20f, 20f); line(15.5f, 8.5f, 15.5f, 4f, 4f, 4f, 4f, 15.5f, 8.5f, 15.5f) }
        AtlasIcon.Sliders -> { line(4f, 7f, 20f, 7f); line(4f, 17f, 20f, 17f); rect(7.5f, 5f, 11.5f, 9f); rect(13f, 15f, 17f, 19f) }
        AtlasIcon.Download -> { line(12f, 4f, 12f, 15.5f); line(7f, 10.5f, 12f, 15.5f, 17f, 10.5f); line(4.5f, 20f, 19.5f, 20f) }
        AtlasIcon.External -> { line(18f, 13.5f, 18f, 20f, 4f, 20f, 4f, 6f, 10.5f, 6f); line(14f, 4f, 20f, 4f, 20f, 10f); line(20f, 4f, 11f, 13f) }
    }
}.ops

private val iconCache = HashMap<AtlasIcon, List<IconOp>>()

private fun opsOf(icon: AtlasIcon): List<IconOp> = iconCache.getOrPut(icon) { build(icon) }

/** Paints [icon] filling this draw scope's size (square), in [color]. */
fun DrawScope.drawAtlasIcon(icon: AtlasIcon, color: Color) {
    val k = size.minDimension / 24f
    val mirror = icon.mirrors && layoutDirection == LayoutDirection.Rtl
    withTransform({
        scale(if (mirror) -k else k, k, pivot = Offset.Zero)
        if (mirror) translate(-24f, 0f)
    }) {
        val stroke = Stroke(width = Metrics.iconStroke, cap = StrokeCap.Square, join = StrokeJoin.Miter)
        for (op in opsOf(icon)) {
            if (op.fill) drawPath(op.path, color) else drawPath(op.path, color, style = stroke)
        }
    }
}

/**
 * An icon. With [label] = null it is decorative and silent (its meaning is in words beside it);
 * pass [AtlasStrings.icon] or the caller's own words to have it read aloud.
 */
@Composable
fun Icon(
    icon: AtlasIcon,
    modifier: Modifier = Modifier,
    tint: Color = Atlas.colors.words,
    size: Dp = Metrics.iconGrid,
    label: String? = null,
) {
    val sem = if (label == null) Modifier.clearAndSetSemantics { }
    else Modifier.semantics { contentDescription = label; role = Role.Image }
    Canvas(modifier.then(sem).size(size)) { drawAtlasIcon(icon, tint) }
}
