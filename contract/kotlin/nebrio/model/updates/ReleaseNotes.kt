/** What's new in a version, readable before updating (PROTOCOL.md §10.6). */
package nebrio.model.updates

import androidx.compose.runtime.Immutable
import nebrio.model.common.At

/** [markdown] is shown as text; links are followed only when the person taps them. */
@Immutable
data class ReleaseNote(val version: String, val at: At?, val markdown: String, val cut: Boolean)

@Immutable
data class ReleaseNotes(val notes: List<ReleaseNote>, val readAt: At, val unavailable: String?)
