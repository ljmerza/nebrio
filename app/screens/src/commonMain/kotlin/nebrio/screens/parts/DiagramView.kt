package nebrio.screens.parts

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.CodeBlock
import atlas.CodeKind
import atlas.IconKey
import atlas.LinePicture
import atlas.Metrics
import atlas.PICTURE_PRESSED
import atlas.PictureDash
import atlas.PictureInText
import atlas.PictureInk
import atlas.DiagramMeasure
import atlas.PictureOnPage
import atlas.PicturePart
import atlas.PictureWords
import atlas.Text
import atlas.WholePage
import atlas.Zoom
import atlas.codeStyle
import atlas.rememberPictureMeasure
import kotlin.coroutines.CoroutineContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.isActive
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import nebrio.diagram.DiagramWords
import nebrio.diagram.Diagrams
import nebrio.diagram.Drawing
import nebrio.diagram.Extent
import nebrio.diagram.Figure
import nebrio.diagram.Ink
import nebrio.diagram.Step
import nebrio.diagram.Stroke
import nebrio.diagram.Watch
import nebrio.diagram.WordsDiagram
import nebrio.talk.Block
import nebrio.talk.WordsTalkFrame

// The one place a diagram is drawn at (DESIGN §10.28): the core reads its source and lays it out, the look measures its words
// and draws it. Every reply, plan, side answer and page shows its blocks through `Document.kt`, and that one calls this.

object DiagramTags { const val picture = "diagram-picture"; const val page = "diagram-page"; const val text = "diagram-text" }

/** A diagram drawn, and what is heard in its place. */
internal class Drawn(val picture: LinePicture, val said: String)

/**
 * Draws one diagram after another, away from the thread that draws the app, and keeps the last ones, so that a chat that is
 * scrolled back shows them at once. [now]: a clock that only goes forward, in ms.
 */
internal class DiagramWork(private val now: () -> Long = { System.nanoTime() / 1_000_000 }, private val away: CoroutineContext = Dispatchers.Default) {
    private data class Which(val source: String, val measure: DiagramMeasure)
    private val kept = object : LinkedHashMap<Which, Result<Drawn?>>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Which, Result<Drawn?>>?) = size > KEPT
    }
    private val turn = Mutex()

    /** What came of it before; null: it wasn't tried yet, a null inside: it can't be drawn. */
    fun known(source: String, m: DiagramMeasure): Result<Drawn?>? = synchronized(kept) { kept[Which(source, m)] }

    suspend fun draw(source: String, m: DiagramMeasure): Drawn? = turn.withLock {
        known(source, m)?.let { return@withLock it.getOrNull() }
        val here = currentCoroutineContext()
        // Its time begins with its turn: one that waits for another isn't slow itself.
        // Nor is one whose page isn't shown just now: then there are no frames, and it waits for the next.
        var hidden = 0L
        val watch = Watch({ now() - hidden }) { here.isActive }
        val made = withContext(away) { Diagrams.read(source, watch) }?.let { d ->
            m.lay(d.words.map { it.look() }, { waited -> if (waited > FRAME) hidden += waited }) { !watch.over }?.let { laid ->
                withContext(away) { d.draw(d.words.associateWith { w -> laid.getValue(w.look()).size.let { Extent(it.width / m.density, it.height / m.density) } }, watch)?.let { Drawn(it.picture(laid, m.density), d.spoken) } }
            }
        }
        // Only what was given up because nobody waited for it is tried again.
        if (here.isActive) synchronized(kept) { kept[Which(source, m)] = Result.success(made) }
        made
    }

    private companion object {
        /** As many as a long reply and those around it hold; each is some hundred lines and words. */
        const val KEPT = 24
        /** The longest a page that is shown lets one wait for its next frame, in ms: a second without one is a page nobody sees. */
        const val FRAME = 1_000L
    }
}

internal val LocalDiagrams = staticCompositionLocalOf { DiagramWork() }

/** A Mermaid diagram: drawn once its fence is closed; until then, and where it can't be drawn, as its text. A press opens it large. */
@Composable
internal fun DiagramView(b: Block.Diagram, a: MdActions) {
    val measure = rememberPictureMeasure(); val work = LocalDiagrams.current
    var large by remember { mutableStateOf(false) }
    key(b.text, measure, b.complete) {
        var tried by remember { mutableStateOf(if (b.complete) work.known(b.text, measure) else null) }
        if (b.complete && tried == null) LaunchedEffect(Unit) { tried = Result.success(work.draw(b.text, measure)) }
        val drawn = tried?.getOrNull()
        val c = Atlas.colors
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (drawn != null) PictureInText(drawn.picture, drawn.said, WordsDiagram.large, { large = true }, Modifier.testTag(DiagramTags.picture))
            else {
                val how = if (!b.complete) WordsTalkFrame.writing else if (tried != null) WordsDiagram.shownAsText else null
                Text(listOfNotNull(WordsDiagram.diagram, how).joinToString(" · "), style = Atlas.type.body, color = c.quiet)
                CodeBlock(b.text.ifEmpty { " " })
            }
            if (b.complete) Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                if (drawn == null) IconKey(AtlasIcon.External, { large = true }, label = WordsDiagram.large, small = true, bare = true, iconSize = 16.dp, tint = c.second)
                a.copyText?.let { copy -> IconKey(AtlasIcon.Copy, { copy(b.text) }, label = WordsDiagram.copy, small = true, bare = true, iconSize = 16.dp, tint = c.second) }
            }
        }
        DiagramPage(large, { large = false }, b.text, drawn, a.copyText)
    }
}

/** A diagram on a page of its own: large, or as its text. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DiagramPage(open: Boolean, onClose: () -> Unit, source: String, drawn: Drawn?, copy: ((String) -> Unit)?) {
    var asText by remember(open) { mutableStateOf(false) }
    var zoom by remember { mutableStateOf<Zoom?>(null) }
    val picture = drawn?.takeIf { !asText }
    WholePage(open, WordsDiagram.diagram, onClose, keys = {
        val z = zoom
        if (picture != null && z != null) {
            IconKey(AtlasIcon.Plus, { z.by(PICTURE_PRESSED) }, label = WordsDiagram.nearer)
            IconKey(AtlasIcon.Image, { z.whole() }, label = WordsDiagram.whole, enabled = z.scale > 1f)
        }
    }) {
        Box(Modifier.weight(1f).fillMaxWidth().testTag(DiagramTags.page)) {
            if (picture != null) PictureOnPage(picture.picture, picture.said, { zoom = it })
            else Box(Modifier.fillMaxSize().testTag(DiagramTags.text).verticalScroll(rememberScrollState()).horizontalScroll(rememberScrollState()).padding(Metrics.screenEdge)) { atlas.MarkToCopy { Text(source, style = codeStyle(CodeKind.Source), softWrap = false) } }
        }
        FlowRow(Modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (drawn != null) Button(if (asText) WordsDiagram.asDiagram else WordsDiagram.asText, { asText = !asText }, kind = ButtonKind.Quiet)
            if (copy != null) Button(WordsTalkFrame.menuCopy, { copy(source) }, kind = ButtonKind.Quiet, icon = AtlasIcon.Copy)
        }
    }
}

// ---- from the core's lines and words to the look's

private fun DiagramWords.look() = PictureWords(text, when (type) { DiagramWords.Type.Plain -> PictureWords.Kind.Plain; DiagramWords.Type.Strong -> PictureWords.Kind.Strong; DiagramWords.Type.Code -> PictureWords.Kind.Code }, most, middle)

private fun Ink.look() = when (this) {
    Ink.Ground -> PictureInk.Ground; Ink.Box -> PictureInk.Box; Ink.Part -> PictureInk.Part; Ink.Line -> PictureInk.Line; Ink.Faint -> PictureInk.Faint
    Ink.Words -> PictureInk.Words; Ink.Quiet -> PictureInk.Quiet; Ink.Main -> PictureInk.Main
}

private fun List<Step>.path(d: Float) = Path().also { p ->
    for (s in this) when (s) {
        is Step.To -> p.moveTo(s.x * d, s.y * d)
        is Step.Line -> p.lineTo(s.x * d, s.y * d)
        is Step.Curve -> p.cubicTo(s.x1 * d, s.y1 * d, s.x2 * d, s.y2 * d, s.x * d, s.y * d)
        Step.Close -> p.close()
    }
}

private fun Drawing.picture(laid: Map<PictureWords, TextLayoutResult>, d: Float) = LinePicture(width * d, height * d, figures.map { f ->
    when (f) {
        is Figure.Outline -> PicturePart.Outline(f.steps.path(d), f.fill?.look(), f.line?.look(), f.wide * d,
            when (f.stroke) { Stroke.Solid -> PictureDash.Solid; Stroke.Dashed -> PictureDash.Dashed; Stroke.Dotted -> PictureDash.Dotted }, f.series)
        is Figure.Trace -> PicturePart.Trace(f.steps.path(d), f.wide * d, f.series)
        is Figure.Written -> PicturePart.Written(laid.getValue(f.words.look()), Offset(f.x * d, f.y * d), f.ink.look())
    }
})
