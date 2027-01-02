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
import nebrio.manage.*
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.common.ShortText
import nebrio.model.connection.Feature
import nebrio.model.connection.ServerView
import nebrio.model.device.SessionAt
import nebrio.model.sealed.*
import nebrio.model.wire.PushSealedWork
import nebrio.model.wire.ReadPushProposal
import nebrio.platform.Outside
import nebrio.talk.Offer
import nebrio.talk.Visible
import nebrio.window.OwnerMind
import java.text.Normalizer

/** A file that starts left out, as the server marked it. */
@Immutable data class PushFile(val key: String, val path: String, val leftOut: Boolean, val choice: Offer, val runsThere: Boolean)
@Immutable data class PushMessage(val id: String, val message: ShortText)
/**
 * The page before anything leaves. [title] and [text] are the boxes: what stands in them is sent, byte for byte (TS-74). [draft] says
 * whose words they were; [hidden] what was taken out of them; [names] words that may call people there.
 */
@Immutable data class PushingPicture(val pageTitle: String, val state: String?, val again: String?, val place: String?, val placeNote: String?, val cannot: String?, val cannotSays: String?, val author: String?, val draft: String, val branch: String, val title: String, val titleWrong: String?, val text: String,
    val hidden: String?, val names: List<String>, val namesSays: String?, val commits: PushCommits, val commitsSays: Map<PushCommits, String>, val messages: List<PushMessage>, val files: String, val marked: List<PushFile>, val closed: List<String>, val runsThere: String?,
    val pull: Offer, val pullOn: Boolean, val pullLabel: String, val base: String, val draftPull: Boolean, val push: Offer, val pushLabel: String, val press: Press, val leave: String?, val question: YesQuestion?,
    /** The address of the pull request, whole: opened only by a press ([PushScreen.openPull]). */ val pullAddress: String?, val spoken: String)

/** Pushes on their way outlive the page they were pressed on; one at a time for a session, and never sent again by itself. */
class Pushes internal constructor(internal val scope: CoroutineScope) {
    internal data class Going(val press: Press, val pushed: Pushed? = null)
    private val flow = MutableStateFlow<Map<SessionAt, Going>>(emptyMap())
    internal val now: StateFlow<Map<SessionAt, Going>> get() = flow
    internal fun begin(at: SessionAt): Boolean { while (true) { val m = flow.value; if (m[at]?.press?.busy == true) return false; if (flow.compareAndSet(m, m + (at to Going(Press.OnItsWay)))) return true } }
    internal fun put(at: SessionAt, g: Going?) = flow.update { if (g == null) it - at else it + (at to g) }
}

/** Pushing the work of an isolated session: what stands in the boxes is what goes, after the owner and the server were asked (TS-69, TS-74). */
class PushScreen internal constructor(private val link: ServerLink, val server: ServerKey, val session: SessionId, private val pushes: Pushes, private val owner: OwnerMind, private val outside: Outside, parent: CoroutineScope) : ScreenMind(parent) {
    private data class Local(val p: PushProposal? = null, val reading: Boolean = false, val refused: String? = null, val canRetry: Boolean = false, val branch: String = "", val title: String = "", val text: String = "", val hidden: String? = null,
        val commits: PushCommits = PushCommits.One, val put: Set<String> = emptySet(), val pull: Boolean = true, val base: String = "", val draft: Boolean = false, val runs: Set<String> = emptySet())
    private val at = SessionAt(server, session)
    private val local = MutableStateFlow(Local())
    private val keeper = YesKeeper()
    private val view = link.viewOrNull(server)
    val picture: StateFlow<PushingPicture> = combine(view, local, pushes.now, keeper.question) { v, l, g, q -> draw(v, l, g[at], q) }
        .stateIn(scope, SharingStarted.Eagerly, draw(view.value, local.value, pushes.now.value[at], null))

    init { read() }

    private fun draw(v: ServerView?, l: Local, g: Pushes.Going?, q: YesQuestion?): PushingPicture {
        val name = v?.name ?: WordsCommon.theServer
        val here = v?.picture?.facts?.features?.contains(Feature.IsolatedPush) == true
        val p = l.p; val place = p?.place; val can = place as? PushPlace.Can
        val press = g?.press ?: Press.Ready
        val state = when { v == null -> WordsCommon.forgotten(); !here -> WordsCommon.needsUpdating(name); l.reading && p == null -> WordsIsolated.pushReading; l.refused != null -> l.refused; else -> null }
        val pull = when (val w = can?.pull) { is PushPlace.Pull.Can -> Offer.Yes; is PushPlace.Pull.Cannot -> Offer.no(WordsIsolated.pullCannot(w.why)); is PushPlace.Pull.Unrecognised -> Offer.no(WordsIsolated.pullUnknown); null -> Offer(false, null) }
        val pullOn = l.pull && pull.can
        val titleWrong = if (p != null && l.title.isBlank() && (l.commits == PushCommits.One || pullOn)) WordsIsolated.pushTitleMissing else null
        val marked = p?.marked.orEmpty().map { f -> val asThey = l.commits == PushCommits.AsTheyAre
            PushFile(f, Visible.line(f), !asThey && f !in l.put, if (asThey) Offer.no(WordsIsolated.asTheyAreLeaveOut) else Offer.Yes, f in l.runs) }
        val cannot = when (place) { is PushPlace.Cannot -> WordsIsolated.pushCannot(place.why); is PushPlace.Unrecognised -> WordsIsolated.pushUnknown; else -> null }
        val offer = when { p == null || !here || press.busy -> Offer(false, null); v.live != true -> Offer.no(WordsCommon.notConnected(name)); cannot != null -> Offer.no(cannot); titleWrong != null -> Offer.no(titleWrong)
            l.branch.isBlank() -> Offer.no(WordsIsolated.branchName); p.files <= 0 -> Offer.no(WordsIsolated.changedNothing); else -> Offer.Yes }
        val calls = Calls.findAll(l.title + "\n" + l.text).map { it.value }.distinct().toList()
        val runs = marked.filter { it.runsThere && !it.leftOut }.map { it.path }
        val where = can?.let { "${Visible.line(it.host)}, ${Visible.line(it.path)}" }
        return PushingPicture(WordsIsolated.pushTitle, state, if (l.canRetry && v?.live == true) WordsCommon.tryAgain else null, where, can?.changedSince?.takeIf { it }?.let { WordsIsolated.changedSincePlace }, cannot, (place as? PushPlace.Cannot)?.says?.takeIf { it.isNotBlank() }, p?.author?.let { WordsIsolated.author(Visible.line(it)) },
            WordsIsolated.draft, l.branch, l.title, titleWrong, l.text, l.hidden, calls, if (calls.isEmpty()) null else WordsIsolated.names, l.commits, mapOf(PushCommits.One to WordsIsolated.one, PushCommits.AsTheyAre to WordsIsolated.asTheyAre), p?.messages.orEmpty().map { PushMessage(it.id, it.message) },
            WordsCommon.plural((p?.files ?: 0).toLong(), "file"), marked, p?.closed.orEmpty().map(Visible::line), if (runs.isEmpty()) null else WordsIsolated.runsThere + " " + runs.joinToString(", "),
            pull, pullOn, WordsIsolated.pullOpen, l.base, l.draft, offer, WordsIsolated.pushYes, press, if (press.busy) WordsIsolated.pushing else null, q, g?.pushed?.pull?.url?.takeIf { it.startsWith("https://") },
            listOfNotNull(WordsIsolated.pushTitle, state, where, cannot).joinToString(". "))
    }

    /** Reads the proposal; boxes the person changed keep their words when only the work moved on. */
    fun read() {
        if (view.value?.picture?.facts?.features?.contains(Feature.IsolatedPush) != true) return
        var mine = false
        local.update { if (it.reading) { mine = false; it } else { mine = true; it.copy(reading = true, refused = null, canRetry = false) } }
        if (!mine) return
        scope.launch {
            when (val a = link.act(server) { id, c -> ReadPushProposal(id, session, c) }) {
                is Acted.Ok -> { val runs = runs(); local.update { l -> took(l, a.value, runs) } }
                else -> { val why = a.notRead(name()); local.update { it.copy(reading = false, refused = why?.says, canRetry = why?.canRetry == true || (a as? Acted.Refused)?.refusal?.cause == Refusal.Cause.Busy) } }
            }
        }
    }
    /** Which marked files the place runs by itself; the proposal names files, their reasons are in the work's own look. */
    private suspend fun runs(): Set<String> = if (view.value?.picture == null) emptySet() else
        (link.act(server) { id, c -> nebrio.model.wire.ReadSealedWork(id, session, c) } as? Acted.Ok)?.value?.files.orEmpty().filter { f -> f.marks.any { it.kind == WorkMark.Kind.RunsAtThePlace } }.map { it.path }.toSet()

    private fun took(l: Local, p: PushProposal, runs: Set<String>): Local {
        val t = Drafts.clean(p.title.replace('\n', ' ')); val x = Drafts.clean(p.text)
        val first = l.p == null
        fun kept(box: String, was: String) = !first && box != was
        val was = l.p
        return l.copy(p = p, reading = false, branch = if (kept(l.branch, was?.branch ?: "")) l.branch else p.branch, title = if (kept(l.title, was?.title?.let { Drafts.clean(it.replace('\n', ' ')).text } ?: "")) l.title else t.text,
            text = if (kept(l.text, was?.text?.let { Drafts.clean(it).text } ?: "")) l.text else x.text, hidden = if (t.shown == null && x.shown == null) null else WordsIsolated.hidden + "\n" + listOfNotNull(t.shown, x.shown).joinToString("\n"),
            put = l.put.filter { it in p.marked && was?.digest == p.digest }.toSet(), base = if (kept(l.base, (was?.place as? PushPlace.Can)?.base ?: "")) l.base else (p.place as? PushPlace.Can)?.base ?: "", runs = runs)
    }
    private fun name() = link.view(server)?.value?.name ?: WordsCommon.theServer

    /** A choice changed: a question still open was about the older one, and goes. */
    private fun change(f: (Local) -> Local) { keeper.no(); local.update(f) }
    fun branch(s: String) = change { it.copy(branch = s.replace("\n", "")) }
    fun title(s: String) = change { it.copy(title = Drafts.typed(s.replace("\r", "").replace('\n', ' '))) }
    fun text(s: String) = change { it.copy(text = Drafts.typed(s.replace("\r\n", "\n"))) }
    fun commits(c: PushCommits) = change { it.copy(commits = c) }
    fun leaveOut(key: String, out: Boolean) = change { l -> if (l.p?.marked?.contains(key) == true) l.copy(put = if (out) l.put - key else l.put + key) else l }
    fun pull(on: Boolean) = change { it.copy(pull = on) }
    fun base(s: String) = change { it.copy(base = s.replace("\n", "")) }
    fun draftPull(on: Boolean) = change { it.copy(draft = on) }

    /** The owner's own hand first, then the server's question, then once what stands in the boxes. */
    fun push() {
        val pic = picture.value
        if (!pic.push.can) return
        val l = local.value; val p = l.p ?: return; val place = p.place as? PushPlace.Can ?: return
        val pull = if (pic.pullOn) PushSealedWork.Pull(l.base.ifBlank { place.base }, l.draft) else null
        val out = if (l.commits == PushCommits.AsTheyAre) emptyList() else p.marked.filter { it !in l.put }
        pushes.scope.launch {
            if (!owner.sure(WordsIsolated.pushOwner, listOfNotNull(WordsIsolated.pushGoes(pic.place.orEmpty(), Visible.line(l.branch)), pic.placeNote, pic.runsThere).joinToString(". "), WordsIsolated.pushYes)) return@launch
            send(p, place, l, out, pull, emptyList())
        }
    }
    private suspend fun send(p: PushProposal, place: PushPlace.Can, l: Local, out: List<String>, pull: PushSealedWork.Pull?, confirmed: List<String>) {
        if (!pushes.begin(at)) return
        when (val a = link.act(server, confirmed) { id, c -> PushSealedWork(id, session, p.digest, place.mark, l.branch.trim(), l.commits, l.title, l.text, out, pull, c) }) {
            is Acted.Ok -> pushes.put(at, Pushes.Going(Press.Done(WordsIsolated.pushed(a.value)), a.value))
            is Acted.NeedsYes -> { pushes.put(at, null); keeper.ask(a.confirmation, WordsIsolated.pushAsk, WordsIsolated.pushYes) { c -> pushes.scope.launch { send(p, place, l, out, pull, confirmed + c) } } }
            is Acted.NotKnown -> pushes.put(at, Pushes.Going(Press.NotKnown(WordsIsolated.pushNotKnown)))
            else -> { pushes.put(at, Pushes.Going(a.press(name(), ""))); if ((a as? Acted.Refused)?.refusal?.cause == Refusal.Cause.Stale) read() }
        }
    }
    fun yes() { scope.launch { keeper.yes() } }
    fun no() = keeper.no()
    fun openPull() { picture.value.pullAddress?.let(outside::openWeb) }

    private companion object { val Calls = Regex("(?<![\\w/])[@#][\\p{L}\\p{N}_][\\p{L}\\p{N}_/-]*") }
}

/** Words from a session on their way into a box the person sends from. */
internal object Drafts {
    /** [shown]: the words with each hidden character's place marked; null: there were none. */
    data class Clean(val text: String, val shown: String?)
    private fun mark(cp: Int) = Character.getType(cp).let { it == Character.NON_SPACING_MARK.toInt() || it == Character.ENCLOSING_MARK.toInt() }
    /** Everything unseen goes; accents and the vowels of scripts that write them as marks are seen, and stay. */
    fun clean(s: String): Clean {
        val n = Normalizer.normalize(s.replace("\r\n", "\n"), Normalizer.Form.NFC)
        val gone = { cp: Int -> Visible.hidden(cp) && !(mark(cp) && cp != 0x034F) }
        if (n.codePoints().noneMatch { gone(it) }) return Clean(n, null)
        val b = StringBuilder(); val m = StringBuilder()
        n.codePoints().forEach { cp -> if (gone(cp)) m.append("⟨U+%04X⟩".format(cp)) else { b.appendCodePoint(cp); m.appendCodePoint(cp) } }
        return Clean(b.toString(), m.toString())
    }
    /** What a person types or pastes: joiners that letters and emoji need stay; what turns or hides text goes. */
    fun typed(s: String): String {
        if (s.codePoints().noneMatch { turns(it) }) return s
        val b = StringBuilder(); s.codePoints().forEach { if (!turns(it)) b.appendCodePoint(it) }; return b.toString()
    }
    private fun turns(cp: Int) = cp != '\n'.code && cp != '\t'.code && (cp < 0x20 || cp in 0x7F..0x9F || cp in 0x202A..0x202E || cp in 0x2066..0x2069 || cp in 0xE0000..0xE007F || cp == 0x200B || cp == 0x200E || cp == 0x200F || cp == 0xFEFF || cp == 0x061C)
}
