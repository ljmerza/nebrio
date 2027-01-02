/** What Home offers to the other pieces. Implemented by [Navigator] and [Notes]. */
package nebrio.home

import nebrio.platform.*
import kotlinx.coroutines.flow.StateFlow
import nebrio.model.device.LastScreen

/** Where the app is, and the way there. Everyone moves through it. */
interface Whereabouts {
    val now: StateFlow<LastScreen.Screen>
    fun open(screen: LastScreen.Screen)
    fun back(): Boolean
}

/** The short notes that pass by at the bottom, and a problem with one thing to do about it. */
interface PassingNotes {
    fun say(words: String)
    fun offer(words: String, action: String, then: () -> Unit)
}

/**
 * The person's notification choices, kept once (in `home.json`) and used by [Alerts]. The app settings screen
 * shows and changes them through this; it asks first before questions are turned off.
 */
interface NotificationChoices {
    val prefs: StateFlow<nebrio.model.device.NotificationPrefs>
    fun set(prefs: nebrio.model.device.NotificationPrefs)
}

/**
 * What the person has seen of a session's replies on this device (the unread mark). The session's part says what its screen
 * showed at the end of its chat; it is kept with its own counting point, in `home.json` (one place keeps it).
 */
fun interface ReadMarks {
    fun shown(server: nebrio.model.common.ServerKey, session: nebrio.model.common.SessionId, upTo: nebrio.model.common.At)
}
