package nebrio.sealing

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.manage.Acted
import nebrio.manage.Press
import nebrio.manage.ScreenMind
import nebrio.manage.ServerLink
import nebrio.manage.WordsCommon
import nebrio.manage.YesKeeper
import nebrio.manage.YesQuestion
import nebrio.manage.act
import nebrio.manage.local
import nebrio.manage.picture
import nebrio.manage.press
import nebrio.manage.viewOrNull
import nebrio.model.common.LocalAt
import nebrio.model.common.ServerKey
import nebrio.isolated.WordsIsolated
import nebrio.model.connection.Feature
import nebrio.model.connection.MachineCan
import nebrio.model.connection.ServerView
import nebrio.model.sealed.SealedStatus
import nebrio.model.wire.BuildSealedImage
import nebrio.model.sessions.SessionSummary
import nebrio.model.wire.ChangeSetting
import nebrio.model.wire.EndJob
import nebrio.model.wire.ReadSealedStatus
import nebrio.platform.Ticker
import nebrio.sending.Announced
import nebrio.talk.Offer
import java.time.ZoneId

/** A switch. [on] null: the server didn't say how it is set (never drawn as off). */
@Immutable data class SealedSwitchLine(val which: Which, val label: String, val says: String, val on: Boolean?, val offer: Offer, val note: String?, val press: Press, val spoken: String) { enum class Which { Sealed, Internet, HomeNetwork, Command } }
@Immutable data class NeedLine(val title: String, val state: String, val says: String?, val good: Boolean, val progress: Float?, val spoken: String)
@Immutable data class SealedPicture(val title: String, val serverName: String, val switches: List<SealedSwitchLine>, /** Null: nothing about it on this server. */ val statusTitle: String?, val needs: List<NeedLine>, val ready: String?, val canStart: Boolean, val checked: String?,
    val lookOnceMore: Offer, val lookPress: Press, /** Opens [nebrio.model.device.LastScreen.Screen.AgentAccounts]: the agent signs in there by itself. */ val signIn: Offer, val signInKey: String, val question: YesQuestion?, val note: String?, val spoken: String,
    /** Both images, each made by itself ([SealedScreen.build]); empty: the server hasn't said yet. */ val images: List<ImageLine> = emptyList(),
    /** The internet is off and some still have it. */ val stillOut: StillOut? = null)
/** Those that run on with the internet although it was turned off: each opens its page, and all of them can be ended with one press ([SealedScreen.endThem]) or left ([SealedScreen.letThem]). */
@Immutable data class StillOut(val says: String, val sessions: List<nebrio.model.common.SessionId>, val end: Offer, val endLabel: String, val letLabel: String, val press: Press)

/** One of the two images, with its own button; what is in it and its size are in [says]. */
@Immutable data class ImageLine(val image: nebrio.model.sealed.SealedImage, val need: NeedLine, val says: String, val build: Offer, val buildLabel: String, val press: Press)

/** The page "Isolated sessions" of one server: may they run, what is lacking for it, and the image they run from. */
class SealedScreen internal constructor(private val link: ServerLink, val server: ServerKey, private val owner: nebrio.window.OwnerMind, private val ticker: Ticker, private val zone: ZoneId, parent: CoroutineScope) : ScreenMind(parent) {
    private val presses = MutableStateFlow<Map<String, Press>>(emptyMap())
    private val yes = YesKeeper()
    /** Turned off on this page and not answered yet what becomes of those that have it. */
    private val turnedOff = MutableStateFlow(false)
    private val view = link.viewOrNull(server)
    val picture: StateFlow<SealedPicture> = scope.picture(view, scope.picture(presses, turnedOff) { p, t -> p to t }, yes.question, ticker.now) { v, p, q, now -> draw(v, p.first, q, now, p.second) }

    private fun draw(v: ServerView?, ps: Map<String, Press>, q: YesQuestion?, now: LocalAt, asked: Boolean): SealedPicture {
        val name = v?.name ?: WordsCommon.theServer
        val s = v?.picture?.settings
        val live = v?.live == true
        fun press(k: String) = ps[k] ?: Press.Ready
        fun line(w: SealedSwitchLine.Which, label: String, says: String, on: Boolean?, blocked: String?, rests: String? = null): SealedSwitchLine {
            val p = press(w.name)
            val offer = when { on == null -> Offer.no(WordsSealing.settingUnknown); !live -> Offer.no(WordsCommon.notConnected(name)); p.busy -> Offer(false, null); rests != null -> Offer.no(rests); !on && blocked != null -> Offer.no(blocked); else -> Offer.Yes }
            return SealedSwitchLine(w, label, says, on, offer, if (on == null) WordsSealing.settingUnknown else null, p, "$label: ${when (on) { null -> WordsSealing.settingUnknown; true -> WordsSealing.on; false -> WordsSealing.off }}. $says")
        }
        // Turning one off is always possible; on needs isolated sessions themselves first.
        // A server in a container has none, whatever is installed or signed in: only why is said.
        val none = (v?.picture?.facts?.can?.sealed as? MachineCan.Sealed.Impossible)?.why == MachineCan.Sealed.Impossible.Why.Container
        val first = if (none) WordsSealing.inContainer else if (s?.sealed == true) null else WordsSealing.needsSealed
        val here = v?.picture != null
        // With the internet off the home network can't be had either; its switch keeps what it says (PROTOCOL §11.19).
        val internet = s?.isolatedInternet?.takeIf { Feature.IsolatedInternet in v.picture.facts.features }
        val rests = if (internet == false) WordsIsolated.internetFirst else null
        val switches = if (!here) emptyList() else listOfNotNull(
            line(SealedSwitchLine.Which.Sealed, WordsSealing.allow, WordsSealing.allowSays, s?.sealed, if (none) WordsSealing.inContainer else null),
            internet?.let { line(SealedSwitchLine.Which.Internet, WordsIsolated.internetTitle, WordsIsolated.internetSays, it, first) },
            line(SealedSwitchLine.Which.HomeNetwork, WordsSealing.home, WordsSealing.homeSays, s?.sealedHomeNetwork, first, rests),
            line(SealedSwitchLine.Which.Command, WordsSealing.command, WordsSealing.commandSays, s?.sealedCommand, first))
        val st = v?.picture?.sealedStatus?.takeIf { !none }
        val two = st?.images?.filter { it.which != nebrio.model.sealed.SealedImage.Unknown }
        val needs = st?.let { listOf(container(it, v, now), signIn(it, v, now)) }.orEmpty()
        val act = if (!here || none) Offer(false, null) else if (!live) Offer.no(WordsCommon.notConnected(name)) else Offer.Yes
        // One at a time: the computer makes one image, and the presses say which.
        val anyBuilding = two?.any { it.image.state == SealedStatus.Image.State.Building } == true
        val images = two.orEmpty().map { o -> val key = "build|" + o.which.wire; val mine = o.image.state == SealedStatus.Image.State.Building
            ImageLine(o.which, imageLine(WordsSealing.imageTitle(o.which), o.image), nebrio.isolated.WordsIsolated.imageSays(o.which, o), when { !act.can -> act; mine || press(key).busy -> Offer(false, null); s?.sealed != true -> Offer.no(WordsSealing.needsSealed)
                st!!.container.state != SealedStatus.Container.State.Ready -> Offer.no("${WordsSealing.containerTitle}: ${WordsSealing.container(st.container)}"); anyBuilding -> Offer.no(WordsSealing.buildOther); else -> Offer.Yes },
                if (o.image.state == SealedStatus.Image.State.Missing) WordsSealing.buildNow else WordsSealing.buildAgain, press(key)) }
        val ready = if (!here) null else if (none) WordsSealing.inContainer else if (st == null) WordsSealing.notToldYet else if (st.canStart) WordsSealing.canStart else WordsSealing.cannotStart
        return SealedPicture(WordsSealing.title, name, switches, if (st != null) WordsSealing.statusTitle else null, needs, ready, st?.canStart == true, st?.let { WordsCommon.ago(v.local(it.checkedAt), now) },
            if (press("look").busy) Offer(false, null) else act, press("look"),
            act, WordsSealing.signIn, q,
            if (v == null) WordsCommon.forgotten() else if (!live) WordsCommon.notConnected(name) else null,
            WordsCommon.sentences(listOf(WordsSealing.title, ready) + needs.map { it.spoken } + images.map { it.need.spoken }), images,
            if (internet == false && asked) stillOut(v)?.let { l -> StillOut(WordsIsolated.internetStillHave(l.map { it.name.text }), l.map { it.id }, if (press("endThem").busy) Offer(false, null) else act, WordsIsolated.internetEndThem, WordsIsolated.internetLetThem, press("endThem")) } else null)
    }

    private fun need(title: String, state: String, says: String?, good: Boolean, progress: Float? = null) = NeedLine(title, state, says?.takeIf { it.isNotBlank() }, good, progress, listOfNotNull("$title: $state", says?.takeIf { it.isNotBlank() }).joinToString(". "))
    private fun container(s: SealedStatus, v: ServerView, now: LocalAt) = need(WordsSealing.containerTitle, WordsSealing.container(s.container),
        if (s.container.state == SealedStatus.Container.State.NotAnswering) WordsSealing.notAnswering(s.container.since?.let { WordsCommon.duration(maxOf(0, now - v.local(it)) / 1000) }) else s.container.says, s.container.state == SealedStatus.Container.State.Ready)
    private fun imageLine(title: String, i: SealedStatus.Image): NeedLine { val p = i.progress?.takeIf { i.state == SealedStatus.Image.State.Building }
        return need(title, WordsSealing.image(i.state) + (p?.let { ". " + WordsSealing.step(it) } ?: ""), p?.says ?: i.says, i.state == SealedStatus.Image.State.Ready, p?.takeIf { it.of > 0 }?.let { ((it.step - 1).coerceAtLeast(0).toFloat() / it.of).coerceIn(0f, 1f) }) }
    private fun signIn(s: SealedStatus, v: ServerView, now: LocalAt) = need(WordsSealing.signInTitle, WordsSealing.howSignedIn(s.signIn, s.signIn.endsAt?.let { WordsCommon.date(v.local(it), zone, now) }), null, s.signIn.state == SealedStatus.SignIn.State.Ready || s.signIn.state == SealedStatus.SignIn.State.EndsSoon)

    /** On asks the server for its yes, whose words are shown whole; off never asks. */
    fun switch(w: SealedSwitchLine.Which, on: Boolean) {
        val l = picture.value.switches.firstOrNull { it.which == w } ?: return
        if (!l.offer.can || l.on == on) return
        val setting = when (w) { SealedSwitchLine.Which.Sealed -> Announced.Sealed; SealedSwitchLine.Which.HomeNetwork -> Announced.SealedHomeNetwork; SealedSwitchLine.Which.Internet -> Announced.IsolatedInternet; SealedSwitchLine.Which.Command -> Announced.SealedCommand }
        val internet = w == SealedSwitchLine.Which.Internet
        // The server's yes says what goes on again with it; then the device makes sure that it is its owner who opens this door.
        go(w.name, WordsSealing.saved, emptyList(), if (internet) Question(WordsIsolated.internetOnAsk, WordsIsolated.internetOnYes) { says -> owner.sure(WordsIsolated.internetOnAsk, says, WordsIsolated.internetOnYes) } else Question(WordsSealing.turnOnAsk, WordsSealing.turnOnYes),
            ended = { if (internet && it is Acted.Ok) turnedOff.value = !on }) { c -> link.act(server, c) { id, y -> ChangeSetting(id, setting, on, y) } }
    }
    /** Those that run and may reach more than their maker. */
    private fun stillOut(v: ServerView): List<SessionSummary>? = v.picture?.sessions?.values?.filter { s -> s.sealed?.let { x -> x.more.overBecause == null && x.less?.noInternet != true } == true  }?.sortedBy { it.name.text }?.takeIf { it.isNotEmpty() }
    fun letThem() { turnedOff.value = false }
    /** Ends each of them; one that can't be ended stays named, with why. */
    fun endThem() {
        val out = picture.value.stillOut ?: return
        if (!out.end.can) return
        go("endThem", WordsSealing.saved, emptyList()) { _ ->
            var last: Acted<*> = Acted.Ok(Unit, false)
            for (one in out.sessions) { var a: Acted<*> = link.act(server) { id, y -> EndJob(id, one, y) }
                // The person has just said that all of these are to end: the server's question about each is answered by that.
                if (a is Acted.NeedsYes) { val id0 = a.confirmation.id; a = link.act(server, listOf(id0)) { id, y -> EndJob(id, one, y) } }
                if (a !is Acted.Ok) last = a }
            last
        }
    }
    fun lookOnceMore() { if (picture.value.lookOnceMore.can) go("look", WordsSealing.looked, emptyList()) { c -> link.act(server, c) { id, y -> ReadSealedStatus(id, true, y) } } }
    /** Makes this one of the two. */
    fun build(image: nebrio.model.sealed.SealedImage) { if (picture.value.images.firstOrNull { it.image == image }?.build?.can == true) go("build|" + image.wire, WordsSealing.building, emptyList()) { c -> link.act(server, c) { id, y -> BuildSealedImage(id, y, image) } } }
    fun yes() { scope.launch { yes.yes() } }
    fun no() = yes.no()

    /** How the server's demand for a yes is put, and what else has to be sure before the yes goes. */
    private class Question(val title: String, val yes: String, val sure: (suspend (says: String) -> Boolean)? = null)
    private fun go(key: String, done: String, confirmed: List<String>, q: Question = Question(WordsSealing.turnOnAsk, WordsSealing.turnOnYes), ended: (Acted<*>) -> Unit = {}, f: suspend (List<String>) -> Acted<*>) {
        var mine = false
        presses.update { m -> if (m[key]?.busy == true) { mine = false; m } else { mine = true; m + (key to Press.OnItsWay) } }
        if (!mine) return
        scope.launch {
            val a = f(confirmed)
            presses.update { it + (key to a.press(view.value?.name ?: WordsCommon.theServer, done)) }
            ended(a)
            if (a is Acted.NeedsYes) yes.ask(a.confirmation, q.title, q.yes) { c -> if (q.sure == null || q.sure.invoke(a.confirmation.says)) go(key, done, confirmed + c, q, ended, f) }
        }
    }
}
