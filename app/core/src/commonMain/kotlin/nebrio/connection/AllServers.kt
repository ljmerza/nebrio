package nebrio.connection

import androidx.compose.runtime.Immutable
import nebrio.manage.WordsCommon
import nebrio.model.common.LocalAt
import nebrio.model.common.ServerKey
import nebrio.model.connection.Feature
import nebrio.model.connection.Reachability
import nebrio.model.connection.ServerView
import nebrio.model.device.AllServers
import nebrio.model.device.ServerPart

/** One server's line above a list over all of them; null [says]: it answers and there is nothing to say. */
@Immutable data class ServerSays(val server: ServerKey, val name: String, val standing: ServerPart.Standing, val says: String?)

/**
 * A list over the paired servers: each keeps its rows as last heard, and says how it stands. No row
 * is ever without its server, and nothing is looked up by a session's id alone (TS-32).
 */
object OverServers {
    /** [feature]: what the list needs of a server; [asking]: this list's own question to it is still out. */
    fun standing(v: ServerView, feature: Set<Feature> = emptySet(), asking: Boolean = false): ServerPart.Standing {
        val f = v.picture?.facts?.features
        return when {
            feature.isNotEmpty() && f != null && feature.none { it in f } -> ServerPart.Standing.WithoutThis
            v.live -> if (asking) ServerPart.Standing.Asking else ServerPart.Standing.Answered
            v.reachability == Reachability.Connecting || v.reachability is Reachability.Connected -> ServerPart.Standing.Asking
            else -> ServerPart.Standing.NotAnswering
        }
    }

    fun <T> of(views: List<ServerView>, feature: Set<Feature> = emptySet(), asking: (ServerView) -> Boolean = { false }, rows: (ServerView) -> List<T>): AllServers<T> =
        AllServers(views.map { v -> standing(v, feature, asking(v)).let { st -> ServerPart(v.record.key, v.name, if (st == ServerPart.Standing.WithoutThis) emptyList() else rows(v), st) } })

    /** In the list's words, one line for each server. */
    fun says(all: AllServers<*>, views: List<ServerView>, now: LocalAt): List<ServerSays> = all.parts.map { p ->
        val v = views.firstOrNull { it.record.key == p.server }
        val heard = v?.picture?.let { WordsCommon.ago(it.heardAt, now) }
        ServerSays(p.server, p.serverName, p.standing, when (p.standing) {
            ServerPart.Standing.Answered -> null
            ServerPart.Standing.Asking -> "Asking ${p.serverName}…"
            ServerPart.Standing.NotAnswering -> "Can't reach ${p.serverName}. " + if (heard != null) "This is from $heard." else "Nothing is loaded yet."
            ServerPart.Standing.WithoutThis -> WordsCommon.needsUpdating(p.serverName)
        })
    }
}
