package nebrio.talk

import nebrio.platform.*
import androidx.compose.runtime.Immutable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.manage.TroubleAction
import nebrio.manage.WordsCommon
import nebrio.model.accounts.AccountHindrance
import nebrio.model.accounts.Caution
import nebrio.model.accounts.ModelsToPick
import nebrio.model.accounts.SessionUse
import nebrio.model.common.AgentKind
import nebrio.model.common.Confirmation
import nebrio.model.common.EntryId
import nebrio.model.common.LocalAt
import nebrio.model.common.ProviderId
import nebrio.model.common.Refusal
import nebrio.model.common.RequestId
import nebrio.model.common.SessionId
import nebrio.model.connection.Feature
import nebrio.model.device.LastScreen
import nebrio.model.sessions.WhatNext
import nebrio.model.sessions.Control
import nebrio.model.sessions.Place
import nebrio.model.sessions.SessionState
import nebrio.model.sessions.Wall
import nebrio.model.wire.GoOnChange
import nebrio.model.wire.ClearSession
import nebrio.model.wire.EndJob
import nebrio.model.wire.GoBack
import nebrio.model.wire.GoBackPreview
import nebrio.model.wire.ListModels
import nebrio.model.wire.MoveAgent
import nebrio.model.wire.MoveProvider
import nebrio.model.wire.MoveTo
import nebrio.model.wire.PickUp
import nebrio.model.wire.PutBack
import nebrio.model.wire.RenameSession
import nebrio.model.wire.Request
import nebrio.model.wire.RestartInPlace
import nebrio.model.wire.SessionUseRequest
import nebrio.model.wire.SetCaution
import nebrio.model.wire.SetModel
import nebrio.model.wire.StartSession
import nebrio.model.wire.StopTurn
import nebrio.model.wire.TakeOff
import nebrio.sealing.WordsSealing
import nebrio.sending.RequestIds

/**
 * Changing a session: renaming, model and
 * effort, caution, clearing, going back, moving to another agent or provider, stopping, ending, picking up, restarting,
 * taking off; what it has used; files a sealed session set aside; and why it stopped. Every confirmation is shown in the
 * server's own words (AS-29); "no" sends nothing.
 */
class ChangePart internal constructor(private val screen: ViewedSession) {
    private val talk get() = screen.talk
    private val presses = MutableStateFlow<Map<Change, Press>>(emptyMap())
    internal val confirmFlow = MutableStateFlow<Pending?>(null)
    private val modelsFlow = MutableStateFlow<ModelsState>(ModelsState.Unfetched)
    private val useFlow = MutableStateFlow<Pair<SessionUse, LocalAt>?>(null)
    private val goBackFlow = MutableStateFlow<GoBackView?>(null)
    /** The models of the other agent, while its sheet is open; a move needs none of them. */
    private val moveModels = MutableStateFlow<ModelsState?>(null)
    /** Starting afresh or picking up, held until the person said with which account. */
    private val accountFlow = MutableStateFlow<Proceed?>(null)
    /** The agent's question about the folder, asked at a restart or picking up. */
    internal val trustFlow = MutableStateFlow<Trusting?>(null)
    /** What the person searches the models for. */
    private val modelQuery = MutableStateFlow("")
    private val modelsAsked = java.util.concurrent.atomic.AtomicLong()
    enum class Change { Rename, Model, Caution, Clear, GoBack, MoveAgent, MoveProvider, Stop, End, PickUp, Restart, TakeOff, WhatNext, PutBack, Use }

    internal sealed interface ModelsState {
        data object Unfetched : ModelsState
        data object Asking : ModelsState
        data class Got(val list: ModelsToPick) : ModelsState
        data class Failed(val says: String) : ModelsState
    }

    private class Proceed(val change: Change, val chosen: String?, val send: (String?) -> Unit)
    internal class Trusting(val change: Change, val session: SessionId, val question: nebrio.model.common.TrustQuestion, val again: (StartSession.Trust) -> Unit)
    internal class Pending(val change: Change, val confirmation: Confirmation, val yes: String, val again: (List<String>) -> Unit)

    internal fun start() {
        listOf(presses, confirmFlow, modelsFlow, useFlow, goBackFlow, moveModels, modelQuery, accountFlow, trustFlow).forEach { f -> screen.scope.launch { f.collect { screen.poke() } } }
        screen.scope.launch { talk.ticks.collect { loadUseIfDue() } }
    }

    private val id: SessionId get() = screen.idFlow.value

    /**
     * Sends a change; a demand for a yes is shown in the server's words and the same change is sent again only after the
     * person agrees, with that confirmation's id ([confirm]) beside those of the yeses before it; "no" ([decline]) sends nothing.
     */
    private fun <T> change(c: Change, make: (RequestId, List<String>) -> Request<T>, yes: String? = null, then: suspend (T) -> String?) =
        change(c, emptyList(), null, false, { r, ids, _ -> make(r, ids) }, yes, then)

    /** [trusts]: the change can carry the answer to the agent's question about the folder ([trust]). [yes]: the words of the button where the question's kind has others. */
    private fun <T> change(c: Change, confirmed: List<String>, trust: StartSession.Trust?, trusts: Boolean, make: (RequestId, List<String>, StartSession.Trust?) -> Request<T>, yes: String? = null, then: suspend (T) -> String?) {
        val i = screen.input()
        if (!presses.take(c)) return
        screen.scope.launch {
            // A question is shown only after the mark "on its way" has gone. Shown before, a yes pressed at once met the mark and was lost.
            var ask: (() -> Unit)? = null
            val p = talk.pressOf(talk.send(screen.server, make(RequestIds.next(), confirmed, trust)), i.serverName, refused = { why ->
                val asked = why.confirmation; val folder = why.trust
                when {
                    why.cause == Refusal.Cause.NeedsConfirmation && asked != null -> { ask = { confirmFlow.value = Pending(c, asked, yes ?: Words.confirmYes(asked.kind)) { ids -> change(c, confirmed + ids, trust, trusts, make, yes, then) } }; Press.Idle }
                    // Asked again with other words: shown again; only these words' digest goes with a yes (TS-104, TS-105).
                    trusts && why.cause == Refusal.Cause.NeedsTrust && folder != null -> { ask = { trustFlow.value = Trusting(c, i.id, folder) { t -> change(c, confirmed, t, trusts, make, yes, then) } }; Press.Idle }
                    else -> Press.Failed(Words.refusal(why), offInternet = c == Change.PickUp && why.cause == Refusal.Cause.InternetOff, restart = c in ASKS_AT_RESTART && why.cause == Refusal.Cause.Busy && why.retry == Refusal.Retry.No)
                }
            }) { Press.Done(then(it)) }
            presses.update { it + (c to p) }
            ask?.invoke()
            talk.log.note("change.${c.name.lowercase()}", "end" to when (p) { is Press.Done -> 0L; is Press.Failed -> 1L; is Press.NotKnown -> 2L; else -> 3L })
        }
    }

    /** Less at stake for the same work, in place of a yes: nothing is changed here, and the sheet for a new session opens on this folder, isolated. */
    fun saferInstead(way: nebrio.model.common.AtStake.Safer) {
        val p = confirmFlow.value ?: return; val s = screen.input().summary ?: return
        if (p.confirmation.atStake?.safer?.contains(way) != true) return
        decline()
        talk.sheet.beginIsolated(screen.server, s.projectFolder, s.agent, s.providerId.takeIf { it.value != "subscription" }, onCopy = way == nebrio.model.common.AtStake.Safer.Copy)
    }

    /** Yes to the server's question; the change goes again with this confirmation (before it expires). */
    fun confirm() {
        val p = confirmFlow.value ?: return
        confirmFlow.value = null
        val i = screen.input()
        if (i.local(p.confirmation.expiresAt) < i.now) { presses.update { it + (p.change to Press.Failed(Words.confirmationExpired())) }; return }
        p.again(listOf(p.confirmation.id))
    }
    /** No: nothing is sent. */
    fun decline() {
        val p = confirmFlow.value ?: return
        confirmFlow.value = null
        presses.update { it + (p.change to Press.Done(Words.nothingChanged())) }
    }

    /** The answer to [ChangesPicture.trust]. No: the one that was begun, and stands at this question, ends. A conversation left meanwhile: nothing is sent. */
    fun trust(yes: Boolean) {
        val t = trustFlow.value ?: return
        if (!trustFlow.compareAndSet(t, null) || t.session != id) return
        if (yes) t.again(StartSession.Trust(t.question.id, t.question.digest)) else { presses.update { it + (t.change to Press.Done(Words.nothingChanged())) }; talk.endAtTrust(screen.server, t.question) }
    }
    /** Neither: the one begun waits with its question on the list. */
    fun trustLater() {
        val t = trustFlow.value ?: return
        if (t.question.sessionId == null) return trust(false)
        if (trustFlow.compareAndSet(t, null)) presses.update { it + (t.change to Press.Idle) }
    }
    private fun trustView(i: ViewedSession.Input): TrustView? = trustFlow.value?.takeIf { it.session == i.id }?.question?.let { q ->
        TrustView(q.folder, q.words, Words.trustYes(), Words.trustNo(), if (i.summary?.sealed != null) nebrio.isolated.WordsIsolated.trustOnlyIsolated else null) }

    // ---- the changes

    fun rename(name: String) {
        val n = name.trim()
        if (n.isEmpty() || n.length > MaxName) { presses.update { it + (Change.Rename to Press.Failed(Words.nameRule(MaxName))) }; return }
        change(Change.Rename, make = { r, c -> RenameSession(r, id, n, c) }) { if (it.taken == RenameSession.Taken.Later) Words.nameLater() else null }
    }

    /**
     * Searches the models: the list read is narrowed to those whose name, id or purpose holds the
     * words; with a provider, its catalogue is searched on the computer too (`models.list` `query`, PROTOCOL.md).
     * Empty words: all again.
     */
    fun searchModels(query: String) {
        val q = query.trim()
        modelQuery.value = q
        val s = screen.input().summary ?: return
        if (s.providerId.value != "subscription" && modelsFlow.value !is ModelsState.Unfetched) askModels(q.ifEmpty { null })
    }

    /** What the use reading says, for the line at the top; null until read. */
    internal fun used(): SessionUse? = useFlow.value?.first

    fun loadModels() { askModels(modelQuery.value.ifEmpty { null }.takeIf { screen.input().summary?.providerId?.value != "subscription" }) }

    private fun askModels(query: String?) {
        val s = screen.input().summary ?: return
        // Numbered: a search sent while another list is on its way is the one that lands, whichever answers last.
        val mine = synchronized(modelsAsked) {
            if (query == null && modelsFlow.value == ModelsState.Asking) return
            if (modelsFlow.value !is ModelsState.Got) modelsFlow.value = ModelsState.Asking
            modelsAsked.incrementAndGet()
        }
        screen.scope.launch {
            val got = when (val r = talk.send(screen.server, ListModels(RequestIds.next(), s.agent, s.providerId, query))) {
                is Sent.Ok -> ModelsState.Got(r.value)
                is Sent.Refused -> ModelsState.Failed(Words.refusal(r.refusal))
                is Sent.NotKnown -> ModelsState.Failed(WordsTalkPages.notRead)
                is Sent.NotSent -> ModelsState.Failed(talk.notSent(r.why, screen.input().serverName))
            }
            synchronized(modelsAsked) { if (modelsAsked.get() == mine) modelsFlow.value = got }
        }
    }

    /** Another model (null = the default again), and/or another effort. */
    fun setModel(model: String?, effort: String? = null, resetEffort: Boolean = false) = change(Change.Model, make = { r, c ->
        SetModel(r, id, if (model == null) SetModel.ResetToDefault else SetModel.To(model),
            when { resetEffort -> SetModel.ResetToDefault; effort != null -> SetModel.To(effort); else -> null }, c)
    }) { Words.applies(it.turnUnderway) }
    fun setEffort(effort: String?) = change(Change.Model, make = { r, c -> SetModel(r, id, null, effort?.let { SetModel.To(it) } ?: SetModel.ResetToDefault, c) }) { Words.applies(it.turnUnderway) }

    fun setCaution(caution: Caution) = change(Change.Caution, make = { r, c -> SetCaution(r, id, caution, c) }) { Words.applies(it.turnUnderway) }

    /** Clears the conversation: a fresh one, same folder; the screen and its box go there. */
    fun clear() = change(Change.Clear, make = { r, c -> ClearSession(r, id, c) }) { screen.followTo(it.sessionId); null }

    /** What going back to [entry] would undo, before anything is done. */
    fun goBackPreview(entry: EntryId) {
        val asking = GoBackView(entry.value, null, Press.OnItsWay)
        goBackFlow.value = asking
        screen.scope.launch {
            // Shown only while this very preview is still asked for: cancelled meanwhile, it doesn't come back.
            var undoes: String? = null
            val p = talk.pressOf(talk.send(screen.server, GoBackPreview(RequestIds.next(), id, entry)), screen.input().serverName, lost = WordsTalkPages.notRead) {
                undoes = Words.goBackPreview(it.willStop, it.filesKeepChanges); Press.Idle
            }
            goBackFlow.compareAndSet(asking, GoBackView(entry.value, undoes, p))
        }
    }
    fun cancelGoBack() { goBackFlow.value = null }
    /** Goes back: the message that was there returns to the box. */
    fun goBack() {
        val g = goBackFlow.value ?: return
        goBackFlow.value = null
        change(Change.GoBack, make = { r, c -> GoBack(r, id, EntryId(g.entry), c) }) { res ->
            val from = id
            screen.followTo(res.sessionId)
            if (res.text.isNotBlank() || res.attachments.isNotEmpty()) screen.box.intoBox(res.text, res.attachments, res.sessionId, before = true)
            if (res.bothRemain && from != res.sessionId) Words.bothRemain() else null
        }
    }

    /** The sheet for handing over opens: the other agent's models are read. What it could be told is the chat itself, so nothing is asked for that. */
    fun openHandOver() {
        val to = otherAgent(screen.input()) ?: return
        moveModels.value = ModelsState.Asking
        screen.scope.launch {
            moveModels.compareAndSet(ModelsState.Asking, when (val r = talk.send(screen.server, ListModels(RequestIds.next(), to, null, null))) {
                is Sent.Ok -> ModelsState.Got(r.value)
                is Sent.Refused -> ModelsState.Failed(Words.refusal(r.refusal))
                else -> ModelsState.Failed(Words.modelsNotRead())
            })
        }
    }
    fun closeHandOver() { moveModels.value = null }
    /** The server asks before anything is told (`hand_over`): who reads it, and how much it is. */
    fun moveAgent(tell: MoveAgent.Tell, model: String?, caution: Caution?) {
        moveModels.value = null
        change(Change.MoveAgent, make = { r, c -> MoveAgent(r, id, tell, model, caution, c) }) { screen.followTo(it.sessionId); null }
    }

    private fun otherAgent(i: ViewedSession.Input): AgentKind? = when (i.summary?.agent) { AgentKind.ClaudeCode -> AgentKind.Codex; AgentKind.Codex -> AgentKind.ClaudeCode; else -> null }

    private fun handOverView(i: ViewedSession.Input, m: ModelsState): HandOverView? {
        val to = otherAgent(i) ?: return null
        val copy = screen.chat.entries()
        val mine = copy?.entries.orEmpty().filterIsInstance<nebrio.model.chat.ChatEntry.Person>().filter { it.text.isNotBlank() }.sortedByDescending { it.order }
        return HandOverView(to,
            mine.take(HandOverFrom).map { e -> val words = Visible.line(e.text); val at = e.at?.let { Words.clockTime(i.local(it), i.now) }
                HandOverFromLine(e.id, words, at, WordsCommon.sentences(listOf(Words.tellFromSpoken(words), at))) },
            // An older one is there once the chat has been read that far up.
            Words.tellFromOlder.takeIf { copy?.reachedStart == false && mine.size <= HandOverFrom },
            Cautions.afterHandingOver(to),
            when (m) { is ModelsState.Got -> ModelSearch.view(m.list, "", null).copy(search = false); is ModelsState.Failed -> ModelsView(emptyList(), null, emptyList(), null, m.says)
                else -> ModelsView(emptyList(), null, emptyList(), null, Words.loading()) })
    }

    fun moveProvider(provider: ProviderId) = change(Change.MoveProvider, make = { r, c -> MoveProvider(r, id, provider, c) }) {
        screen.followTo(it.sessionId); if (it.copied) Words.movedAsCopy() else null
    }

    /** To another entry of the one list ([ChangesPicture.entries]). The server says first what goes along, who reads it and who is paid. */
    fun moveTo(entryId: String) {
        val i = screen.input(); val s = i.summary ?: return
        if (nebrio.manage.Entries.toMoveTo(s, i.view?.picture).none { it.entryId == entryId && it.offer.can }) { presses.update { it + (Change.MoveProvider to Press.Failed(nebrio.manage.WordsRunsOn.removedMeanwhile)) }; return }
        val at = id
        change(Change.MoveProvider, emptyList(), null, true, { r, c, t -> MoveTo(r, at, entryId, t, c) }) { screen.followTo(it.sessionId); if (it.handedOver) nebrio.isolated.WordsIsolated.handedOver else null }
    }

    fun stop() = change(Change.Stop, make = { r, c -> StopTurn(r, id, c) }) { if (it.already) Words.alreadyStopped() else null }
    fun end() = change(Change.End, make = { r, c -> EndJob(r, id, c) }) { null }
    /**
     * Picks up a session that runs elsewhere, or an isolated one that has ended, so this app can type to it (optionally in another caution).
     * [noInternet]: an isolated one goes on without the internet it had, for good; only after the person said so ([ChangesPicture.goWithout]).
     */
    fun pickUp(caution: Caution? = null, noInternet: Boolean = false) = withAccount(Change.PickUp) { a -> val at = id; change(Change.PickUp, emptyList(), null, true, { r, c, t -> PickUp(r, at, caution, c, a, t, noInternet) }) { got -> if (got.waits == null) screen.followTo(got.sessionId); got.waits?.let(nebrio.isolated.WordsIsolated::startWaits) } }
    fun goWithoutInternet() { if (screen.picture.value.changes.goWithout != null) pickUp(noInternet = true) }
    fun restart() = withAccount(Change.Restart) { a -> val at = id; change(Change.Restart, emptyList(), null, true, { r, c, t -> RestartInPlace(r, at, c, a, t) }) {
        it.goesOnAs?.let(screen::followTo); if (it.handedOver) nebrio.isolated.WordsIsolated.handedOver else null } }

    /** Asks which account first, when its own isn't the one in use ([ChangesPicture.account]); else goes as it always did. */
    private fun withAccount(c: Change, send: (String?) -> Unit) {
        if (accountQuestion(screen.input(), Proceed(c, null, send)) == null) send(null) else accountFlow.value = Proceed(c, null, send)
    }
    private fun accountQuestion(i: ViewedSession.Input, g: Proceed): AccountQuestion? = i.summary?.takeIf { i.live }?.let { SessionAccounts.question(it, i.view?.picture, WordsSessionAccounts.ask, g.chosen) }
    fun chooseAccount(accountId: String) { accountFlow.value?.let { g -> if (accountQuestion(screen.input(), g)?.choices?.any { it.accountId == accountId && it.offer.can } == true) accountFlow.value = Proceed(g.change, accountId, g.send) } }
    /** Yes to [drawn], the question as it was on the screen: one that reads differently by now sends nothing. */
    fun accountYes(drawn: AccountQuestion) {
        val g = accountFlow.value ?: return; val now = accountQuestion(screen.input(), g)
        if (now == drawn && !now.go.can) return
        accountFlow.value = null
        if (now == drawn) g.send(SessionAccounts.toSend(drawn)) else presses.update { it + (g.change to Press.Failed(WordsSessionAccounts.changed)) }
    }
    fun accountNo() { accountFlow.value = null }
    fun takeOff() = change(Change.TakeOff, make = { r, c -> TakeOff(r, id, c) }) { if (it.stillRunsInTerminal) Words.stillInTerminal() else null }
    /** Going on by itself: `when_clear`, `leave_it` or `now` (PROTOCOL.md §6.10). */
    fun settle(action: String) = change(Change.WhatNext, make = { r, c -> GoOnChange(r, id, action, c) }) { null }
    /** Puts back a file a sealed session set aside. */
    fun putBack(fileId: String) = change(Change.PutBack, make = { r, c -> PutBack(r, id, fileId, c) }) { null }
    /** Says that the person has dealt with what Nebrio couldn't (PROTOCOL.md `sealed.put_back`). The server looks there once more, and asks where it still lies. */
    fun dealtWith(fileId: String) = change(Change.PutBack, make = { r, c -> PutBack(r, id, fileId, c) }, yes = WordsSealing.dealtWith) { null }

    /** A stop's action, pressed. */
    fun stopAction(a: StopAction) {
        val s = screen.input().summary ?: return
        when (a.does) {
            StopAction.Does.CallOff -> settle("leave_it")
            StopAction.Does.Proceed -> settle("now")
            StopAction.Does.Arrange -> settle("when_clear")
            StopAction.Does.OtherModel -> loadModels()
            StopAction.Does.SignIn -> talk.whereabouts.open(if (screen.input().view?.picture?.accounts != null) LastScreen.Screen.AgentAccounts(screen.server, s.agent) else LastScreen.Screen.Accounts(screen.server, s.agent))
            StopAction.Does.OtherProvider, StopAction.Does.Accounts -> talk.whereabouts.open(LastScreen.Screen.Accounts(screen.server, s.agent))
            StopAction.Does.CopyCommand -> a.command?.let { talk.platform.clipboard.copy(it); talk.notes.say(Words.copied()) }
            StopAction.Does.TryAgain -> settle("now")
            StopAction.Does.Trouble -> a.trouble?.let { talk.standing.act(screen.server, it) }
        }
    }

    /** Reads what the session has used (`session.use`) now, unless it was read within the last minute. */
    fun refreshUse() = loadUseIfDue(opened = true)
    /** The latest asking, and the failures since an answer last came. */
    private var useAsked: LocalAt = 0
    private var useFailed = 0
    private val useLock = Any()
    private fun loadUseIfDue(opened: Boolean = useFlow.value == null) {
        val i = screen.input()
        val working = i.summary?.state is SessionState.Working
        // Check and mark in one step: the page being opened and the clock's tick at the same moment can't both pass and read twice.
        val go = synchronized(useLock) {
            val now = talk.clock.now(); val since = now - useAsked
            val due = when { useFailed > 0 -> minOf(USE_FAILED_MOST, USE_EVERY shl minOf(useFailed, 10)); opened -> USE_FRESH; working -> USE_EVERY; else -> Long.MAX_VALUE }
            (i.live && i.summary != null && since >= due).also { if (it) useAsked = now }
        }
        if (!go) return
        screen.scope.launch {
            val r = talk.send(screen.server, SessionUseRequest(RequestIds.next(), i.id))
            synchronized(useLock) { useFailed = if (r is Sent.Ok) 0 else useFailed + 1 }
            if (r is Sent.Ok) useFlow.value = r.value to talk.clock.now()
        }
    }

    // ---- the picture

    internal fun stopOffer(i: ViewedSession.Input): Offer {
        val s = i.summary ?: return Offer(false, null)
        return when {
            !i.live -> Offer.no(Words.notConnectedNothingSent(i.serverName))
            s.state !is SessionState.Working && s.turn == null -> Offer(false, null)
            !s.canStop -> Offer.no(s.howToStop ?: Words.stopAtTerminal())
            else -> Offer.Yes
        }
    }

    internal fun stopPicture(i: ViewedSession.Input): StoppedPicture? {
        val s = i.summary ?: return null
        val stop = s.stop ?: return null
        val actions = ArrayList<StopAction>()
        var title: String
        val lines = ArrayList<String>()
        when (val w = stop.wall) {
            is Wall.Account -> {
                val card = screen.troubleCard
                if (card != null) {
                    title = card.title; lines += card.lines
                    card.actions.forEach { a -> actions += StopAction(a.label, StopAction.Does.Trouble, a.command, a) }
                } else {
                    title = Words.accountSays(w.agent, w.trouble, w.says, i::local, i.now)
                    if (w.trouble is AccountHindrance.SignIn) actions += StopAction(Words.signIn(), StopAction.Does.SignIn, null)
                    else actions += StopAction(Words.openAccounts(), StopAction.Does.Accounts, null)
                }
            }
            is Wall.Model -> {
                title = Words.modelWallTitle(w.model.label)
                lines += Words.modelWall(w.why, w.endsAt?.let(i::local), i.now)
                actions += StopAction(Words.otherModel(), StopAction.Does.OtherModel, null)
                if (Feature.MoveProvider in i.features) actions += StopAction(Words.byAnotherProvider(), StopAction.Does.OtherProvider, null)
            }
            is Wall.Provider -> { title = Words.providerWallTitle(w.name); lines += Words.providerSays(w.trouble.kind, w.trouble.until?.let(i::local), i.now); actions += StopAction(Words.openAccounts(), StopAction.Does.Accounts, null) }
            is Wall.ProviderGone -> { title = Words.providerGoneTitle(w.name); lines += Words.providerGone(); actions += StopAction(Words.byAnotherProvider(), StopAction.Does.OtherProvider, null) }
            is Wall.Other -> { title = Words.troubleUnknown(s.agent); lines += w.says }
            is Wall.Unrecognised -> { title = Words.troubleUnknown(s.agent); lines += Words.stopUnknown() }
        }
        val carry = when (val c = stop.whatNext) {
            is WhatNext.ByItself -> {
                if (c.at?.let { i.local(it) <= i.now } == true) actions += StopAction(Words.startNow(), StopAction.Does.Proceed, null)
                actions += StopAction(Words.callOff(), StopAction.Does.CallOff, null)
                Words.willGoOn(c, c.at?.let(i::local), i.now, i.view?.picture?.facts?.can?.maySleep == true)
            }
            is WhatNext.Ready -> { actions.add(0, StopAction(Words.startNow(), StopAction.Does.Proceed, null)); Words.ready(c, i.local(c.lapsesAt), i.now) }
            is WhatNext.IfArranged -> { actions += StopAction(Words.arrange(), StopAction.Does.Arrange, null); c.says }
            is WhatNext.SomethingFirst -> Words.somethingFirst(c.first)
            is WhatNext.NotFromHere -> Words.notFromHere(c.agentSays?.let(Visible::line))
            is WhatNext.Unrecognised -> null
        }
        val p = presses.value[Change.WhatNext] ?: Press.Idle
        return StoppedPicture(title, lines, carry, if (i.live) actions else actions.filter { it.does == StopAction.Does.CopyCommand || it.does == StopAction.Does.Accounts || it.does == StopAction.Does.SignIn ||
                (it.does == StopAction.Does.Trouble && it.trouble?.does.let { d -> d != TroubleAction.Does.TryAgain && d != TroubleAction.Does.MoveSessions }) },
            p, Words.stopSpoken(title, lines, carry))
    }

    internal fun build(i: ViewedSession.Input): ChangesPicture {
        val s = i.summary ?: return ChangesPicture.None.copy(confirmation = confirmView())
        fun need(f: Feature?, extra: String? = null): Offer = when {
            !i.live -> Offer.no(Words.notConnectedNothingSent(i.serverName))
            f != null && f !in i.features -> Offer.no(Words.notOnThisServer())
            extra != null -> Offer.no(extra)
            else -> Offer.Yes
        }
        val watched = if (s.control == Control.Watches) Words.watchedPickUpFirst() else if (s.control == Control.Unknown) Words.controlUnknown() else null
        val sealedFiles = s.sealed?.setAside.orEmpty().map { SetAsideLine(it.id, it.path, it.why, Words.clockTime(i.local(it.at), i.now)) }
        val entries = nebrio.manage.Entries.of(i.view?.picture, s.agent)?.let { nebrio.manage.Entries.toMoveTo(s, i.view?.picture) }
        return ChangesPicture(
            entries = entries, rename = need(null), model = need(null, watched), caution = need(null, watched),
            cautions = Cautions.offered(s.agent, s.caution),
            clear = need(null, watched), goBack = need(Feature.GoBack, watched),
            moveAgent = need(Feature.MoveAgent, watched ?: otherAgent(i)?.let { to -> i.view?.picture?.agents?.get(to).let { a -> if (a == null) Words.agentNotReady(to) else a.notReady?.says } }),
            moveProvider = if (entries != null) need(Feature.RunsOn, watched ?: if (entries.isEmpty()) nebrio.manage.WordsRunsOn.moveNone else null) else need(Feature.MoveProvider, watched ?: if (s.agent != AgentKind.ClaudeCode) Words.providersClaudeOnly() else null),
            providers = i.view?.picture?.providers.orEmpty().filter { it.id != s.providerId }.map { it.id to it.name },
            stop = stopOffer(i),
            end = need(null, if (s.place == Place.BackgroundJob || s.place == Place.Server) null else Words.endOnlyJobs()),
            // Also an isolated one that has ended: the server goes on calling it its own.
            pickUp = if (s.control == Control.Watches || s.sealed?.more?.overBecause?.asIfItWaited == false) need(null) else Offer(false, null),
            restart = if (s.agentBehind || presses.value.values.any { it is Press.Failed && it.restart }) need(null) else Offer(false, null),
            takeOff = need(null),
            models = when (val m = modelsFlow.value) {
                is ModelsState.Got -> ModelSearch.view(m.list, modelQuery.value, s.model?.id)
                is ModelsState.Failed -> ModelsView(emptyList(), null, emptyList(), null, m.says)
                ModelsState.Asking -> ModelsView(emptyList(), null, emptyList(), null, Words.loading())
                ModelsState.Unfetched -> null
            },
            presses = presses.value,
            confirmation = confirmView(),
            goBackPreview = goBackFlow.value,
            handOver = moveModels.value?.let { m -> handOverView(i, m) },
            use = useFlow.value?.let { (u, at) -> usePicture(u, at, i) },
            setAside = sealedFiles,
            continuedAs = s.continuedAs?.let { Words.continuedAs(it.how, i.view?.picture?.sessions?.get(it.to)?.agent) },
            cameFrom = s.cameFrom?.let { Words.cameFrom(it.how) },
            account = accountFlow.value?.let { accountQuestion(i, it) }, trust = trustView(i),
            goWithout = (presses.value[Change.PickUp] as? Press.Failed)?.takeIf { it.offInternet }?.let { GoWithout(nebrio.isolated.WordsIsolated.goWithout, nebrio.isolated.WordsIsolated.goWithoutSays) },
        )
    }

    private fun confirmView(): ConfirmView? = confirmFlow.value?.let { p -> Confirms.view(p.confirmation, p.yes) }

    private fun usePicture(u: SessionUse, at: LocalAt, i: ViewedSession.Input): MemoryPicture {
        val mem = u.memory
        val share = (mem as? SessionUse.Memory.Share)
        val level = when {
            share == null -> MemoryPicture.Level.Unknown
            share.percent >= MemoryPicture.STRONG_AT -> MemoryPicture.Level.Strong
            share.percent >= MemoryPicture.WARN_AT -> MemoryPicture.Level.Warn
            else -> MemoryPicture.Level.Fine
        }
        return MemoryPicture(
            memory = when (mem) { is SessionUse.Memory.Share -> Words.memoryShare(mem.percent, mem.certain); is SessionUse.Memory.Unknown -> Words.memoryUnknown(mem.why) },
            percent = share?.percent, level = level,
            condense = share != null && share.percent >= MemoryPicture.STRONG_AT,
            tokens = u.tokens?.let { Words.tokensUsed(it.fresh, it.written, it.reread, it.output) },
            cost = u.cost?.let { Words.cost(it.amount, it.saidByAgent, it.partlyUnpriced) } ?: u.costUnsaid?.let(Words::costMissing),
            planWindows = if (u.usesPlanWindows) Words.usesPlanWindows() else null,
            readAt = Words.clockTime(at, i.now),
        )
    }

    companion object {
        /** The latest of the person's messages to begin a hand-over with: whoever means an older one means nearly all of it. */
        const val HandOverFrom = 40
        /**
         * Changes for which the agent has to be started again. Where it then asks about the folder anew, they are refused for
         * good, and only a restart puts that question to the person (PROTOCOL.md §6.3).
         */
        private val ASKS_AT_RESTART = setOf(Change.Caution, Change.MoveProvider)
        const val MaxName = nebrio.model.common.Limits.SESSION_NAME
        /** What a page shows on being opened without asking again. */
        const val USE_FRESH = 60_000L
        /** While the session works: in that time an evenly used window of five hours moves by one of the hundred parts its bar shows. At rest it uses nothing. */
        const val USE_EVERY = 3 * 60_000L
        /** The doubling stops at an hour: a window of five hours still gets a few readings. */
        const val USE_FAILED_MOST = 60 * 60_000L
    }
}

@Immutable
data class ChangesPicture(
    val rename: Offer, val model: Offer, val caution: Offer, val cautions: List<CautionLine>, val clear: Offer, val goBack: Offer,
    val moveAgent: Offer, val moveProvider: Offer, val providers: List<Pair<ProviderId, String>>, val stop: Offer, val end: Offer,
    val pickUp: Offer, val restart: Offer, val takeOff: Offer,
    val models: ModelsView?,
    val presses: Map<ChangePart.Change, Press>,
    /** The server asks for a yes, in its own words. */
    val confirmation: ConfirmView?,
    val goBackPreview: GoBackView?,
    /** Handing over to the other agent: what it could be told, and how it would begin; null: that sheet isn't open. */
    val handOver: HandOverView?,
    /** What it has used; null until read (nothing is shown when the server doesn't say). */
    val use: MemoryPicture?,
    val setAside: List<SetAsideLine>,
    val continuedAs: String?,
    val cameFrom: String?,
    /** It couldn't be picked up because it had the internet, which is off for isolated sessions now ([ChangePart.goWithoutInternet]). */
    val goWithout: GoWithout? = null,
    /** Which account it goes on with, asked before starting afresh or picking up; null: nothing to ask. */
    val account: AccountQuestion? = null,
    /** The agent asks whether the folder is trusted ([ChangePart.trust]); null: it doesn't. */
    val trust: TrustView? = null,
    /** What it can go on with, of the one list, in place of [providers]; null: the server has none, or the agent is another. */
    val entries: List<nebrio.manage.EntryPick>? = null,
) {
    companion object {
        private val no = Offer(false, null)
        val None = ChangesPicture(no, no, no, emptyList(), no, no, no, no, emptyList(), no, no, no, no, no, null, emptyMap(), null, null, null, null, emptyList(), null, null)
    }
}

@Immutable data class CautionLine(val caution: Caution, val label: String, val does: String, val current: Boolean, val warning: String?)
@Immutable data class ModelsView(
    val models: List<ModelLine>, val defaultMeans: String?, val efforts: List<String>, val note: String?, val says: String?,
    /** A search is offered once the list is long (more than [ModelSearch.Long]), or while one is in use. */
    val search: Boolean = false,
    val query: String = "",
    /** "5 of 14 models", or that none matches; null without a search. */
    val matches: String? = null,
    /** The name alone of the model meant by default: [defaultMeans] without "Default". */
    val usual: String? = null,
)

/** One way of narrowing a list of models, for a session's change and the new session's sheet. */
internal object ModelSearch {
    /** Up to here the list is seen whole on a phone; a longer one gets the field to search in. */
    const val Long = 10
    fun matches(c: nebrio.model.accounts.ModelChoice, q: String): Boolean = q.isBlank() || q.lowercase().split(' ').filter { it.isNotBlank() }.all { w ->
        c.model.label.lowercase().contains(w) || c.model.id.lowercase().contains(w) || c.purpose?.lowercase()?.contains(w) == true
    }
    fun view(list: nebrio.model.accounts.ModelsToPick, query: String, current: String?): ModelsView {
        val shown = list.models.filter { matches(it, query) }
        return ModelsView(shown.map { ModelLine(it.model.id, it.model.label, it.purpose, it.model.id == current, Words.modelNotes(it)) },
            Words.defaultModel(list.usual.label), list.efforts, list.gap, null, usual = list.usual.label,
            search = list.models.size > Long || query.isNotBlank(), query = query,
            matches = when { query.isBlank() -> null; shown.isEmpty() -> Words.noModelMatches(query); else -> Words.modelsFound(shown.size, list.models.size) })
    }
}
@Immutable data class ModelLine(val id: String, val label: String, val purpose: String?, val current: Boolean, val notes: String?)
/** [stakes]: what an agent that stops asking has in its hands here, a line each, under [stakesTitle]; [safer] stands beside the yes, not under it. Both empty for every other question. */
@Immutable data class ConfirmView(
    val says: String, val command: String?, val warning: String?, val yes: String, val no: String,
    val stakesTitle: String? = null, val stakes: List<String> = emptyList(), val safer: List<SaferWay> = emptyList(),
)
@Immutable data class SaferWay(val way: nebrio.model.common.AtStake.Safer, val label: String, val means: String)
@Immutable data class GoWithout(val label: String, val says: String)

/** The server's demand for a yes, as a session's page and the sheet for a new one show it. */
internal object Confirms {
    fun view(c: Confirmation, yes: String = Words.confirmYes(c.kind)): ConfirmView {
        val stakes = c.atStake?.let(Words::atStake).orEmpty()
        val safer = c.atStake?.safer.orEmpty().mapNotNull { w -> Words.safer(w)?.let { l -> SaferWay(w, l, Words.saferMeans(w).orEmpty()) } }
        return ConfirmView(c.says, c.command, c.warning, yes, Words.confirmNo(), Words.atStakeTitle.takeIf { stakes.isNotEmpty() }, stakes, safer)
    }
}

/** How freely an agent may act, as offered: by how much happens without the person, least first (PROTOCOL §1.8). */
internal object Cautions {
    private val Claude = listOf(Caution.PlanFirst, Caution.Ask, Caution.RefuseUnasked, Caution.AcceptEdits, Caution.OwnJudgement, Caution.SkipAsking)
    /** Without [Caution.ReadOnly], which no agent of today has: Codex asks before it writes, or it refuses (`contract/ts/accounts.ts`). */
    private val Codex = listOf(Caution.Ask, Caution.RefuseUnasked, Caution.AcceptEdits, Caution.SkipAsking)
    fun offered(agent: AgentKind?, now: Caution): List<CautionLine> = (if (agent == AgentKind.Codex) Codex else Claude).map { CautionLine(it, Words.caution(it) ?: "", Words.cautionDoes(it), it == now, Words.cautionWarning(it)) }
    /**
     * For an agent that takes over a conversation: it begins by asking, as the server has it where nothing is said. Not the one that skips asking, which is worth
     * a thought of its own, in the session once it is there. Nor, for Claude Code, the one that refuses what isn't allowed: nothing is allowed yet, so it would do nothing.
     */
    fun afterHandingOver(to: AgentKind): List<CautionLine> = offered(to, Caution.Ask).filter { it.caution != Caution.SkipAsking && !(to == AgentKind.ClaudeCode && it.caution == Caution.RefuseUnasked) }
}
@Immutable data class GoBackView(val entry: String, val undoes: String?, val press: Press)
/** What the other agent [to] could be told: all of it, what was said from one of the person's own messages on ([from], the latest first), or nothing. */
@Immutable data class HandOverView(val to: AgentKind, val from: List<HandOverFromLine>, val older: String?, val cautions: List<CautionLine>, val models: ModelsView)
@Immutable data class HandOverFromLine(val entry: EntryId, val words: String, val at: String?, val spoken: String)
@Immutable data class SetAsideLine(val id: String, val path: String, val why: String, val at: String)
@Immutable
data class MemoryPicture(val memory: String, val percent: Int?, val level: Level, val condense: Boolean, val tokens: String?, val cost: String?, val planWindows: String?, val readAt: String) {
    enum class Level { Fine, Warn, Strong, Unknown }
    companion object {
        /** The two marks every meter has, an allowance's as well (`atlas.MeterPoints`): one pair, so that a colour means the same everywhere. */
        const val WARN_AT = 75
        const val STRONG_AT = 90
    }
}

/** What a session stands still for and whether it goes on by itself (accounts 1.2, 1.5). */
@Immutable data class StoppedPicture(val title: String, val lines: List<String>, val whatFollows: String?, val actions: List<StopAction>, val press: Press, val spoken: String)
@Immutable data class StopAction(val label: String, val does: Does, val command: String?, val trouble: TroubleAction? = null) {
    /** [Trouble]: a button of the trouble's card ([trouble]), done by [nebrio.manage.Standing.act] for this session's server. */
    enum class Does { CallOff, Proceed, Arrange, OtherModel, OtherProvider, Accounts, SignIn, CopyCommand, TryAgain, Trouble }
}
