package atlas.desktop

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.platform.Font
import atlas.AtlasFonts
import atlas.AtlasPlatform
import atlas.FontFiles
import atlas.MotionPolicy

/** Loads the families from the files bundled under `atlas/fonts/` ([FontFiles]). The variable fonts get their weight axis set. */
object DesktopFonts : AtlasFonts {
    private fun bytes(name: String): ByteArray =
        DesktopFonts::class.java.getResourceAsStream("/${FontFiles.Folder}$name")?.use { it.readBytes() }
            ?: error("font $name missing from resources")

    private val families by lazy {
        val data = HashMap<String, ByteArray>()
        FontFiles.families { f ->
            val b = data.getOrPut(f.file) { bytes(f.file) }
            val id = f.file.substringBefore('.') + "-" + f.weight.weight
            if (f.variable) Font(id, b, f.weight, variationSettings = FontVariation.Settings(FontVariation.weight(f.weight.weight))) else Font(id, b, f.weight)
        }
    }
    override val mono: FontFamily get() = families.mono
    override val jakarta: FontFamily get() = families.jakarta
    override val atkinson: FontFamily get() = families.atkinson
    override val noto: FontFamily get() = families.noto
}

/**
 * The desktop's motion policy, backed by Compose state so the shared clock reacts at once. The window
 * sets [visible] from its minimised/occluded state; there is no battery to read, so [batteryNearEmpty] stays
 * false unless the app sets it.
 */
class DesktopMotion(lessMotion: Boolean = false) : MotionPolicy {
    override var lessMotion by mutableStateOf(lessMotion)
    override var batteryNearEmpty by mutableStateOf(false)
    override var visible by mutableStateOf(true)
}

/** The desktop's platform: bundled fonts, state-backed motion, no haptics, Escape for Back. */
fun desktopPlatform(motion: MotionPolicy = DesktopMotion()) = AtlasPlatform(fonts = DesktopFonts, motion = motion)
