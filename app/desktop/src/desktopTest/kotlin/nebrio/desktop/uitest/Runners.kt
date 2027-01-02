@file:OptIn(ExperimentalTestApi::class)
@file:Suppress("DEPRECATION")

package nebrio.desktop.uitest

import androidx.compose.ui.geometry.Size
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SkikoComposeUiTest
import androidx.compose.ui.unit.Density

/** Compose's first test runner, by the same name, in one place: why is in the screens' `uitest/Runners.kt`. */
fun runSkikoComposeUiTest(size: Size, density: Density, block: suspend SkikoComposeUiTest.() -> Unit) =
    androidx.compose.ui.test.runSkikoComposeUiTest(size = size, density = density, block = block)
