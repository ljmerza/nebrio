package nebrio.screens.parts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** How much of the window's foot is taken by something that must stay in sight, as the box a person writes in; nought where nothing is. */
internal val LocalFootTaken = compositionLocalOf<MutableState<Dp>?> { null }

/** This piece stands at the window's foot and is not to be covered: what passes over the page keeps above it for as long as it is there. */
@Composable
internal fun Modifier.takesTheFoot(): Modifier {
    val taken = LocalFootTaken.current ?: return this
    val density = LocalDensity.current
    DisposableEffect(taken) { onDispose { taken.value = 0.dp } }
    return onSizeChanged { taken.value = with(density) { it.height.toDp() } }
}
