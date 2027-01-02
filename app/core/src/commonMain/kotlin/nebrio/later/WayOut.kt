package nebrio.later

import nebrio.model.common.AgentKind
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey

/** What the person can do at once about a refusal of something set for later: the agent's providers, or its own questions. */
enum class WayOut {
    Providers, OwnQuestions;
    companion object {
        /** null: nothing here helps, or the sentence says it all. */
        fun of(r: Refusal): WayOut? = when {
            r.cause == Refusal.Cause.WouldAsk && r.wouldAsk == "own_questions" -> OwnQuestions
            r.cause == Refusal.Cause.WouldAsk && r.wouldAsk == "confirmation" -> Providers
            r.cause == Refusal.Cause.FeatureOff && (r.field == "what.providerId" || r.field == "what.runsOn") -> Providers
            else -> null
        }
    }
}

/** Opens a [WayOut] for [agent] on [server]. */
fun interface OpensWayOut { fun open(way: WayOut, server: ServerKey, agent: AgentKind) }
