package nebrio.isolated

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import nebrio.changes.DiffPicture
import nebrio.changes.DiffShown
import nebrio.changes.Diffs
import nebrio.changes.WordsChanges
import nebrio.home.IsolatedCards
import nebrio.home.IsolatedWords
import nebrio.manage.*
import nebrio.model.changes.CommitItem
import nebrio.model.changes.DiffView
import nebrio.model.common.LocalAt
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.common.ShortText
import nebrio.model.connection.Feature
import nebrio.model.connection.ServerView
import nebrio.model.files.Download
import nebrio.model.sealed.*
import nebrio.model.sessions.SessionState
import nebrio.model.sessions.SessionSummary
import nebrio.model.wire.*
import nebrio.platform.AppPlatform
import nebrio.platform.Ticker
import nebrio.platform.sha256
import nebrio.talk.Offer
import nebrio.talk.Visible

/** The one patch handed to the system: kept while another app may still read it, gone when the next is fetched. */
class PatchShelf(private val blobs: nebrio.platform.Blobs) {
    private var last: String? = null
    internal fun next(name: String): String = synchronized(this) { last?.let(blobs::delete); last = name; name }
}

/** A place it talked to, or tried. [name] is the session's words: plain text, never a link and never a button (TS-49). */
@Immutable data class PlaceLine(val name: ShortText, val kind: String?, val times: String, val sent: String?, val refused: String?, val unusual: List<String>, val spoken: String)
/** [words]: the sum; "at least" where the count isn't whole. */
@Immutable data class PlacesPicture(val title: String, val words: String, val lines: List<PlaceLine>, val more: String?, val asOf: String?)
/** A question the program answered by itself: said as such, never as something the person did (TS-14). */
@Immutable data class AnsweredLine(val question: ShortText, val choice: ShortText, val how: String, val at: String, val spoken: String)
@Immutable data class LeftPicture(val words: String, val says: String?, val keptUntil: String?, val patch: Offer, val patchLabel: String, val press: Press)

/** One file of its work. [path] is drawn; [key] is what the functions take. [leftOut]: stays behind when laid on the folder. */
@Immutable data class WorkLine(val key: String, val path: String, val how: String, val from: String?, val counts: String?, val note: String?, val committed: Boolean, val marks: List<WorkMarkLine>, val picture: String?,
    val leftOut: Boolean, val choice: Offer, val opens: Boolean, val spoken: String)
@Immutable data class WorkMarkLine(val words: String, val says: String?)
@Immutable data class WorkCommitLine(val id: String, val short: String, val words: ShortText, val whose: String, val files: String, val counts: String, val at: String)
enum class BringWay { OnTop, Branch }
@Immutable data class WorkPicture(val asOf: String, val commits: List<WorkCommitLine>, val moreCommits: String?, val files: List<WorkLine>, val moreFiles: String?, val none: String?, val protection: String, val real: String, val sameFiles: List<String>,
    /** The look stopped early: said with the lists. */ val incomplete: String?, val way: BringWay, val onTop: Offer, val onTopSays: String, val branch: Offer, val branchSays: String, val branchName: String, val branchWrong: String?, val bring: Offer, val bringLabel: String, val bringPress: Press)

@Immutable data class IsolatedPicture(val title: String, val serverName: String, /** Why there is nothing: not on the list, an ordinary session, a server too old. */ val state: String?,
    val words: IsolatedWords?, val cameToEnd: String?, val finish: String?, val more: Offer, val moreLabel: String, val morePress: Press, val mayReach: List<String>?, val sends: String, val reached: PlacesPicture?, val tried: PlacesPicture?,
    val answeredAlone: List<AnsweredLine>, val left: LeftPicture?, val brought: String?, val pushed: String?,
    /** Reading its work; can't and no why: it worked in the folder itself, there is nothing to bring. */ val read: Offer, val readLabel: String, val readPress: Press, val work: WorkPicture?,
    /** After "it changed since you looked": what is different now. Gone with the next choice. */ val differs: List<String>, val diff: DiffPicture?,
    val push: Offer, val pushLabel: String, val discard: Offer, val discardLabel: String, val discardPress: Press, val question: YesQuestion?, val spoken: String,
    /** Whether what runs inside can use a sign-in, whole: always drawn (TS-88). Null: not an isolated session. */ val signIn: String? = null,
    /** Which image it runs in; null: the server didn't say. */ val image: String? = null,
    /** It does the work an agent asked a helper for; null: started for itself. */ val asHelper: AsHelperPicture? = null,
    /** What it takes of the computer; null: a server that doesn't count, or not an isolated session. */ val room: SessionRoom? = null,
    /** Names of the project's settings it runs without, in one sentence. */ val heldOff: String? = null, /** Its maker is held to by address alone. */ val makerUnread: String? = null,
    /** Its work was brought over just now and it has ended: the copy can go ([IsolatedScreen.throwCopy], [IsolatedScreen.keepCopy]). */ val copyDone: String? = null,
    /** Why it ended badly, in the agent's or the server's words; drawn beside the way to pick it up. */ val failure: ShortText? = null)

/**
 * What one session takes. [near]: it will soon be ended for want of room; [most]: its largest folders. [sizes]: what it can be given
 * instead ([IsolatedScreen.moreRoom]), offered once it is short; it starts nothing by itself ([usedUp]: picking it up comes next).
 */
@Immutable data class SessionRoom(val used: String, val near: Boolean, val part: Float?, val memory: String, val memoryStops: String?, val mostTitle: String, val most: List<RoomLine>, val usedUp: Boolean, val moreTitle: String, val moreSays: String, val sizes: List<DiskOffer>, val press: Press)
@Immutable data class RoomLine(val where: ShortText, val size: String)

/**
 * One isolated session: its end, more time, what it reached, for whom it runs, and its work: read, compared, brought into the
 * project, fetched as a patch, thrown away. What is brought is exactly what was on the screen (TS-10): every press sends the
 * digest and the real folder's mark of the look the person has in front of them.
 */
class IsolatedScreen internal constructor(private val link: ServerLink, val server: ServerKey, val session: SessionId, private val platform: AppPlatform, private val ticker: Ticker, private val shelf: PatchShelf, parent: CoroutineScope) : ScreenMind(parent) {
    private val zone = platform.device.zone
    private val blobs = platform.blobs
    private data class Open(val n: Long, val path: String, val commit: String?, val digest: String, val view: DiffView? = null, val refused: String? = null, val canRetry: Boolean = false, val before: String? = null, val beforeFailed: Boolean = false, val after: String? = null, val afterFailed: Boolean = false)
    /** [put]: marked files the person put in; [out]: unmarked ones they left out. */
    private data class Local(val work: SealedWork? = null, val put: Set<String> = emptySet(), val out: Set<String> = emptySet(), val way: BringWay? = null, val branch: String? = null, val differs: List<String> = emptyList(), val open: Open? = null,
        /** What the server said against the branch's name; gone with the next letter. */ val branchRefused: String? = null, /** Its work was brought from this page just now. */ val broughtNow: Boolean = false)
    private val local = MutableStateFlow(Local())
    private val doing = Doing(scope, link, server)
    private val view = link.viewOrNull(server)
    private var turn = 0L
    private var diffing: Job? = null

    val picture: StateFlow<IsolatedPicture> = combine(view, local, doing.presses, doing.question, ticker.now) { v, l, p, q, now -> draw(v, l, p, q, now) }
        .stateIn(scope, kotlinx.coroutines.flow.SharingStarted.Eagerly, draw(view.value, local.value, emptyMap(), null, ticker.now.value))

    private fun summary(v: ServerView?) = v?.picture?.sessions?.get(session)
    private fun has(v: ServerView?, f: Feature) = v?.picture?.facts?.features?.contains(f) == true

    private fun draw(v: ServerView?, l: Local, ps: Map<String, Press>, q: YesQuestion?, now: LocalAt): IsolatedPicture {
        val name = v?.name ?: WordsCommon.theServer
        val s = summary(v); val x = s?.sealed
        fun p(k: String) = ps[k] ?: Press.Ready
        val live = v?.live == true
        val none = Offer(false, null)
        fun offer(f: Feature?, key: String): Offer = when { x == null || v == null || f != null && !has(v, f) -> none; !live -> Offer.no(WordsCommon.notConnected(name)); p(key).busy -> none; else -> Offer.Yes }
        val words = if (s != null && v != null) IsolatedCards.of(s, v::local, now, true) else null
        x?.endsAt?.let { tick(v!!.local(it), now) }; x?.more?.finishesAt?.let { tick(v!!.local(it), now) }
        val state = when { v == null -> WordsCommon.forgotten(); s == null -> WordsIsolated.notListed; x == null -> WordsIsolated.ordinary; else -> null }
        val m = x?.more
        val asHelper = x?.inPlaceOf?.let { i ->
            (i.waits as? InPlaceOf.Waits.Nobody)?.let { n -> tick(v!!.local(n.endsAt), now) }
            AsHelper.of(s, i, v!!, now, zone, offer(null, "keep"), p("keep"), if (s.canStop) offer(null, "stop") else none, p("stop"))
        }
        val more = offer(Feature.IsolatedChoices, "more").let { o -> when { m?.moreMinutes == null || x.endsAt == null || m.overBecause != null -> none; m.moreMinutes <= 0 -> Offer.no(WordsIsolated.noMoreTime); else -> o } }
        val copy = x?.copy
        // Only while it isn't at work: a copy that is being written to can't be read as one piece.
        val atWork = s?.state is SessionState.Working || s?.state is SessionState.Unrecognised
        val read = offer(null, "read").let { o -> if (copy == null) none else if (o.can && atWork) Offer.no(WordsIsolated.waitsForEnd) else o }
        val left = x?.leftWork?.let { w ->
            LeftPicture(WordsIsolated.left(w), (w as? LeftWork.NotKept)?.says?.takeIf { it.isNotBlank() }, (w as? LeftWork.Kept)?.let { WordsIsolated.keptUntil(WordsCommon.date(v!!.local(it.keptUntil), zone, now)) },
                if (w is LeftWork.Kept) offer(null, "patch") else none, WordsIsolated.patch, p("patch"))
        }
        val pushed = copy?.pushed?.let { WordsIsolated.pushedTo(Visible.line(it.host), Visible.line(it.branch), it.pull?.number) }
        val work = l.work?.let { work(it, l, v, s, now, p("bring"), offer(null, "bring"), atWork) }
        return IsolatedPicture(WordsIsolated.session, name, state, words, WordsIsolated.endSaid(m?.overBecause), WordsIsolated.finish(m?.finish?.takeIf { m.overBecause == null }), more, WordsIsolated.moreTime(minOf(IsolatedLimits.MORE_MINUTES, m?.moreMinutes ?: IsolatedLimits.MORE_MINUTES)), p("more"),
            m?.mayReach?.map(Visible::line), WordsIsolated.sends(x), m?.reached?.let { reached(it, v!!, now) }, x?.tried?.let(::tried),
            x?.answeredAlone.orEmpty().map { a -> val at = WordsCommon.moment(v!!.local(a.at), now, zone); AnsweredLine(a.question, a.choice, WordsIsolated.answered(a), at, "${a.question.text}: ${a.choice.text}. ${WordsIsolated.answered(a)}, $at") },
            left, words?.brought, pushed, read, if (l.work == null) WordsIsolated.work else WordsIsolated.readAgain, p("read"), work, l.differs, l.open?.let(::diff),
            offer(Feature.IsolatedPush, "push").let { o -> if (copy == null || l.work?.let(::nothing) == true) none else if (o.can && atWork) Offer.no(WordsIsolated.waitsForEnd) else o }, WordsIsolated.push,
            offer(null, "discard").let { o -> if (copy == null) none else if (o.can && atWork) Offer.no(WordsIsolated.waitsForEnd) else o }, WordsIsolated.discard, p("discard"), q,
            WordsCommon.sentences(WordsIsolated.session, state, words?.spoken, WordsIsolated.endSaid(m?.overBecause), asHelper?.spoken),
            m?.let { it.signIn ?: SealedRunMore.SignIn.Unknown }?.let(WordsIsolated::signIn), m?.image?.let(WordsIsolated::imageOf), asHelper,
            x?.more?.room?.takeIf { has(v, Feature.IsolatedRoom) }?.let { room(it, x, offer(Feature.IsolatedRoom, "room"), p("room")) }, m?.heldOff?.takeIf { it.isNotEmpty() }?.let(WordsIsolated::heldOff),
            if (m?.makerUnread == true) WordsIsolated.makerUnread(s.agent) else null, if (l.broughtNow && copy != null && m?.overBecause != null) WordsIsolated.copyDone else null,
            if (x == null) null else (s.state as? SessionState.Resting)?.failure)
    }

    private fun room(r: SealedRoom, x: SessionSummary.Sealed, can: Offer, press: Press): SessionRoom {
        val up = r.disk as? RoomSize.UpTo; val used = r.usedBytes
        val full = x.more.overBecause == SealedRunMore.OverBecause.RoomUsedUp
        val larger = if (!full && !r.near || up == null) emptyList() else RoomSize.Disk.filter { it > up.gb }.map { RoomSize.UpTo(it) } + RoomSize.NoLimit
        return SessionRoom(WordsIsolated.used(r), r.near || full, if (up == null || used == null) null else (used / (up.gb * 1024.0 * 1024 * 1024)).toFloat().coerceIn(0f, 1f), WordsIsolated.memoryOf(r.memory),
            r.memoryStops?.let(WordsIsolated::memoryStops), WordsIsolated.roomMost, r.most.map { RoomLine(it.where, WordsCommon.size(it.bytes)) }, full, WordsIsolated.moreRoom, WordsIsolated.moreRoomSays, larger.map { DiskOffer(it, WordsIsolated.size(it), false, can) }, press)
    }

    /** Another size of disk for this one; it goes on when it is picked up. */
    fun moreRoom(size: RoomSize) {
        if (picture.value.room?.sizes?.firstOrNull { it.size == size }?.offer?.can != true) return
        doing.go("room", { _: Any? -> WordsIsolated.moreRoomGiven(size) }, noAsk) { y -> link.act(server, y) { id, c -> GiveMoreRoom(id, session, size, c) } }
    }
    fun keepCopy() = local.update { it.copy(broughtNow = false) }
    /** Its work was brought over just now: the copy goes, after the server's own question if it finds something in it. */
    fun throwCopy() { if (picture.value.copyDone != null) discard() }

    private fun tick(at: LocalAt, now: LocalAt) { if (at > now) ticker.at(now + ((at - now - 1) % 60_000L) + 1) }

    private fun reached(r: SealedReached, v: ServerView, now: LocalAt) = PlacesPicture(WordsIsolated.reachedTitle, WordsIsolated.reached(r), r.places.sortedWith(compareBy({ it.unusual.isEmpty() }, { -it.sentBytes })).map { p ->
        val kind = WordsIsolated.kind(p.kind); val times = WordsCommon.plural(p.times.toLong(), "time"); val sent = if (p.sentBytes > 0) WordsIsolated.sent(WordsCommon.size(p.sentBytes)) else null
        val refused = if (p.refused > 0) WordsIsolated.keptOut(p.refused, p.why?.let(WordsIsolated::why)) else null
        val odd = p.unusual.map(WordsIsolated::unusual)
        PlaceLine(p.name, kind, times, sent, refused, odd, listOfNotNull(p.name.text, kind, times, sent, refused).plus(odd).joinToString(", "))
    }, (r.placesTotal - r.places.size).takeIf { it > 0 }?.let(WordsIsolated::more), WordsCommon.ago(v.local(r.at), now))
    private fun tried(t: SealedTried) = PlacesPicture(WordsIsolated.triedTitle, WordsIsolated.tried(t), t.places.map { p ->
        val kind = if (p.kind == SealedTried.Kind.MakersWeb) WordsIsolated.makersWeb else null; val times = WordsCommon.plural(p.times.toLong(), "time")
        PlaceLine(p.name, kind, times, null, null, emptyList(), listOfNotNull(p.name.text, kind, times).joinToString(", ")) }, null, null)

    /** Read whole, and there is nothing in it: nothing to push either. */
    private fun nothing(w: SealedWork) = w.filesTotal == 0 && w.commitsTotal == 0 && w.incomplete == null

    private fun leftOut(f: WorkFile, l: Local) = f.closed || if (f.startsLeftOut) f.path !in l.put else f.path in l.out

    private fun work(w: SealedWork, l: Local, v: ServerView?, s: SessionSummary?, now: LocalAt, press: Press, can: Offer, atWork: Boolean): WorkPicture {
        val files = w.files.sortedBy { !it.startsLeftOut }
        val way = way(w, l)
        val lines = files.map { f ->
            val marks = f.marks.map { WorkMarkLine(WordsIsolated.marksOf(it), it.says.takeIf { t -> t.isNotBlank() }) }
            val out = f.closed || way == BringWay.OnTop && leftOut(f, l)
            val how = WordsChanges.how(f.how); val from = f.from?.let(WordsChanges::from)
            WorkLine(f.path, Visible.line(f.path), how, from, WordsChanges.counts(f.added, f.removed), if (f.closed) WordsChanges.closedFile else if (f.binary) WordsChanges.notText else null, f.committed, marks,
                if (f.marks.any { it.kind == WorkMark.Kind.PictureTaken }) WordsIsolated.picture else null, out, if (f.closed || way == BringWay.Branch) Offer(false, null) else Offer.Yes, !f.closed,
                listOfNotNull(Visible.line(f.path), how, from, WordsChanges.countsSpoken(f.added, f.removed), marks.joinToString(", ") { it.words }.ifBlank { null }, if (out) WordsIsolated.leftOut else null).joinToString(", "))
        }
        val notAll = w.filesTotal - w.files.size
        // Marked files come first: when the list is cut among them, one may be there that nobody saw.
        val unseen = notAll > 0 && files.lastOrNull()?.startsLeftOut == true
        // More files than are looked at: they can't be laid on top one by one, but the whole of it can come as a branch.
        val overMany = overMany(w)
        val short = w.incomplete != null && !overMany
        val onTop = when { short -> Offer.no(WordsIsolated.withCutText); overMany -> Offer.no(cut(w)!!); !w.real.canLayOnTop -> Offer.no(WordsIsolated.real(w.real)); unseen -> Offer.no(WordsIsolated.onlyAsBranch); else -> Offer.Yes }
        val branch = when { short -> Offer.no(WordsIsolated.withCutText); w.filesTotal > 0 && !w.canBranch -> Offer.no(WordsIsolated.real(w.real)); else -> Offer.Yes }
        val nameWrong = if (way != BringWay.Branch) null else if (branchName(w, l).isBlank()) WordsIsolated.branchName else l.branchRefused
        val bring = when {
            !can.can -> can; atWork -> Offer.no(WordsIsolated.waitsForEnd); short -> onTop; w.filesTotal == 0 -> Offer.no(WordsIsolated.changedNothing)
            way == BringWay.OnTop && !onTop.can -> onTop; way == BringWay.Branch && !branch.can -> branch; nameWrong != null -> Offer.no(nameWrong)
            way == BringWay.OnTop && notAll <= 0 && w.files.all { leftOut(it, l) } -> Offer.no(WordsIsolated.nothingChosen); else -> Offer.Yes
        }
        return WorkPicture(WordsCommon.ago(v?.local(w.readAt) ?: w.readAt, now), w.commits.map { commit(it, v, now) }, (w.commitsTotal - w.commits.size).takeIf { it > 0 }?.let(WordsIsolated::more), lines, notAll.takeIf { it > 0 }?.let(WordsIsolated::more),
            if (w.filesTotal == 0 && w.incomplete == null) WordsIsolated.changedNothing else null, WordsIsolated.protection(w.protectedList), WordsIsolated.real(w.real), w.real.sameFiles.map(Visible::line) + listOfNotNull((w.real.sameFilesTotal - w.real.sameFiles.size).takeIf { it > 0 }?.let(WordsIsolated::more)),
            cut(w), way, onTop, WordsIsolated.onTopSays, branch, WordsIsolated.branchSays, branchName(w, l), nameWrong, bring, WordsIsolated.bringYes, press)
    }
    private fun commit(c: CommitItem, v: ServerView?, now: LocalAt) = WorkCommitLine(c.id, c.short, c.firstLine, WordsChanges.commitWhose, WordsChanges.commitFiles(c.files), WordsChanges.counts(c.added, c.removed)!!, WordsCommon.moment(v?.local(c.at) ?: c.at, now, zone))
    private fun overMany(w: SealedWork) = w.incomplete?.why == nebrio.model.changes.Incomplete.Why.TooManyFiles
    /** Why the look stopped early, and what can still be done; the server's own sentence says both when there were too many files. */
    private fun cut(w: SealedWork): String? = w.incomplete?.let { i -> if (overMany(w)) Visible.line(i.says).ifBlank { WordsIsolated.pastReading } else WordsChanges.incomplete(i) + " " + WordsIsolated.withCutText }
    private fun way(w: SealedWork, l: Local) = l.way ?: if (onlyBranch(w)) BringWay.Branch else BringWay.OnTop
    private fun onlyBranch(w: SealedWork) = w.canBranch && !w.canLayOnTop
    private fun branchName(w: SealedWork, l: Local) = l.branch ?: ("nebrio/" + w.sessionId.value.lowercase().filter { it.isLetterOrDigit() || it == '-' }.take(24).trim('-'))

    private fun diff(o: Open): DiffPicture {
        val shown = when { o.refused != null -> DiffShown.Refused(o.refused, o.canRetry); o.view == null -> DiffShown.Opening(WordsChanges.opening); else -> Diffs.shown(o.view, o.commit != null, o.before, o.beforeFailed, o.after, o.afterFailed) }
        val path = Visible.line(o.path); val against = if (o.commit == null) WordsIsolated.sinceStart else WordsIsolated.inCommit(o.commit.take(7))
        val stale = if (local.value.work?.digest != o.digest) WordsChanges.changedSince else null
        val from = (o.view as? DiffView.Text)?.from?.let(WordsChanges::from)
        return DiffPicture(path, null, from, against, shown, stale, listOfNotNull(path, against, (shown as? DiffShown.Says)?.words ?: (shown as? DiffShown.Refused)?.words, stale).joinToString(". "),
            WordsIsolated.picture.takeIf { local.value.work?.files?.firstOrNull { f -> f.path == o.path }?.marks?.any { it.kind == WorkMark.Kind.PictureTaken } == true })
    }

    // ---- doing

    private val noAsk: (nebrio.model.common.Confirmation) -> Triple<String, String, String> = { Triple(it.says, WordsIsolated.yes, WordsCommon.keepAsIs) }

    /** A message to it makes it the person's: it ends with its time, as any other. */
    fun keepRunning() {
        if (picture.value.asHelper?.keep?.can != true) return
        val message = nebrio.model.common.MessageId(nebrio.sending.RequestIds.next().value)
        doing.go("keep", { _: Any? -> WordsIsolated.kept }, noAsk) { y -> link.act(server, y) { id, c -> SendMessage(id, session, message, WordsIsolated.keepMessage, emptyList(), null, null, null, null, c, if (platform.device.desktop) "desktop" else "app") } }
    }
    fun stop() {
        if (picture.value.asHelper?.stop?.can != true) return
        doing.go("stop", { _: Any? -> "" }, noAsk) { y -> link.act(server, y) { id, c -> StopTurn(id, session, c) } }
    }

    fun moreTime() {
        if (!picture.value.more.can) return
        val ends = summary(view.value)?.sealed?.endsAt ?: return
        doing.go("more", { t: MoreTime -> WordsIsolated.moreGiven(WordsCommon.clock(view.value?.local(t.endsAt) ?: t.endsAt, zone)) }, noAsk, ended = { a ->
            if (a is Acted.Refused && a.refusal.cause == Refusal.Cause.Stale) doing.put("more", Press.Refused(WordsIsolated.moreStale, false))
        }, refused = { r -> r.says.takeIf { r.cause == Refusal.Cause.Gone && it.isNotBlank() } }) { y -> link.act(server, y) { id, c -> GiveMoreTime(id, session, ends, if (platform.device.desktop) "desktop" else "app", c) } }
    }

    /** Reads its work, or reads it again. The person's choices for files that are as they were are kept. */
    fun read() { if (picture.value.read.can) look(null) }
    private fun look(why: String?) {
        doing.no()
        doing.go("read", { _: SealedWork -> "" }, noAsk, ended = { a -> if (a is Acted.Ok) { took(a.value, why); doing.clear("read") } }) { y -> link.act(server, y) { id, c -> ReadSealedWork(id, session, c) } }
    }
    private fun took(w: SealedWork, why: String?) = local.update { l ->
        val old = l.work
        val same = old?.files.orEmpty().toSet().intersect(w.files.toSet()).map { it.path }.toSet()
        l.copy(work = w, put = l.put intersect same, out = l.out intersect same, differs = if (why == null) emptyList() else listOf(why) + (old?.let { differs(it, w) } ?: emptyList()).ifEmpty { listOf(WordsIsolated.sameAgain) }, way = l.way?.takeIf { it == BringWay.Branch || !onlyBranch(w) }, branchRefused = null)
    }
    private fun differs(a: SealedWork, b: SealedWork): List<String> {
        val was = a.files.associateBy { it.path }; val now = b.files.associateBy { it.path }
        val names = (now.keys - was.keys).map { WordsIsolated.isNew(Visible.line(it)) } + (was.keys - now.keys).map { WordsIsolated.noLonger(Visible.line(it)) } + now.values.filter { f -> was[f.path]?.let { it != f } == true }.map { WordsIsolated.isOther(Visible.line(it.path)) }
        return listOfNotNull(if (a.real.copy(folder = "") != b.real.copy(folder = "")) WordsIsolated.real(b.real) else null, (b.commitsTotal - a.commitsTotal).takeIf { it != 0 }?.let { if (it > 0) WordsIsolated.moreCommits(it) else WordsIsolated.fewerCommits }) +
            names.take(DIFFERS_NAMED) + listOfNotNull((names.size - DIFFERS_NAMED).takeIf { it > 0 }?.let(WordsIsolated::more), if (names.isEmpty() && a.digest != b.digest && a.real == b.real) WordsIsolated.sameLines else null)
    }

    /** Puts a file in, or leaves it out, when the work is laid on the folder. A question that is open is about the older choice, and goes. */
    fun leaveOut(key: String, out: Boolean) {
        val f = local.value.work?.files?.firstOrNull { it.path == key } ?: return
        if (f.closed) return
        doing.no()
        local.update { l -> if (f.startsLeftOut) l.copy(put = if (out) l.put - key else l.put + key) else l.copy(out = if (out) l.out + key else l.out - key) }
    }
    fun way(w: BringWay) { doing.no(); local.update { it.copy(way = w) } }
    fun branchName(name: String) { doing.no(); local.update { it.copy(branch = name.replace("\n", ""), branchRefused = null) } }

    /** Asks the server, whose question names both folders; what goes is what is on the screen now (TS-10). */
    fun bring() {
        val p = picture.value.work ?: return
        val l = local.value; val w = l.work ?: return
        if (!p.bring.can) return
        val how = if (way(w, l) == BringWay.OnTop) BringHow.OnTop(w.files.filter { !it.closed && leftOut(it, l) }.map { it.path }) else BringHow.Branch(branchName(w, l).trim())
        local.update { it.copy(differs = emptyList()) }
        doing.go("bring", { b: Brought -> WordsIsolated.brought(b) }, { Triple(WordsIsolated.bringAsk, WordsIsolated.bringYes, WordsCommon.keepAsIs) }, ended = { a ->
            if (a is Acted.Ok) local.update { it.copy(broughtNow = true) }
            val r = (a as? Acted.Refused)?.refusal
            if (r != null && (r.cause == Refusal.Cause.Stale || r.cause == Refusal.Cause.FolderChanged)) { doing.clear("bring"); look(r.says.ifBlank { WordsIsolated.differs }) }
            // Too much to lay on the folder: the branch is chosen, and the person presses again.
            if (r?.cause == Refusal.Cause.TooLarge && how is BringHow.OnTop) local.update { it.copy(way = BringWay.Branch) }
            if (r?.cause == Refusal.Cause.Invalid && r.field == "how.name") { doing.clear("bring"); local.update { it.copy(branchRefused = Visible.line(r.says)) } }
        }) { y -> link.act(server, y) { id, c -> BringSealedWork(id, session, w.digest, w.real.mark, how, c) } }
    }

    fun discard() {
        if (!picture.value.discard.can) return
        doing.go("discard", { _: Any? -> WordsIsolated.discarded }, { Triple(WordsIsolated.discardAsk, WordsIsolated.discardYes, WordsCommon.keepAsIs) }, ended = { a -> if (a is Acted.Ok) { closeDiff(); local.update { Local() } } }) { y -> link.act(server, y) { id, c -> DiscardSealedWork(id, session, c) } }
    }

    /** What the session left, as a patch. The ticket is good for one fetch; unless the bytes are those the server spoke of, nothing is handed on to the system. */
    fun patch(purpose: Download.Purpose = Download.Purpose.Save) {
        if (picture.value.left?.patch?.can != true) return
        if (!doing.take("patch")) return
        scope.launch {
            doing.put("patch", when (val a = link.act(server) { id, c -> OpenSealedPatch(id, session, c) }) {
                is Acted.Ok -> {
                    val t = a.value
                    val blob = shelf.next("view-" + t.sha256.lowercase().filter { it in "0123456789abcdef" }.take(24).ifEmpty { "0" })
                    val here = Diffs.fetch(link, server, blobs, blob, t.ticket, patch = true)
                    val name = Visible.line(t.name).substringAfterLast('/').substringAfterLast('\\').ifBlank { "work.patch" }
                    if (!here) Press.Refused(WordsIsolated.patchCut, true)
                    else if (blobs.size(blob) != t.bytes || blobs.sha256(blob) != t.sha256.lowercase()) { blobs.delete(blob); Press.Refused(WordsIsolated.patchWrong, true) }
                    else if (platform.outside.handOver(blob, name, "text/x-patch", purpose)) Press.Done(WordsIsolated.patchReady) else Press.Refused(WordsIsolated.patchNowhere, true)
                }
                else -> a.press(doing.serverName, "")
            })
        }
    }

    /** One file since it began, or ([commit]) what one commit did to it. A closed one isn't asked for. */
    fun open(key: String, commit: String? = null) {
        val w = local.value.work ?: return
        if (w.files.any { it.path == key && it.closed }) return
        closeDiff()
        val n = synchronized(this) { ++turn }
        fun put(f: (Open) -> Open) = local.update { l -> if (l.open?.n == n) l.copy(open = f(l.open)) else l }
        local.update { it.copy(open = Open(n, key, commit, w.digest)) }
        diffing = scope.launch {
            when (val a = link.act(server) { id, c -> ReadSealedWorkDiff(id, session, w.digest, key, commit, c) }) {
                is Acted.Ok -> { put { it.copy(view = a.value) }; (a.value as? DiffView.Picture)?.let { d ->
                    val names = listOf("diff-iso-$n-before", "diff-iso-$n-after").map { "$it-${System.identityHashCode(this@IsolatedScreen)}" }
                    try {
                        d.before?.let { s -> val ok = Diffs.fetch(link, server, blobs, names[0], s.ticket); put { it.copy(before = names[0].takeIf { ok }, beforeFailed = !ok) } }
                        d.after?.let { s -> val ok = Diffs.fetch(link, server, blobs, names[1], s.ticket); put { it.copy(after = names[1].takeIf { ok }, afterFailed = !ok) } }
                    } finally { if (!kotlin.coroutines.coroutineContext.isActive || local.value.open?.n != n) names.forEach(blobs::delete) }
                } }
                else -> {
                    val why = a.notRead(doing.serverName); val stale = (a as? Acted.Refused)?.refusal?.cause == Refusal.Cause.Stale
                    put { it.copy(refused = if (stale) WordsChanges.changedSince else why?.says, canRetry = why?.canRetry == true) }
                }
            }
        }
    }
    fun closeDiff() { diffing?.cancel(); local.value.open?.let { o -> listOfNotNull(o.before, o.after).forEach(blobs::delete) }; local.update { it.copy(open = null) } }

    fun yes() = doing.yes()
    fun no() = doing.no()
    override fun close() { closeDiff(); super.close() }

    private companion object {
        /** Names said one by one of what is different since the last look: two phone screens; the rest is a number. */
        const val DIFFERS_NAMED = 20
    }
}
