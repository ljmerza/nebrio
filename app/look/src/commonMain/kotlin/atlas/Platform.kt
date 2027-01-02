package atlas

import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight

/** Which family the words are in. Code, commands, paths and the terminal are always [AtlasFonts.mono]. */
enum class FontChoice { Jakarta, Atkinson, Noto }

/**
 * One face of a family: its file in the look's `atlas/fonts/` folder, the weight it is drawn at, and whether the file is
 * variable (one file for every weight: its weight axis is set to [weight]).
 */
data class FontFace(val file: String, val weight: FontWeight, val variable: Boolean)

/**
 * The look's families as files: the three for words, and the one for code, read the same by every platform (the desktop from its resources, Android from its
 * assets): each platform turns a [FontFace] into its own `Font`, and nothing else about the fonts is decided twice.
 */
object FontFiles {
    /** The folder the files are in, among a platform's resources or assets. */
    const val Folder = "atlas/fonts/"
    val mono: List<FontFace> = pair("cascadia_mono_regular.ttf", "cascadia_mono_bold.ttf")
    val jakarta: List<FontFace> = variable("plus_jakarta_sans.ttf")
    val atkinson: List<FontFace> = variable("atkinson_hyperlegible_next.ttf")
    val noto: List<FontFace> = pair("noto_sans_regular.ttf", "noto_sans_bold.ttf")
    /** Every file named above, once. */
    val all: List<String> get() = (mono + jakarta + atkinson + noto).map { it.file }.distinct()

    private fun variable(file: String) = listOf(FontFace(file, FontWeight.Normal, true), FontFace(file, FontWeight.Bold, true))

    /** A file for each weight. */
    private fun pair(plain: String, bold: String) = listOf(FontFace(plain, FontWeight.Normal, false), FontFace(bold, FontWeight.Bold, false))

    /** The families, each face made by [font]. */
    fun families(font: (FontFace) -> Font): AtlasFonts = object : AtlasFonts {
        override val mono = FontFamily(FontFiles.mono.map(font))
        override val jakarta = FontFamily(FontFiles.jakarta.map(font))
        override val atkinson = FontFamily(FontFiles.atkinson.map(font))
        override val noto = FontFamily(FontFiles.noto.map(font))
    }
}

/** Supplied by the platform: the families, loaded from the files in `fonts/` ([FontFiles]). */
interface AtlasFonts {
    /** Cascadia Mono, regular and bold. */
    val mono: FontFamily
    /** Plus Jakarta Sans, regular and bold. */
    val jakarta: FontFamily
    /** Atkinson Hyperlegible Next, regular and bold. */
    val atkinson: FontFamily
    /** Noto Sans, regular and bold. */
    val noto: FontFamily

    fun family(choice: FontChoice): FontFamily = when (choice) {
        FontChoice.Jakarta -> jakarta
        FontChoice.Atkinson -> atkinson
        FontChoice.Noto -> noto
    }

    companion object {
        /** Falls back to the system's own families; for code that runs before fonts are loaded. */
        val System: AtlasFonts = object : AtlasFonts {
            override val mono = FontFamily.Monospace
            override val jakarta = FontFamily.SansSerif
            override val atkinson = FontFamily.SansSerif
            override val noto = FontFamily.SansSerif
        }
    }
}

/**
 * What the platform knows about motion. Read on every frame request, so an implementation may
 * back these with Compose state to have the clock react at once.
 */
interface MotionPolicy {
    /** The person asked for less motion. */
    val lessMotion: Boolean
    /** The battery is low: marks that move by themselves stand still. */
    val batteryNearEmpty: Boolean
    /** The app can be seen at all. */
    val visible: Boolean

    companion object {
        val Default: MotionPolicy = object : MotionPolicy {
            override val lessMotion = false
            override val batteryNearEmpty = false
            override val visible = true
        }
        val Still: MotionPolicy = object : MotionPolicy {
            override val lessMotion = true
            override val batteryNearEmpty = false
            override val visible = true
        }
    }
}

enum class HapticKind { Press, LongPress, Confirm, Refuse }

/** A small buzz for a press; the desktop does nothing. */
fun interface Haptics {
    fun perform(kind: HapticKind)

    companion object {
        val None = Haptics { }
    }
}

/**
 * The platform's Back (Android's system back). A pop-up registers while it is open; the most recent
 * registration wins. Escape is handled by the library itself from key events.
 */
interface BackDispatcher {
    /** Returns a handle that removes the registration. */
    fun register(onBack: () -> Unit): AutoCloseable

    companion object {
        val None: BackDispatcher = object : BackDispatcher {
            override fun register(onBack: () -> Unit) = AutoCloseable { }
        }
    }
}

/** Everything a platform supplies, in one place. */
class AtlasPlatform(
    val fonts: AtlasFonts = AtlasFonts.System,
    val motion: MotionPolicy = MotionPolicy.Default,
    val haptics: Haptics = Haptics.None,
    val back: BackDispatcher = BackDispatcher.None,
)
