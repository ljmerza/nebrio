@file:Suppress("DEPRECATION")

package nebrio.phone.uitest

import androidx.compose.ui.test.junit4.ComposeTestRule

/** Compose's first test rule, by the same name, in one place: why is in the screens' `uitest/Runners.kt`. */
fun createEmptyComposeRule(): ComposeTestRule = androidx.compose.ui.test.junit4.createEmptyComposeRule()
