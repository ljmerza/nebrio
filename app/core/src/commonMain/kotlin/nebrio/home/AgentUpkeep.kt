package nebrio.home

import nebrio.manage.WordsCommon
import nebrio.model.accounts.AgentUpdateState
import nebrio.model.accounts.KeptCurrent
import nebrio.model.common.AgentKind
import nebrio.model.common.LocalAt
import nebrio.model.connection.ServerView
import java.time.ZoneId

/**
 * What the person is told of keeping the agents current (PROTOCOL §6.11), each once: a version the switch gave up on after its one
 * failure, and an update that found no quiet moment. [key] names the matter, so the next version is news again.
 */
data class UpkeepNews(val program: KeptCurrent, val key: String, val title: String, val lines: List<String>)

object AgentUpkeep {
    fun of(v: ServerView, zone: ZoneId): List<UpkeepNews> {
        val p = v.picture ?: return emptyList()
        val all = p.agents.values.sortedBy { it.agent.ordinal }.mapNotNull { a ->
            when (a.agent) { AgentKind.ClaudeCode -> KeptCurrent.ClaudeCode; AgentKind.Codex -> KeptCurrent.Codex; AgentKind.Unknown -> null }?.let { Triple(it, a.version, a.update) }
        } + p.companions.orEmpty().filter { it.program == KeptCurrent.Copilot.wire }.map { Triple(KeptCurrent.Copilot, it.version, it.update) }
        return all.mapNotNull { (program, version, update) -> news(v, program, version, update, zone) }
    }

    private fun news(v: ServerView, program: KeptCurrent, version: String?, u: AgentUpdateState, zone: ZoneId): UpkeepNews? {
        val name = WordsUpkeepNews.program(program)
        u.gaveUpOn?.let { to ->
            // Only a failure by the switch is the one that was given up on; what a tap came to stood before the person's eyes.
            val says = u.history.firstOrNull { it.result == "failed" && it.how == "switch" }?.says
            return UpkeepNews(program, "upkeep|${program.wire}|gave-up|$to", WordsUpkeepNews.gaveUpTitle(name, v.name), listOf(WordsUpkeepNews.gaveUp(to, version, says)))
        }
        val told = u.waiting?.toldAt ?: return null
        val since: LocalAt = localOf(u.waiting.since, v.picture!!.clock.millis)
        return UpkeepNews(program, "upkeep|${program.wire}|no-moment|$told", WordsUpkeepNews.noMomentTitle(name, v.name), listOf(WordsUpkeepNews.noMoment(WordsHome.day(since, zone))))
    }
}

object WordsUpkeepNews {
    fun program(p: KeptCurrent): String = when (p) {
        KeptCurrent.ClaudeCode -> WordsCommon.agent(AgentKind.ClaudeCode)
        KeptCurrent.Codex -> WordsCommon.agent(AgentKind.Codex)
        KeptCurrent.Copilot -> "Copilot CLI"
        KeptCurrent.Unknown -> "Another program"
    }
    fun gaveUpTitle(program: String, server: String) = "$program on $server wasn't updated"
    /** [says]: the updater's own words, kept apart from the app's. */
    fun gaveUp(to: String, stays: String?, says: String?) =
        "Updating to $to failed${stays?.let { ", so $it stays installed" } ?: ""}. The next version is tried automatically." + (says?.takeIf { it.isNotBlank() }?.let { " Its updater says: “$it”" } ?: "")
    fun noMomentTitle(program: String, server: String) = "$program on $server can be updated"
    fun noMoment(since: String) = "You can update now: running sessions keep the version they started with. The automatic update waits until no session is working, which hasn't happened since $since."
}
