@file:OptIn(ExperimentalTestApi::class)
@file:Suppress("DEPRECATION")

package atlas.uitest

import androidx.compose.ui.geometry.Size
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.DesktopComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SkikoComposeUiTest
import androidx.compose.ui.unit.Density
import kotlin.time.Duration

/*
 * Compose's first test runners, by the same names, in one place. Compose 1.12 marks them deprecated in favour of its
 * `v2` runners, which queue coroutines (StandardTestDispatcher) where these run them at once. These tests were written
 * and their waits placed for running at once; moving every one of them to the queued runners is a piece of work of its
 * own. Until then the deprecation is answered here, once, and nowhere else is it hidden.
 */

fun runComposeUiTest(testTimeout: Duration? = null, block: suspend ComposeUiTest.() -> Unit) =
    if (testTimeout == null) androidx.compose.ui.test.runComposeUiTest(block = block)
    else androidx.compose.ui.test.runComposeUiTest(testTimeout = testTimeout, block = block)

fun runSkikoComposeUiTest(size: Size? = null, density: Density? = null, block: suspend SkikoComposeUiTest.() -> Unit) = when {
    size == null && density == null -> androidx.compose.ui.test.runSkikoComposeUiTest(block = block)
    density == null -> androidx.compose.ui.test.runSkikoComposeUiTest(size = size!!, block = block)
    size == null -> androidx.compose.ui.test.runSkikoComposeUiTest(density = density, block = block)
    else -> androidx.compose.ui.test.runSkikoComposeUiTest(size = size, density = density, block = block)
}

fun runDesktopComposeUiTest(width: Int? = null, height: Int? = null, block: suspend DesktopComposeUiTest.() -> Unit) =
    if (width == null || height == null) androidx.compose.ui.test.runDesktopComposeUiTest(block = block)
    else androidx.compose.ui.test.runDesktopComposeUiTest(width = width, height = height, block = block)
