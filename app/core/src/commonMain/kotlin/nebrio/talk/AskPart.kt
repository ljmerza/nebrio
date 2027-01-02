package nebrio.talk

import nebrio.platform.*
import androidx.compose.runtime.Immutable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.model.asks.AnswerKind
import nebrio.model.asks.AnsweredVia
import nebrio.model.asks.Ask
import nebrio.model.asks.AskReply
import nebrio.model.asks.MenuPress
import nebrio.model.asks.RuleScope
import nebrio.model.asks.Silence
import nebrio.model.asks.TerminalMenu
import nebrio.model.asks.ToolAction
import nebrio.model.common.AskId
import nebrio.model.common.Refusal
import nebrio.model.common.ShortText
import nebrio.model.common.ShowingId
import nebrio.model.sessions.Control
import nebrio.model.sessions.SessionSummary
import nebrio.model.wire.AllowMany
import nebrio.model.wire.ChooseInMenu
import nebrio.sending.RequestIds
import nebrio.speaking.FieldPicture
import nebrio.speaking.SpeakingBox
import nebrio.speaking.WordsField

/**
 * The asks of a session and its terminal menu: every kind shown whole, each
 * answer with what it would do, a press on its way, settled here or elsewhere, gone. Answers go through [Answers], the one
 * way for all (VS-1 … VS-4).
 */
class AskPart internal constructor(private val screen: ViewedSession) {
    private val talk get() = screen.talk
    /** Choices made in a question ask before it is sent: askId → questionId → chosen and own words. */
    private val chosen = MutableStateFlow<Map<AskId, Map<String, Choice>>>(emptyMap())
    private val menuPress = MutableStateFlow<Pair<ShowingId, Press>?>(null)
    private val manyPress = MutableStateFlow<Press>(Press.Idle)
    private val settledHere = MutableStateFlow<Map<AskId, String>>(emptyMap())

    /** The words to go with a refusal, or with keeping to the plan, until they are sent. */
    private val notes = MutableStateFlow<Map<AskId, String>>(emptyMap())

    internal data class Choice(val picked: List<Int>, val own: String?)

    internal fun start() {
        listOf(chosen, notes, menuPress, manyPress, settledHere, talk.speaking.changed).forEach { f -> screen.scope.launch { f.collect { screen.poke() } } }
    }

    /** Also what is asked below: the answer goes to exactly the one that asked ([Ask.sessionId]). */
    private fun shown(id: AskId): Ask? = screen.needs(screen.input()).firstOrNull { it.ask?.id == id }?.ask

    private fun reply(id: AskId, r: AskReply) {
        val ask = shown(id) ?: run { talk.notes.say(Words.askGone()); return }
        talk.answers.forget(id)
        screen.scope.launch {
            val end = talk.answers.send(screen.server, ask, r, AnsweredVia.App)
            // One change at a time: two asks settled at once both keep their words.
            if (end == AnswerEnd.Done) { settledHere.update { it + (id to Words.answerTaken(Answers.answerKind(r))) }; notes.update { it - id } }
            screen.poke()
        }
    }

    /** Work on the computer itself (an ask `outside`) goes on only after the owner's own hand; then only the very ask they agreed to. */
    fun allowOnce(id: AskId) {
        val ask = shown(id) as? Ask.Outside ?: return reply(id, AskReply.AllowOnce)
        if (!ask.whole || !screen.input().live) return reply(id, AskReply.AllowOnce)
        screen.scope.launch {
            if (!talk.owner.sure(Words.askTitle(ask), Visible.reveal(ask.task).text, Words.answerLabel(AnswerKind.AllowOnce))) return@launch
            if ((shown(id) as? Ask.Outside)?.digest == ask.digest) reply(id, AskReply.AllowOnce) else talk.notes.say(Words.askMovedOn())
        }
    }
    fun refuse(id: AskId, note: String? = null) = reply(id, AskReply.Refuse(note?.takeIf { it.isNotBlank() }))
    /** Allows from now on by [rule], one of those the server offered, in [scope]. */
    fun allowAlways(id: AskId, rule: String, scope: RuleScope) = reply(id, AskReply.AllowAlways(rule, scope))
    fun allowLookups(id: AskId) = reply(id, AskReply.AllowLookups)
    fun decline(id: AskId) = reply(id, AskReply.Decline)
    fun acceptPlan(id: AskId) = reply(id, AskReply.PlanIsGood)
    fun planOn(id: AskId, note: String? = null) = reply(id, AskReply.PlanOn(note?.takeIf { it.isNotBlank() }))

    /** The box for the word that goes with a refusal, or with keeping to the plan. */
    fun note(id: AskId) = WordsField(talk.speaking, "$fields${id.value}|note", screen.server, { notes.value[id].orEmpty() }) { w -> notes.update { it + (id to w) } }
    /** Refuses with what stands in [note]. */
    fun refuseWithNote(id: AskId) = withNote(id) { refuse(id, it) }
    fun keepPlanningWithNote(id: AskId) = withNote(id) { planOn(id, it) }
    private fun withNote(id: AskId, go: (String?) -> Unit) {
        if (note(id).listening) talk.notes.say(nebrio.speaking.WordsSpeaking.stillListening) else go(notes.value[id])
    }

    /** The box for an answer in the person's own words. */
    fun own(id: AskId, questionId: String) = WordsField(talk.speaking, "$fields${id.value}|own|$questionId", screen.server, { chosen.value[id]?.get(questionId)?.own.orEmpty() }) { writeOwn(id, questionId, it) }
    private val fields get() = "ask|${screen.server.value}|${screen.sessionId.value.value}|"
    /** Somebody speaks to a box of [id]. */
    private fun listeningTo(id: AskId) = talk.speaking.holding()?.startsWith("$fields${id.value}|") == true

    /** Picks an option of a question (or toggles it when several may be chosen). */
    fun pick(id: AskId, questionId: String, option: Int) {
        val q = (shown(id) as? Ask.Questions)?.questions?.firstOrNull { it.id == questionId } ?: return
        if (option !in q.options.indices) return
        // Picking would take what is being said out of the box while it is still said.
        if (!q.multiple && own(id, questionId).listening) { talk.notes.say(nebrio.speaking.WordsSpeaking.stillListening); return }
        val now = chosen.value[id]?.get(questionId) ?: Choice(emptyList(), null)
        val picked = if (q.multiple) (if (option in now.picked) now.picked - option else now.picked + option).sorted() else listOf(option)
        set(id, questionId, now.copy(picked = picked, own = if (q.multiple) now.own else null))
    }

    /** Answers a question in the person's own words, where it allows that. */
    fun writeOwn(id: AskId, questionId: String, words: String) {
        val q = (shown(id) as? Ask.Questions)?.questions?.firstOrNull { it.id == questionId } ?: return
        if (!q.freeWords) return
        val now = chosen.value[id]?.get(questionId) ?: Choice(emptyList(), null)
        set(id, questionId, now.copy(own = words.ifBlank { null }, picked = if (q.multiple) now.picked else emptyList()))
    }

    private fun set(id: AskId, q: String, c: Choice) { chosen.update { it + (id to ((it[id] ?: emptyMap()) + (q to c))) } }

    /** Sends the answers once every question has one. */
    fun sendAnswers(id: AskId) {
        val ask = shown(id) as? Ask.Questions ?: return
        if (listeningTo(id)) { talk.notes.say(nebrio.speaking.WordsSpeaking.stillListening); return }
        val c = chosen.value[id] ?: emptyMap()
        if (ask.questions.any { q -> c[q.id].let { it == null || (it.picked.isEmpty() && it.own == null) } }) { talk.notes.say(Words.answerEveryQuestion()); return }
        reply(id, AskReply.Answers(ask.questions.map { q -> AskReply.Answers.Given(q.id, c[q.id]!!.picked, c[q.id]!!.own) }))
    }

    /** The asks one press may allow: those the server says are shown whole and uncleaned (AS-25), where allowing is an answer at all. */
    private fun together(asks: List<Ask>) = asks.filterIsInstance<Ask.Tool>().filter { it.canBeInAllowMany && AnswerKind.AllowOnce in it.answers }

    /** Allows every open ask of this session, and of those under it, that may be allowed together. */
    fun allowMany() {
        val i = screen.input()
        if (!i.live) { manyPress.value = Press.Failed(Words.notConnectedNothingSent(i.serverName)); return }
        val items = together(screen.needs(i).mapNotNull { it.ask })
        if (items.size < 2 || manyPress.value == Press.OnItsWay) return
        manyPress.value = Press.OnItsWay
        screen.scope.launch {
            val r = talk.send(screen.server, AllowMany(RequestIds.next(), items.map { AllowMany.Item(it.sessionId, it.id, it.digest) }))
            manyPress.value = talk.pressOf(r, i.serverName, lost = Words.answerNotKnown()) { done ->
                val allowed = done.results.count { it.result == "allowed" }
                Press.Done(Words.allowedMany(allowed, done.results.size - allowed))
            }
        }
    }

    /** A press in the terminal's menu, sent once (never repeated by itself: PROTOCOL.md §4.3). */
    fun press(p: MenuPress) {
        val m = screen.input().summary?.menu as? TerminalMenu.Choices ?: return
        if (menuPress.value?.let { it.first == m.showingId && it.second == Press.OnItsWay } == true) return
        when (p) {
            is MenuPress.Pick -> if (p.index !in m.options.indices) return
            is MenuPress.Toggle -> if (!m.multiple || p.index !in m.options.indices) return
            is MenuPress.Step -> if (m.steps == null || p.index !in m.steps.titles.indices) return
            MenuPress.Submit -> Unit
            // Only for a prompt that allows what was blocked, which is no list of choices.
            is MenuPress.Allow -> return
        }
        send(m.showingId, p)
    }

    /**
     * Answers the prompt that allows what was blocked: exactly the one shown, by its showing and digest. "From now
     * on" only after the owner's own hand; one only a newer server knows never (TS-25, TS-26).
     */
    fun allowBlocked(choice: TerminalMenu.AllowBlocked.Choice) {
        val m = screen.input().summary?.menu as? TerminalMenu.AllowBlocked ?: return
        if (blocked(m, screen.input()).choices.firstOrNull { it.choice == choice }?.offer?.can != true) return
        if (menuPress.value?.let { it.first == m.showingId && it.second == Press.OnItsWay } == true) return
        val p = MenuPress.Allow(choice, m.digest)
        if (choice != TerminalMenu.AllowBlocked.Choice.Always) { send(m.showingId, p); return }
        screen.scope.launch {
            if (!talk.owner.sure(Words.allowAlwaysOwner, Visible.reveal(m.what).text, WordsTalkFrame.allowAlwaysTitle)) return@launch
            // Another prompt took its place while the owner was asked: what was agreed to isn't there any more.
            if ((screen.input().summary?.menu as? TerminalMenu.AllowBlocked)?.let { it.showingId == m.showingId && it.digest == m.digest } == true) send(m.showingId, p)
            else menuPress.value = m.showingId to Press.Failed(Words.menuChanged())
        }
    }

    private fun send(showing: ShowingId, p: MenuPress) {
        val i = screen.input()
        menuPress.value = showing to Press.OnItsWay
        screen.scope.launch {
            val r = talk.send(screen.server, ChooseInMenu(RequestIds.next(), i.id, showing, p))
            val end = talk.pressOf(r, i.serverName, lost = Words.menuNotKnown(),
                refused = { Press.Failed(if (it.cause == Refusal.Cause.MenuChanged || it.cause == Refusal.Cause.Stale) Words.menuChanged() else Words.refusal(it)) }) { Press.Done(null) }
            // Only over this menu's own press: a press on a newer menu, on its way, keeps its mark.
            menuPress.update { cur -> if (cur == null || cur.first == showing) showing to end else cur }
        }
    }

    // ---- the picture

    internal fun build(i: ViewedSession.Input): AsksPicture {
        val needs = screen.needs(i)
        val s = i.summary
        if (s == null && needs.isEmpty()) return AsksPicture.None
        val asks = needs.mapNotNull { it.ask }
        val under = talk.answers.onTheWay.value
        val ends = talk.answers.ends.value
        // Somebody speaks to a box of an ask that is answered or gone: there is nothing left to say it to.
        talk.speaking.holding()?.takeIf { k -> k.startsWith(fields) && asks.none { k.startsWith("$fields${it.id.value}|") } }?.let { screen.scope.launch { talk.speaking.drop() } }
        val cards = needs.mapNotNull { n -> n.ask?.let { card(it, n.whose, i, under[it.id], ends[it.id]) } }
        val many = together(asks)
        val manyLeftOut = asks.filterIsInstance<Ask.Tool>().count { !it.canBeInAllowMany }
        val menu = s?.menu?.let { menu(it, i) }
        // Settlements seen here: an ask gone from the list after this device answered it.
        val gone = settledHere.value.filterKeys { k -> asks.none { it.id == k } }
        return AsksPicture(
            cards = cards,
            menu = menu,
            allowMany = when {
                many.size < 2 -> Offer(false, null)
                !i.live -> Offer.no(Words.notConnectedNothingSent(i.serverName))
                else -> Offer.Yes
            },
            allowManyWords = if (many.size >= 2) Words.allowManyLabel(many.size, manyLeftOut) else null,
            allowManyPress = manyPress.value,
            settled = gone.values.toList(),
            // An ask is shown whole here; the server covered a secret in it elsewhere.
            secure = asks.any { a -> a.short.covered || (a as? Ask.Questions)?.questions.orEmpty().any { it.secret } },
            blocked = (s?.menu as? TerminalMenu.AllowBlocked)?.let { blocked(it, i) },
            below = needs.filter { it.ask == null && it.from.id != i.id }.map { n -> BelowPicture(n.from.id, n.whose ?: "", n.words, Words.askBelowAloud(n.whose ?: "", n.words.text)) },
        )
    }

    private fun card(a: Ask, whose: String?, i: ViewedSession.Input, under: AnswerState?, end: AnswerEnd?): AskPicture {
        val press = when {
            under == AnswerState.OnItsWay -> Press.OnItsWay
            under == AnswerState.DidntGetThrough -> Press.NotKnown(Words.answerNotKnown())
            end is AnswerEnd.Refused -> Press.Failed(end.says)
            end is AnswerEnd.NotKnown -> Press.NotKnown(end.says)
            end == AnswerEnd.SettledElsewhere -> Press.Done(Words.answeredElsewhereShort())
            else -> Press.Idle
        }
        val canAnswer = when {
            !i.live -> Offer.no(Words.notConnectedNothingSent(i.serverName))
            under == AnswerState.OnItsWay -> Offer.no(Words.alreadyOnItsWay())
            a is Ask.Unrecognised -> Offer.no(Words.askFromNewer())
            else -> Offer.Yes
        }
        val buttons = a.answers.filter { it != AnswerKind.Unknown }.mapNotNull { k -> button(a, k) }
        val questions = (a as? Ask.Questions)?.questions.orEmpty().map { q ->
            val c = chosen.value[a.id]?.get(q.id)
            QuestionPicture(q.id, q.header, q.text, q.multiple, q.freeWords, q.options.mapIndexed { ix, o -> OfferedAnswer(ix, o.label, o.description, c?.picked?.contains(ix) == true) }, c?.own, own(a.id, q.id).picture().speaking, q.secret)
        }
        val outsideCut = a is Ask.Outside && !a.whole
        // The server offers only "Refuse" for what it can't show whole: why, and where it can be allowed, is said in the place of the missing answers.
        val cut = a is Ask.Tool && !a.whole && a.answers.none { it == AnswerKind.AllowOnce || it == AnswerKind.AllowAlways || it == AnswerKind.AllowLookups }
        // Found on its terminal's screen (after the server was away): it never waited here first.
        val fromScreen = a.leftStack && a.silence.let { it is Silence.TerminalKeeps && it.at <= a.openedAt }
        return AskPicture(
            id = a.id, kind = cardKind(a), title = Words.askTitle(a), whose = whose,
            action = when (a) {
                is Ask.Outside -> Visible.reveal(a.task).let { Undertaking(Words.outsideTask(), it.text, null, null, a.whole, it.found || a.cleaned) }
                is Ask.Tool -> spellOut(a.action, a.tool, a.short.text, a.whole, a.cleaned)
                else -> null
            },
            means = if (a is Ask.Outside) Words.outsideMeans() else null,
            why = when (a) {
                is Ask.Outside -> Words.outsideWhy(a.need, a.reason?.let(Visible::line)) // A kind of work or a need newer than this app is told in the server's words.
                    .let { w -> if (a.what == Ask.Outside.What.Unknown || a.need == Ask.Outside.Need.Unknown) listOfNotNull(Visible.line(a.short.text), w).joinToString("\n") else w }
                is Ask.Tool -> a.why?.let { Words.askWhy(it.text, it.fromAgent) }
                else -> null
            },
            plan = (a as? Ask.Plan)?.let { Md.parse(it.markdown, false) },
            questions = questions,
            buttons = buttons,
            rules = (a as? Ask.Tool)?.ruleOffers.orEmpty().map { RuleView(it.rule, it.wider, it.narrower, it.scopes.filter { s -> s != RuleScope.Unknown }) },
            silence = Words.silence(a.silence, i.now, i.local(a.openedAt), i::local).takeIf { !fromScreen },
            leftStack = if (a.leftStack && !fromScreen) Words.leftStack() else null,
            canAnswer = canAnswer, press = press,
            atTerminal = if (a is Ask.Unrecognised) Words.answerAtTerminal() else if (outsideCut) Words.outsideAtTerminal() else if (cut) Words.cutAtTerminal() else null,
            spoken = nebrio.manage.WordsCommon.sentences(Words.askAloud(a), whose),
            note = if (AnswerKind.Refuse in a.answers || AnswerKind.PlanOn in a.answers) note(a.id).picture() else null,
        )
    }

    private fun cardKind(a: Ask) = when (a) { is Ask.Outside -> AskPicture.Kind.Outside; is Ask.Plan -> AskPicture.Kind.Plan; is Ask.Questions -> AskPicture.Kind.Questions; is Ask.Tool -> AskPicture.Kind.Tool; is Ask.Unrecognised -> AskPicture.Kind.Unrecognised }

    private fun button(a: Ask, k: AnswerKind): AskButton? {
        if (k == AnswerKind.AllowLookups && (a !is Ask.Tool || a.looksIn == null)) return null
        // "Always" is a rule the person sees before it is written: without one to show there is nothing to press.
        if (k == AnswerKind.AllowAlways && (a as? Ask.Tool)?.ruleOffers.isNullOrEmpty()) return null
        // Work on the computer itself is allowed once or refused, whatever a list says; and only refused where it can't be read whole.
        if (a is Ask.Outside && (k != AnswerKind.Refuse && k != AnswerKind.AllowOnce || k == AnswerKind.AllowOnce && !a.whole)) return null
        val allows = k == AnswerKind.AllowOnce || k == AnswerKind.AllowAlways || k == AnswerKind.AllowLookups
        val offer = if (allows && a is Ask.Tool && !a.whole) Offer.no(Words.notWholeCantAllow()) else Offer.Yes
        return AskButton(k, Words.answerLabel(k, (a as? Ask.Tool)?.looksIn), Words.answerDoes(k, a), offer)
    }

    /** A press belongs to the one showing of a menu it was made on. */
    private fun pressOn(showing: ShowingId): Press = menuPress.value?.takeIf { it.first == showing }?.second ?: Press.Idle
    private fun mayPress(i: ViewedSession.Input, p: Press, readable: Boolean = true): Offer = when {
        !i.live -> Offer.no(Words.notConnectedNothingSent(i.serverName))
        i.summary?.control == Control.Watches -> Offer.no(Words.menuAtTerminalWatched())
        !readable -> Offer.no(Words.menuUnreadable())
        p == Press.OnItsWay -> Offer.no(Words.alreadyOnItsWay())
        else -> Offer.Yes
    }

    private fun menu(m: TerminalMenu, i: ViewedSession.Input): MenuPicture {
        val p = pressOn(m.showingId)
        val can = mayPress(i, p, readable = m is TerminalMenu.Choices)
        return when (m) {
            is TerminalMenu.Choices -> MenuPicture(
                m.showingId, m.question, m.options.mapIndexed { ix, o -> MenuLine(ix, o.label, o.description, o.current, o.checked) }, m.multiple,
                m.steps?.let { s -> MenuSteps(s.index, s.titles) }, if (m.more) Words.menuMore() else null, can, p, Words.menuSpoken(m),
                m.answersItself?.let { a -> val at = i.local(a.at); if (at > i.now) talk.ticker.at(minOf(at, i.now + 1_000)); nebrio.isolated.WordsIsolated.answersItself(at, i.now, m.options.getOrNull(a.index)?.label?.text) }, m.answersItself?.index,
            )
            else -> MenuPicture(m.showingId, ShortText(Words.menuUnreadable(), false, false, false), emptyList(), false, null, null, can, p, Words.menuUnreadable())
        }
    }

    private fun blocked(m: TerminalMenu.AllowBlocked, i: ViewedSession.Input): StuckPicture {
        val p = pressOn(m.showingId)
        val can = mayPress(i, p)
        val seen = Visible.reveal(m.what)
        val choices = m.choices.filter { it != TerminalMenu.AllowBlocked.Choice.Unknown }.map { BlockedChoice(it, Words.blockedChoice(it), Words.blockedDoes(it), can, it == TerminalMenu.AllowBlocked.Choice.Always) }
        return StuckPicture(m.showingId, Words.blockedTitle, seen.text, m.cleaned || seen.found, Words.blockedBy(m.blockedBy), choices, p, listOf(Words.blockedTitle, Words.blockedBy(m.blockedBy), seen.text).joinToString(". "))
    }
}

/**
 * What a tool would do, whole and never shortened, for an ask and for a call that was refused. Every part of it has its hidden
 * characters made visible, not the command alone: a path or a changed line that reads as another one is agreed to as easily (VS-2).
 * [unknown] stands there for a kind of deed newer than this app; [cleaned]: the server found hidden characters already.
 */
internal fun spellOut(a: ToolAction, tool: String, unknown: String, whole: Boolean, cleaned: Boolean): Undertaking {
    var found = cleaned
    fun seen(text: String): String = Visible.reveal(text).also { found = found || it.found }.text
    // The parts are made visible before this is called, so [found] is known by then.
    fun deed(verb: String, what: String, extra: String? = null, diff: List<DiffLine>? = null) = Undertaking(verb, what, extra, diff, whole, found)
    return when (a) {
        is ToolAction.Run -> deed(Words.actionRun(), seen(a.command), a.folder?.let(::seen))
        is ToolAction.Edit -> deed(Words.actionEdit(), seen(a.path), diff = a.diff.lines().map { DiffLine.of(seen(it)) })
        is ToolAction.Write -> deed(Words.actionWrite(Words.bytes(a.size)), seen(a.path), seen(a.content))
        is ToolAction.Fetch -> deed(Words.actionFetch(), seen(a.url), (Links.judge(a.url) as? LinkTarget.Web)?.let { Words.linkSite(it) })
        is ToolAction.Read -> deed(Words.actionRead(), seen(a.path))
        is ToolAction.Other -> deed(Visible.line(a.summary), seen(a.input))
        is ToolAction.Unrecognised -> Undertaking(Words.actionUnknown(tool), seen(unknown), null, null, false, found)
    }
}

/** The asks above the box, and the terminal's menu. */
@Immutable
data class AsksPicture(
    /** What is asked here and under it, the one that has waited longest first. */
    val cards: List<AskPicture>,
    val menu: MenuPicture?,
    /** One press for all of them ([Words.allowManyLabel]): shown with two or more asks that may be permitted together. */
    val allowMany: Offer,
    val allowManyWords: String?,
    val allowManyPress: Press,
    /** Answers this device gave that were taken, said once the ask has gone. */
    val settled: List<String>,
    /**
     * Keep the screen out of screenshots and the list of running apps: an ask is shown whole
     * with a secret in it (VS-18: the server found one and covered it in what is shown elsewhere).
     */
    val secure: Boolean = false,
    /** The prompt that allows what the program blocked: drawn in place of [menu]. */
    val blocked: StuckPicture? = null,
    /** What can be answered only in the session under this one that it stands in. */
    val below: List<BelowPicture> = emptyList(),
) {
    companion object { val None = AsksPicture(emptyList(), null, Offer(false, null), null, Press.Idle, emptyList()) }
}

/** A choice at the terminal of a session under this one, or its question in words: what it is, and the way there ([ViewedSession.openRelative]). */
@Immutable data class BelowPicture(val session: nebrio.model.common.SessionId, val whose: String, val words: nebrio.home.Shown, val spoken: String)

@Immutable
data class AskPicture(
    val id: AskId,
    val kind: Kind,
    val title: String,
    /** Who wants it, where that isn't this session itself: "Sub-agent: Draw the new map". */
    val whose: String?,
    /** For a tool: what would run or change, whole. */
    val action: Undertaking?,
    /** Work on the computer itself: what a yes would mean, in the app's own words, read before the agent's claim ([why]) and its task. */
    val means: String?,
    val why: String?,
    val plan: List<Block>?,
    val questions: List<QuestionPicture>,
    /** Every answer offered, each with what it would do. */
    val buttons: List<AskButton>,
    /** What could become a rule, each as it would be written. */
    val rules: List<RuleView>,
    /** What happens if nobody answers. */
    val silence: String?,
    val leftStack: String?,
    val canAnswer: Offer,
    val press: Press,
    val atTerminal: String?,
    val spoken: String,
    /** The box for a word with a no, or with keeping to the plan. */
    val note: FieldPicture? = null,
) {
    enum class Kind { Outside, Plan, Questions, Tool, Unrecognised }
}

/** [what] is the command, path or address whole; [extra] the folder, the content or the real site; [cleaned] = hidden characters were made visible. */
@Immutable data class Undertaking(val verb: String, val what: String, val extra: String?, val diff: List<DiffLine>?, val whole: Boolean, val cleaned: Boolean)
@Immutable data class AskButton(val kind: AnswerKind, val label: String, val does: String, val offer: Offer)
@Immutable data class RuleView(val rule: String, val wider: List<String>, val narrower: List<String>, val scopes: List<RuleScope>)
@Immutable data class QuestionPicture(val id: String, val header: String?, val text: String, val multiple: Boolean, val takesOwn: Boolean, val options: List<OfferedAnswer>, val own: String?, /** The box for one's own words, spoken to. */ val speaking: SpeakingBox? = null,
    /** The answer is a secret: typed covered, never spoken. */ val secret: Boolean = false)
@Immutable data class OfferedAnswer(val index: Int, val label: String, val description: String?, val picked: Boolean)
@Immutable data class MenuPicture(val showingId: ShowingId, val question: ShortText, val options: List<MenuLine>, val multiple: Boolean, val steps: MenuSteps?, val more: String?, val can: Offer, val press: Press, val spoken: String,
    /** The program's own question in an isolated session: what is pressed when nobody answers, and when; [safe] is that option. */
    val answersItself: String? = null, val safe: Int? = null)
/** [what] was blocked, whole, never shortened; [cleaned]: hidden characters in it were made visible. No choice is what Enter presses. */
@Immutable data class StuckPicture(val showingId: ShowingId, val title: String, val what: String, val cleaned: Boolean, val by: String, val choices: List<BlockedChoice>, val press: Press, val spoken: String)
@Immutable data class BlockedChoice(val choice: TerminalMenu.AllowBlocked.Choice, val label: String, val does: String, val offer: Offer, val asksOwner: Boolean)
@Immutable data class MenuLine(val index: Int, val label: ShortText, val description: ShortText?, val current: Boolean, val checked: Boolean?)
@Immutable data class MenuSteps(val index: Int, val titles: List<String>)
