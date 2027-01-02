package nebrio.screens.parts

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.staticCompositionLocalOf

/** The device's way of keeping what is shown out of screenshots; does nothing where there is none. */
val LocalKeptHidden = staticCompositionLocalOf<(Boolean) -> Unit> { { } }

/** While [on] and drawn, the screen is kept out of screenshots and the list of recent apps (a sign-in's code or address). */
@Composable
fun KeptHidden(on: Boolean) {
    val set = LocalKeptHidden.current
    DisposableEffect(on) { if (on) set(true); onDispose { if (on) set(false) } }
}
