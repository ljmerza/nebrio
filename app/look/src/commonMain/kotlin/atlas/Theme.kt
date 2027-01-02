package atlas

import androidx.compose.foundation.text.selection.LocalTextSelectionColors
import androidx.compose.foundation.text.selection.TextSelectionColors
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.unit.Dp

internal val LocalColors = staticCompositionLocalOf { AtlasColors(Palette()) }
internal val LocalType = staticCompositionLocalOf { AtlasType.of(AtlasFonts.System, FontChoice.Jakarta) }
internal val LocalStrings = staticCompositionLocalOf<AtlasStrings> {
    error("AtlasStrings missing: wrap the app in AtlasTheme(strings = …)")
}
internal val LocalPlatform = staticCompositionLocalOf { AtlasPlatform() }
internal val LocalClock = staticCompositionLocalOf { AtlasClock(MotionPolicy.Default) }
internal val LocalPointing = staticCompositionLocalOf { Pointing.Touch }

/**
 * What the person points with. The look alone answers it: targets, menus, hover, tooltips, scrollbars and selection
 * follow it, so no screen ever asks which device it is on.
 */
enum class Pointing {
    /** A finger: targets of 48dp, menus as sheets from below, nothing lights under a hover. */
    Touch,
    /** A mouse or a trackpad, with a keyboard: smaller targets (32dp), menus where the pointer pressed, hover, tooltips. */
    Pointer,
}

/** Reads the theme in a piece or a screen. */
object Atlas {
    val colors: AtlasColors @Composable @ReadOnlyComposable get() = LocalColors.current
    val type: AtlasType @Composable @ReadOnlyComposable get() = LocalType.current
    val strings: AtlasStrings @Composable @ReadOnlyComposable get() = LocalStrings.current
    val platform: AtlasPlatform @Composable @ReadOnlyComposable get() = LocalPlatform.current
    val clock: AtlasClock @Composable @ReadOnlyComposable get() = LocalClock.current
    val pointing: Pointing @Composable @ReadOnlyComposable get() = LocalPointing.current
    /** The least target for anything pressable: [Metrics.target] under a finger, [Metrics.pointerTarget] under a pointer. */
    val target: Dp @Composable @ReadOnlyComposable
        get() = if (LocalPointing.current == Pointing.Pointer) Metrics.pointerTarget else Metrics.target
    /** The least target for a small key in a crowded bar, following [pointing] the same way. */
    val smallTarget: Dp @Composable @ReadOnlyComposable
        get() = if (LocalPointing.current == Pointing.Pointer) Metrics.pointerTarget else Metrics.smallTarget
}

/**
 * The root of every app built on this library. Provides colours, type, the app's words, what the
 * platform supplies and the shared clock. Put [AtlasRoot] directly inside it so pop-ups have a layer.
 */
@Composable
fun AtlasTheme(
    strings: AtlasStrings,
    palette: Palette = Palette(),
    font: FontChoice = FontChoice.Jakarta,
    platform: AtlasPlatform = AtlasPlatform(),
    clock: AtlasClock? = null,
    pointing: Pointing = Pointing.Touch,
    content: @Composable () -> Unit,
) {
    val colors = remember(palette) { AtlasColors(palette) }
    val type = remember(platform.fonts, font) { AtlasType.of(platform.fonts, font) }
    val theClock = clock ?: remember(platform.motion) { AtlasClock(platform.motion) }
    val selection = remember(palette) { TextSelectionColors(palette.go, palette.go.copy(alpha = 0.35f)) }
    CompositionLocalProvider(
        LocalColors provides colors,
        LocalType provides type,
        LocalStrings provides strings,
        LocalPlatform provides platform,
        LocalClock provides theClock,
        LocalTextSelectionColors provides selection,
        LocalPointing provides pointing,
        content = content,
    )
}

/** Inside a pop-up every box is solid. */
@Composable
internal fun SolidBoxes(content: @Composable () -> Unit) {
    val c = LocalColors.current
    CompositionLocalProvider(LocalColors provides remember(c) { c.solidified() }, content = content)
}
