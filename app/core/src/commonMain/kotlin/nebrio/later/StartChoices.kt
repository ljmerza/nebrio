package nebrio.later

import nebrio.isolated.IsolatedReach
import nebrio.isolated.IsolatedStart
import nebrio.isolated.WordsIsolated
import nebrio.manage.WordsCommon
import nebrio.model.accounts.Caution
import nebrio.model.connection.ServerPicture
import nebrio.model.schedules.ScheduleWhat
import nebrio.model.sealed.SealedLess
import nebrio.model.sealed.SealedRunMore
import nebrio.talk.Visible

/**
 * What was chosen for a session that starts later, each choice in words, so that nothing is set or left waiting
 * unseen: everything the new-session sheet sends goes with the schedule ([nebrio.talk.StartSheet.forLater]), and is said here.
 * Pure. An ordinary choice left alone isn't said.
 */
object StartChoices {
    fun words(w: ScheduleWhat.Start, p: ServerPicture?): List<String> = buildList {
        w.providerId?.takeIf { it != "subscription" }?.let { id -> add("Provider: " + Visible.line(p?.providers?.firstOrNull { it.id.value == id }?.name ?: id)) }
        w.runsOn?.let { id -> add(if (id == nebrio.model.accounts.ISOLATED_SIGN_IN) "Runs on their own sign-in" else nebrio.manage.WordsRunsOn.on(Visible.line(p?.runsOn?.entries?.firstOrNull { it.entryId == id }?.name ?: id))) }
        w.model?.let { add("Model: " + Visible.line(it)) }
        w.effort?.let { add("Effort: " + Visible.line(nebrio.home.WordsHome.effortShort(it))) }
        add(nebrio.talk.Words.caution(w.caution).takeIf { w.caution != Caution.Unknown } ?: nebrio.home.WordsHome.newer)
        w.sealed?.let { addAll(isolated(it, (w.providerId == null || w.providerId == "subscription") && (w.runsOn == null || w.runsOn == nebrio.model.accounts.ISOLATED_SIGN_IN), p)) }
    }

    private fun isolated(s: ScheduleWhat.Start.Sealed, subscription: Boolean, p: ServerPicture?): List<String> = buildList {
        val choices = p?.isolatedChoices; val m = s.more; val l = s.less
        add(WordsIsolated.session)
        if (s.notAllKnown || !IsolatedStart.known(s)) add("A newer app can show all that was chosen for it")
        m?.presetId?.let { id -> add(choices?.presets?.firstOrNull { it.presetId == id }?.let { WordsIsolated.preset(it.name) }?.replaceFirstChar(Char::uppercase) ?: "Its preset was removed") }
        add("May reach " + when (IsolatedStart.reach(s)) {
            IsolatedReach.Internet -> "the internet"; IsolatedReach.HomeNetwork -> "the internet and your home network"; IsolatedReach.NoInternet -> "nothing but the agent's maker"
            IsolatedReach.Places -> "only " + (l?.places?.let { x -> x.lists.map { id -> choices?.lists?.firstOrNull { it.listId == id }?.let { "“${Visible.line(it.name)}”" } ?: "a list that was removed" } + x.names.map(IsolatedStart::shown) }.orEmpty().joinToString(", ").ifEmpty { "nothing" })
            null -> "less than the default"
        })
        if (s.onCopy) add("Works on a copy")
        when (l?.clean) { SealedLess.Clean.OwnLeftOut -> add("Starts without your own instructions"); SealedLess.Clean.ProjectLeftOutToo -> add("Starts without your instructions and the project's"); else -> Unit }
        l?.tools?.let { t -> add(if (t.isEmpty()) "No MCP servers" else "MCP servers: " + t.joinToString(", ", transform = Visible::line)) }
        if (s.readFolders.isNotEmpty()) add("May read: " + s.readFolders.joinToString(", ", transform = Visible::line))
        if (s.writeFolders.isNotEmpty()) add("May change: " + s.writeFolders.joinToString(", ", transform = Visible::line))
        m?.minutes?.let { add("Time limit: " + WordsCommon.duration(it * 60L)) }
        WordsIsolated.finish(m?.finish)?.let(::add)
        if (m?.browser == true) add("Has a browser of its own")
        m?.image?.let { add(WordsIsolated.imageOf(it)) }
        // TS-88: also before one that nobody is there to see start.
        if (p != null) add(WordsIsolated.signIn(if (subscription) SealedRunMore.SignIn.Box else SealedRunMore.SignIn.KeyOutside))
    }
}
