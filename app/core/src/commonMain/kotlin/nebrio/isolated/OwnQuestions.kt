package nebrio.isolated

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.manage.Doing
import nebrio.manage.Press
import nebrio.manage.ScreenMind
import nebrio.manage.ServerLink
import nebrio.manage.WordsCommon
import nebrio.manage.act
import nebrio.manage.local
import nebrio.manage.viewOrNull
import nebrio.model.common.AgentKind
import nebrio.model.common.LocalAt
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.connection.ServerPicture
import nebrio.model.connection.ServerView
import nebrio.model.sealed.OwnAnswers
import nebrio.model.sealed.OwnQuestion
import nebrio.model.sealed.OwnQuestionAsked
import nebrio.model.sealed.StartedBy
import nebrio.model.sealed.Withdraw
import nebrio.model.wire.DoneResult
import nebrio.model.wire.GiveOwnAnswer
import nebrio.model.wire.TakeBackOwnAnswer
import nebrio.platform.Ticker
import nebrio.talk.Offer
import nebrio.talk.Visible
import nebrio.window.OwnerMind
import java.time.ZoneId

/** An agent asks a few things before it first works on a computer. They stand here in its own words, whole; these are the words around them: what an answer holds for, and how to take it back. */
object WordsOwnQuestions {
    const val title = "Before the first isolated session"
    fun says(agent: AgentKind) = "${WordsCommon.agent(agent)} asks this once. Your answer applies only to isolated sessions, and you can undo it."
    const val pageTitle = "Your answers for isolated sessions"
    const val pageSays = "Applies only to isolated sessions. Running ones keep what they started with."
    fun place(n: Int, of: Int) = "$n of $of"
    const val goOnWithLook = "Use this theme"
    const val worksUnasked = "Allow bypassing permissions"
    const val yes = "Continue"
    const val notNow = "Not now"
    const val ownerTitle = "Bypass permissions in isolated sessions?"
    const val pickLook = "Choose a theme first."
    const val newer = "Only a newer app can show this question. Update this one to answer it."
    const val changed = "Nothing was sent: the agent's question has changed. Read it again."
    const val gone = "The agent no longer asks this."
    const val given = "Answer sent."
    const val allAnswered = "All questions are answered."
    const val asksItself = "It asks nothing beforehand. Anything else is asked in the session's terminal."
    const val answerFirst = "The agent has a question for you before its first isolated session."
    const val answerThem = "Read and answer"
    const val cantAnswerHere = "The agent asks something only a newer app can show. Update this one to start isolated sessions."
    const val notAnswered = "No answer yet"
    const val askAnew = "Ask again"
    const val takenBack = "Undone. It asks before the next isolated session."
    const val folders = "Folders you trust in isolated sessions"
    const val allFolders = "Ask again for all folders"
    fun moreFolders(n: Int) = "${WordsCommon.plural(n.toLong(), "more folder")} not shown here."
    const val said = "Yes"
    fun by(b: StartedBy, at: String) = when (b) { is StartedBy.Device -> "On ${Visible.line(b.deviceName)}, $at"; StartedBy.Computer -> "At the computer, $at"; else -> at }
    fun question(q: OwnQuestion) = when (q) { OwnQuestion.Welcome -> "Theme"; OwnQuestion.WorksUnasked -> "Bypass permissions"; OwnQuestion.Unknown -> nebrio.home.WordsHome.newer }
}

/** Pure: what stands between an agent and its first isolated session on a server. */
object OwnQuestions {
    /** null: an agent the server says nothing of; then the agent asks in its own terminal. */
    fun of(p: ServerPicture?, agent: AgentKind?): OwnAnswers? =
        p?.isolatedAnswers?.firstOrNull { it.agent == agent }
    /** The first not answered, in the server's order. */
    fun open(p: ServerPicture?, agent: AgentKind?): OwnQuestionAsked? = of(p, agent)?.questions?.firstOrNull { it.answered == null }
    /** Why no isolated session of [agent] can start; null: nothing of this kind stands in the way. */
    fun blocks(p: ServerPicture?, agent: AgentKind?): String? = open(p, agent)?.let { if (it.question == OwnQuestion.Unknown) WordsOwnQuestions.cantAnswerHere else WordsOwnQuestions.answerFirst }
}

@Immutable data class OwnChoice(val id: String, val label: String, val chosen: Boolean)

/** One question as it is drawn. [words]: the agent's, whole, drawn as somebody else's. The yes is good for exactly this [digest]. */
@Immutable data class OwnQuestionCard(
    val question: OwnQuestion, val digest: String, val says: String, val words: String, val place: String,
    /** None is chosen beforehand (TS-103). */
    val choices: List<OwnChoice>,
    val give: Offer, val yes: String, val notNow: String,
    /** Why it can't be answered here at all; null: it can. */
    val cant: String?, val press: Press, val spoken: String)

/** [card] null: nothing left to answer ([done]), or the server says nothing of it. */
@Immutable data class OwnQuestionsPicture(val title: String, val says: String, val serverName: String, val card: OwnQuestionCard?, val done: String?, val note: String?, val closed: Boolean)

/**
 * The sheet (TS-103, TS-104) before the first isolated session of [agent]: its questions one after another, as the
 * server lists them. Nothing is answered by a default, by waiting or by closing: only [yes] sends, for the words it was drawn
 * with. "Not now" sends nothing. Working without asking is given only after the owner's check.
 */
class OwnQuestionsSheet internal constructor(private val link: ServerLink, val server: ServerKey, val agent: AgentKind, private val owner: OwnerMind, parent: CoroutineScope) : ScreenMind(parent) {
    /** What was picked, for the words it was picked under: with other words it is gone. */
    private data class Picked(val digest: String, val id: String)
    private data class S(val picked: Picked? = null, val closed: Boolean = false)
    private val st = MutableStateFlow(S())
    private val doing = Doing(scope, link, server)
    private val view = link.viewOrNull(server)
    val picture: StateFlow<OwnQuestionsPicture> = combine(view, st, doing.presses) { v, s, _ -> draw(v, s) }.stateIn(scope, SharingStarted.Eagerly, draw(view.value, st.value))

    init {
        // A press that is done stands until the server says that it is answered; taken back later, it can be given again.
        scope.launch { view.collect { v -> OwnQuestions.of(v?.picture, agent)?.questions.orEmpty().filter { it.answered != null }.forEach { q -> if (!doing.of(key(q)).busy) doing.clear(key(q)) } } }
    }
    private fun key(q: OwnQuestionAsked) = q.question.name + "|" + q.digest

    private fun draw(v: ServerView?, s: S): OwnQuestionsPicture {
        val name = v?.name ?: WordsCommon.theServer; val W = WordsOwnQuestions
        val all = OwnQuestions.of(v?.picture, agent)
        val q = OwnQuestions.open(v?.picture, agent)
        val note = when { v == null -> WordsCommon.forgotten(); !v.live -> WordsCommon.notConnected(name); else -> null }
        return OwnQuestionsPicture(W.title, W.says(agent), name, q?.let { card(it, all!!, v!!, s) },
            if (all == null || q != null) null else if (all.questions.isEmpty()) W.asksItself else W.allAnswered, note, s.closed)
    }

    private fun card(q: OwnQuestionAsked, all: OwnAnswers, v: ServerView, s: S): OwnQuestionCard {
        val W = WordsOwnQuestions
        val press = doing.of(key(q))
        val picked = s.picked?.takeIf { it.digest == q.digest }?.id
        val choices = q.choices.map { OwnChoice(it.id, Visible.line(it.label), it.id == picked) }
        val cant = if (q.question == OwnQuestion.Unknown) W.newer else null
        val give = when {
            cant != null -> Offer(false, null)
            !v.live -> Offer.no(WordsCommon.notConnected(v.name))
            press.busy || press is Press.Done -> Offer(false, null)
            choices.isNotEmpty() && choices.none { it.chosen } -> Offer.no(W.pickLook)
            else -> Offer.Yes
        }
        val words = Visible.reveal(q.words).text
        val place = W.place(all.questions.indexOf(q) + 1, all.questions.size)
        return OwnQuestionCard(q.question, q.digest, q.says, words, place, choices, give,
            when { q.question == OwnQuestion.WorksUnasked -> W.worksUnasked; choices.isNotEmpty() -> W.goOnWithLook; else -> W.yes }, W.notNow, cant, press,
            WordsCommon.sentences(place, q.says, words, cant))
    }

    fun choose(id: String) { val c = picture.value.card ?: return; if (c.choices.any { it.id == id }) st.update { it.copy(picked = Picked(c.digest, id)) } }

    /** Yes to [drawn], as it was on the screen: with other words by now nothing is sent. */
    fun yes(drawn: OwnQuestionCard) {
        val q = same(drawn) ?: return
        val now = picture.value.card ?: return
        if (now.digest != drawn.digest || !now.give.can) return
        val choice = if (q.choices.isEmpty()) null else now.choices.firstOrNull { it.chosen && drawn.choices.any { d -> d.id == it.id && d.chosen } }?.id ?: return
        val key = key(q)
        if (q.question != OwnQuestion.WorksUnasked) return send(q, choice, key)
        if (!doing.take(key)) return
        scope.launch {
            val sure = try { owner.sure(WordsOwnQuestions.ownerTitle, drawn.words, WordsOwnQuestions.worksUnasked) } finally { doing.clear(key) }
            // The check takes a while: the words may be others by now.
            if (sure && same(drawn) != null) send(q, choice, key)
        }
    }
    /** The open question, if it is still the one drawn; else the person is told that it changed. */
    private fun same(drawn: OwnQuestionCard): OwnQuestionAsked? {
        val q = OwnQuestions.open(view.value?.picture, agent) ?: return null
        if (q.question == drawn.question && q.digest == drawn.digest) return q
        if (q.question == drawn.question) doing.put(key(q), Press.Refused(WordsOwnQuestions.changed, false))
        return null
    }
    private fun send(q: OwnQuestionAsked, choice: String?, key: String) = doing.go<DoneResult>(key, { WordsOwnQuestions.given }, { _ -> Triple(WordsOwnQuestions.title, WordsOwnQuestions.yes, WordsOwnQuestions.notNow) },
        refused = ::refused) { c -> link.act(server, c) { id, y -> GiveOwnAnswer(id, agent, q.question, q.digest, choice, y) } }
    private fun refused(r: Refusal): String? = when (r.cause) { Refusal.Cause.Stale -> WordsOwnQuestions.changed; Refusal.Cause.Gone -> WordsOwnQuestions.gone; else -> null }

    /** Sends nothing; no isolated session of this agent starts until it is answered. */
    fun notNow() = st.update { it.copy(closed = true, picked = null) }
}

@Immutable data class GivenAnswer(val question: OwnQuestion, val title: String, val says: String, val words: String, val answer: String, val who: String?, val askAnew: Offer, val askAgainLabel: String, val press: Press, val spoken: String)
@Immutable data class TrustedPlace(/** As it is; [shown] is to be drawn. */ val folder: String, val shown: String, val who: String, val askAnew: Offer, val press: Press, val spoken: String)
@Immutable data class OwnAnswersOfAgent(val agent: AgentKind, val name: String, val answers: List<GivenAnswer>, /** It asks nothing beforehand. */ val none: String?,
    /** Something isn't answered: opens [OwnQuestionsSheet]. */ val answer: Offer, val answerLabel: String,
    val foldersTitle: String?, val folders: List<TrustedPlace>, val more: String?, val allFolders: Offer, val allFoldersLabel: String, val allPress: Press)
@Immutable data class OwnAnswersPicture(val title: String, val says: String, val serverName: String, val note: String?, val agents: List<OwnAnswersOfAgent>)

/** Every answer given for isolated sessions on one server, by whom and when, with "Ask me again" for each. */
class OwnAnswersScreen internal constructor(private val link: ServerLink, val server: ServerKey, private val ticker: Ticker, private val zone: ZoneId, parent: CoroutineScope) : ScreenMind(parent) {
    private val doing = Doing(scope, link, server)
    private val view = link.viewOrNull(server)
    val picture: StateFlow<OwnAnswersPicture> = combine(view, doing.presses, ticker.now) { v, _, now -> draw(v, now) }.stateIn(scope, SharingStarted.Eagerly, draw(view.value, ticker.now.value))

    private fun draw(v: ServerView?, now: LocalAt): OwnAnswersPicture {
        val doing = doing.still()
        val name = v?.name ?: WordsCommon.theServer; val W = WordsOwnQuestions
        fun act(key: String): Offer = if (key.startsWith("|")) Offer(false, null) /* an agent only a newer server knows can't be named to the server */ else if (v?.live != true) Offer.no(WordsCommon.notConnected(name)) else if (doing.of(key).busy) Offer(false, null) else Offer.Yes
        fun at(t: Long) = WordsCommon.moment(v!!.local(t), now, zone)
        val agents = v?.picture?.isolatedAnswers.orEmpty().map { a ->
            val lines = a.questions.map { q ->
                val key = key(a.agent, Withdraw.Question(q.question)); val d = q.answered
                val answer = if (d == null) W.notAnswered else d.choice?.let { c -> Visible.line(q.choices.firstOrNull { it.id == c }?.label ?: c) } ?: W.said
                val who = d?.let { W.by(it.by, at(it.at)) }; val words = Visible.reveal(q.words).text; val title = W.question(q.question)
                GivenAnswer(q.question, title, q.says, words, answer, who, if (d == null || q.question == OwnQuestion.Unknown) Offer(false, null) else act(key), W.askAnew, doing.of(key), WordsCommon.sentences(title, answer, who))
            }
            val folders = a.folders.map { f -> val key = key(a.agent, Withdraw.Folder(f.folder)); val shown = Visible.line(f.folder); val who = W.by(f.by, at(f.at))
                TrustedPlace(f.folder, shown, who, act(key), doing.of(key), WordsCommon.sentences(shown, who)) }
            val all = key(a.agent, Withdraw.AllFolders); val open = OwnQuestions.open(v!!.picture, a.agent)
            OwnAnswersOfAgent(a.agent, WordsCommon.agent(a.agent), lines, if (lines.isEmpty()) W.asksItself else null, if (open == null) Offer(false, null) else Offer.Yes, W.answerThem,
                if (folders.isEmpty()) null else W.folders, folders, (a.foldersTotal - folders.size).takeIf { it > 0 }?.let(W::moreFolders), if (a.foldersTotal > 1) act(all) else Offer(false, null), W.allFolders, doing.of(all))
        }
        return OwnAnswersPicture(W.pageTitle, W.pageSays, name, when { v == null -> WordsCommon.forgotten(); !v.live -> WordsCommon.notConnected(name); else -> null }, agents)
    }

    private fun key(a: AgentKind, t: Withdraw) = a.wire + "|" + when (t) { is Withdraw.Question -> "q|" + t.question.name; is Withdraw.Folder -> "f|" + t.folder; Withdraw.AllFolders -> "all" }

    fun askAnew(agent: AgentKind, q: OwnQuestion) { if (of(agent)?.answers?.firstOrNull { it.question == q }?.askAnew?.can == true) back(agent, Withdraw.Question(q)) }
    fun askAgainFor(agent: AgentKind, folder: String) { if (of(agent)?.folders?.firstOrNull { it.folder == folder }?.askAnew?.can == true) back(agent, Withdraw.Folder(folder)) }
    fun askAgainForAll(agent: AgentKind) { if (of(agent)?.allFolders?.can == true) back(agent, Withdraw.AllFolders) }
    private fun of(a: AgentKind) = picture.value.agents.firstOrNull { it.agent == a }
    private fun back(agent: AgentKind, what: Withdraw) = doing.go<DoneResult>(key(agent, what), { WordsOwnQuestions.takenBack }, { _ -> Triple(WordsOwnQuestions.pageTitle, WordsOwnQuestions.askAnew, WordsCommon.keepAsIs) }) { c ->
        link.act(server, c) { id, y -> TakeBackOwnAnswer(id, agent, what, y) } }
}
