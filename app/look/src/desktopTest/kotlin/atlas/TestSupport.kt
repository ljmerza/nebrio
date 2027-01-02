package atlas

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.ImageComposeScene
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import atlas.desktop.DesktopFonts
import org.jetbrains.skia.EncodedImageFormat
import java.io.File

/** A no and a yes side by side, as the screens lay out every answer (`parts/Answers.kt`). */
@Composable
fun NoAndYes(yes: String, no: String, onYes: () -> Unit = {}, onNo: () -> Unit = {}, modifier: Modifier = Modifier) =
    AnswerRow(modifier, no = { Button(no, onNo, kind = ButtonKind.Danger, icon = AtlasIcon.Close) }, yes = { Button(yes, onYes, kind = ButtonKind.Main, icon = AtlasIcon.Check) })

/** The app's words, as an app would fill them in. Here in English, for the tests and the gallery. */
object EnglishStrings : AtlasStrings {
    val iconWords = mapOf(
        AtlasIcon.Back to "Back", AtlasIcon.Forward to "Forward", AtlasIcon.ArrowUp to "Move up", AtlasIcon.ArrowDown to "Move down",
        AtlasIcon.Close to "Close", AtlasIcon.ChevronEnd to "Open", AtlasIcon.ChevronDown to "Choose", AtlasIcon.CaretDown to "Fold",
        AtlasIcon.CaretEnd to "Unfold", AtlasIcon.Plus to "New", AtlasIcon.Check to "Done", AtlasIcon.Search to "Search",
        AtlasIcon.Sort to "Sort", AtlasIcon.Filter to "Filter", AtlasIcon.Gauge to "Usage", AtlasIcon.Tree to "Agents", AtlasIcon.Tokens to "Tokens", AtlasIcon.Tool to "Tool calls", AtlasIcon.Clock to "Ended",
        AtlasIcon.Timer to "Duration", AtlasIcon.Calendar to "Scheduled", AtlasIcon.Shield to "Isolated",
        AtlasIcon.ModeHand to "Manual", AtlasIcon.ModePencil to "Accept edits", AtlasIcon.ModePlan to "Plan", AtlasIcon.ModeBolt to "Auto", AtlasIcon.ModePadlock to "Don't ask",
        AtlasIcon.ModeEye to "Read only", AtlasIcon.ModeShieldOff to "Bypass permissions", AtlasIcon.ModeUnknown to "Unknown permission mode", AtlasIcon.Isolated to "Isolated session", AtlasIcon.Edit to "Edit",
        AtlasIcon.ListBullets to "Plan", AtlasIcon.Sizes to "Model", AtlasIcon.Rack to "MCP servers", AtlasIcon.Stop to "Stop",
        AtlasIcon.Restart to "Restart", AtlasIcon.Trash to "Remove", AtlasIcon.Computer to "Server", AtlasIcon.Attach to "Attach",
        AtlasIcon.Mic to "Speak", AtlasIcon.Image to "Pictures", AtlasIcon.Camera to "Take a photo", AtlasIcon.File to "File",
        AtlasIcon.Folder to "Project", AtlasIcon.Place to "Where it works", AtlasIcon.Begin to "Start", AtlasIcon.Terminal to "Terminal", AtlasIcon.Branch to "Branch", AtlasIcon.Link to "Linked",
        AtlasIcon.Unlinked to "Not connected", AtlasIcon.Eye to "Show", AtlasIcon.EyeOff to "Hide", AtlasIcon.Bell to "Notifications",
        AtlasIcon.Info to "Information", AtlasIcon.Warning to "Warning", AtlasIcon.Error to "Error", AtlasIcon.More to "More",
        AtlasIcon.Copy to "Copy", AtlasIcon.Sliders to "Settings", AtlasIcon.Download to "Download", AtlasIcon.External to "Open in another app",
    )
    override fun icon(icon: AtlasIcon) = iconWords.getValue(icon)
    override fun mark(mark: Mark) = when (mark) {
        Mark.Working -> "Working"; Mark.YoursNow -> "Needs input"; Mark.Resting -> "Completed"; Mark.Refused -> "Denied"
        Mark.Linked -> "Linked"; Mark.Looking -> "Looking"; Mark.Off -> "Off"; Mark.NotPaired -> "Not paired"
    }
    override fun tag(state: WorkState) = when (state) {
        WorkState.Run -> "WORKING"; WorkState.Ask -> "NEEDS INPUT"; WorkState.Review -> "READY FOR REVIEW"; WorkState.Stopped -> "STOPPED"; WorkState.Idle -> "COMPLETED"; WorkState.Wait -> "ON HOLD"
        WorkState.End -> "COMPLETED"; WorkState.Err -> "FAILED"; WorkState.Off -> "OFF"
    }
    override fun tagShort(state: WorkState) = when (state) { WorkState.Ask -> "INPUT"; WorkState.Review -> "REVIEW"; WorkState.Idle, WorkState.End -> "DONE"; else -> tag(state) }
    override fun state(state: WorkState) = when (state) {
        WorkState.Run -> "Working"; WorkState.Ask -> "Needs input"; WorkState.Review -> "Ready for review"; WorkState.Stopped -> "Stopped"; WorkState.Idle -> "Completed"; WorkState.Wait -> "On hold"
        WorkState.End -> "Ended"; WorkState.Err -> "Error"; WorkState.Off -> "Offline"
    }
    override fun noteTag(kind: NoteKind) = when (kind) { NoteKind.Info -> "NOTE"; NoteKind.Warning -> "WARNING"; NoteKind.Error -> "FAILED" }
    override fun noteKind(kind: NoteKind) = when (kind) { NoteKind.Info -> "Information"; NoteKind.Warning -> "Warning"; NoteKind.Error -> "Error" }
    override val close = "Close"
    override val back = "Back"
    override val showSecret = "Show"
    override val hideSecret = "Hide"
    override val clearSearch = "Clear search"
    override val busy = "Busy"
    override val unread = "Unread"
    override val folded = "Folded"
    override val unfolded = "Open"
    override val moreBeyond = "More beyond the edge"
    override fun meter(label: String, usedPercent: Int, timePercent: Int?, spent: Boolean) = buildString {
        append(label).append(": ")
        append(if (spent) "spent" else "$usedPercent percent used")
        if (timePercent != null) append(", $timePercent percent of the time gone")
    }
}

/** Everything a test needs around a piece: theme, words, fonts, text scale, direction, width. */
@Composable
fun Themed(
    font: FontChoice = FontChoice.Jakarta,
    fontScale: Float = 1f,
    rtl: Boolean = false,
    motion: MotionPolicy = MotionPolicy.Still,
    clock: AtlasClock? = null,
    platform: AtlasPlatform = AtlasPlatform(fonts = DesktopFonts, motion = motion),
    pointing: Pointing = Pointing.Touch,
    palette: Palette = Palette.Dark,
    content: @Composable () -> Unit,
) {
    val d = LocalDensity.current
    CompositionLocalProvider(
        LocalDensity provides Density(d.density, fontScale),
        LocalLayoutDirection provides if (rtl) LayoutDirection.Rtl else LayoutDirection.Ltr,
    ) {
        AtlasTheme(EnglishStrings, palette = palette, font = font, platform = platform, clock = clock, pointing = pointing) {
            AtlasRoot { content() }
        }
    }
}

val galleryDir: File by lazy {
    File(System.getProperty("atlas.gallery") ?: "gallery").also { it.mkdirs() }
}

/**
 * The scene's effects run here, on the thread that renders, as an app's run on its UI thread. (The scene's own default,
 * Unconfined, resumes an effect after `delay` on the timer's thread, which then changes the tree while this one draws it.)
 */
private class Here : kotlinx.coroutines.CoroutineDispatcher() {
    private val queue = java.util.concurrent.LinkedBlockingQueue<Runnable>()
    override fun dispatch(context: kotlin.coroutines.CoroutineContext, block: Runnable) { queue.add(block) }
    /** Runs what is waiting, and what short delays (a pop-up's one millisecond) bring within a moment. */
    fun settle() {
        val until = System.nanoTime() + 30_000_000
        while (true) {
            val left = until - System.nanoTime()
            val next = if (left > 0) queue.poll(left, java.util.concurrent.TimeUnit.NANOSECONDS) else queue.poll()
            (next ?: return).run()
        }
    }
}

/**
 * Draws [content] at [widthDp] wide to a PNG. With [heightDp] null the image is as tall as the content.
 * Renders a few frames so pieces that settle on the clock (pop-ups opening) are drawn settled.
 */
fun renderPng(
    name: String,
    widthDp: Int = 360,
    heightDp: Int? = null,
    density: Float = 1f,
    font: FontChoice = FontChoice.Jakarta,
    fontScale: Float = 1f,
    rtl: Boolean = false,
    pointing: Pointing = Pointing.Touch,
    palette: Palette = Palette.Dark,
    content: @Composable () -> Unit,
): File {
    val here = Here()
    var measured = 0
    val h = heightDp ?: run {
        val probe = ImageComposeScene((widthDp * density).toInt(), (8000 * density).toInt(), Density(density), here) {
            Themed(font, fontScale, rtl, pointing = pointing, palette = palette) {
                Column(Modifier.width(widthDp.dp).wrapContentHeight().onGloballyPositioned { measured = it.size.height }) { content() }
            }
        }
        probe.render(0); here.settle(); probe.render(50_000_000); here.settle(); probe.close()
        (measured / density).toInt().coerceAtLeast(1)
    }
    val scene = ImageComposeScene((widthDp * density).toInt(), (h * density).toInt(), Density(density), here) {
        Themed(font, fontScale, rtl, pointing = pointing, palette = palette) { Column(Modifier.fillMaxWidth()) { content() } }
    }
    scene.render(0)
    here.settle()
    scene.render(50_000_000)
    here.settle()
    val img = scene.render(400_000_000)
    scene.close()
    val f = File(galleryDir, "$name.png")
    f.writeBytes(img.encodeToData(EncodedImageFormat.PNG)!!.bytes)
    return f
}
