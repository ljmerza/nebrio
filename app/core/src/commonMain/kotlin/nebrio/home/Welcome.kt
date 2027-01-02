package nebrio.home

import nebrio.platform.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.launch
import nebrio.connection.LinkFinding
import nebrio.connection.PairingLinks
import nebrio.model.common.ServerKey
import nebrio.model.connection.OutsideLinkQuestion
import nebrio.model.connection.PairingAttempt
import nebrio.model.connection.PairingLink
import nebrio.model.connection.Scope

/** One way in, as a button. */
data class WayIn(val label: String, val does: Does) { enum class Does { Scan, Paste, Field, GetServer, Settings } }

/**
 * The picture of first meeting and pairing. [overlay] = drawn over whatever is on screen (the
 * outside-link question fills the screen; a pairing under way, its end and its failure are shown wherever it began).
 */
data class WelcomePicture(val showing: Showing, val overlay: Boolean,
    /**
     * Keep this screen out of screenshots and the list of running apps (Android's
     * FLAG_SECURE): true while it shows a pairing code (the camera on one, a link with its code being pasted).
     */
    val secure: Boolean = false) {
    data class Notifications(val title: String, val why: String, val allow: String, val notNow: String)
    sealed interface Showing {
        /** Nothing paired: what is done at the computer and what is done here, where the server is to be had, the obvious way in first. */
        data class FirstMeeting(
            val title: String,
            val steps: List<String>,
            val getServer: WayIn,
            val getServerAt: String,
            val primary: WayIn,
            val others: List<WayIn>,
            /** The camera's state acknowledged once (refused, failed, none). */
            val remark: String?,
            /** Settings can be reached before anything is paired (a debug log for a pairing that won't work). */
            val settings: WayIn,
            /** That Nebrio isn't the agents' makers': on this first page itself, never behind a press. */
            val notTheirs: String = nebrio.manage.WordsAgentAccounts.notTheirs,
        ) : Showing
        /** The camera is up; the first readable code is taken without a press. */
        data class Scanning(val title: String, val hint: String, val cancel: String) : Showing
        /** Somewhere to paste by hand (the desktop's field is this, from the start). */
        data class PasteBox(val title: String, val hint: String, val text: String, val remark: String?, val canSubmit: Boolean, val submit: String, val cancel: String?,
            /** The desktop's first page (nothing paired) has its way to the settings, as the phone's has. */
            val settings: WayIn? = null,
            /** The same sentence while nothing is paired; null: something is. */
            val notTheirs: String? = null) : Showing
        /** A link from outside: name claimed, where the code would go, an admission, and a yes that stays shut at first (CS-16). */
        data class Question(
            val title: String,
            val claim: String,
            val honesty: String,
            val where: String,
            val addresses: List<String>,
            /** A press that shows the addresses not shown yet ([Welcome.showAllAddresses]), saying how many; null: all are shown. */
            val more: String?,
            val agree: String,
            /** False until the question has stood there for [nebrio.connection.PairingLinks.ArmAfterMillis]: before that nobody can have read what they'd agree to. */
            val canAgree: Boolean,
            val decline: String,
            val spoken: String,
            /** The yes was pressed through something another app had drawn over it ([Welcome.pressedThrough]): it didn't count, and why. */
            val covered: String? = null,
        ) : Showing
        data class Pairing(val serverName: String, val words: String, val cancel: String, val spoken: String) : Showing
        /**
         * It worked. The page stays until something on it is pressed, as whoever pairs looks from one screen to the other: [asks], once, whether
         * to be notified, and either answer leads on; without it [on] does.
         */
        data class Paired(val words: String, val asks: Notifications?, val on: String?) : Showing
        /** What went wrong and what to do; [retry] only where trying the same link again could work. */
        data class Failed(val headline: String, val next: String, val retry: String?, val again: WayIn?, val close: String) : Showing
        /** Nothing to show over the screen (servers are paired and nothing is under way). */
        data object Nothing : Showing
    }
}

/**
 * First meeting and pairing. The pairing itself is the connection's ([nebrio.connection.Pairing]); this decides what
 * the person sees and when: the camera is asked for only on Scan, the clipboard read only on "I have a link", the question for an
 * outside link, and "paired", with the notification question under it the first time.
 */
class Welcome internal constructor(private val app: HomeApp) {
    private val clock = app.clock
    private val pairing = app.connections.pairing
    private val local = MutableStateFlow(Local())
    private val flow = MutableStateFlow(WelcomePicture(WelcomePicture.Showing.Nothing, false))

    private data class Local(
        val scanning: Boolean = false,
        val pasteBox: Boolean = false,
        val text: String = "",
        val remark: String? = null,
        /** A pairing has just finished, and nothing on its page was pressed yet. */
        val justPaired: Boolean = false,
        val from: PairingLink.From? = null,
        /** The question whose addresses the person opened: another one begins with the first few again. */
        val allShownFor: OutsideLinkQuestion? = null,
        /** The question whose yes came through another app's drawing: another one begins without a word of it. */
        val coveredFor: OutsideLinkQuestion? = null,
    )

    val picture: StateFlow<WelcomePicture> get() = flow

    internal fun start() {
        app.scope.launch {
            combine(app.inputs, local, pairing.attempt, pairing.question, pairing.finding) { i, l, a, q, f -> Triple(i, l, Triple(a, q, f)) }
                .collect { (i, l, p) -> flow.value = compute(i, l, p.first, p.second, p.third).let { w -> w.copy(secure = secure(w.showing)) } }
        }
        app.scope.launch {
            pairing.attempt.collect { a ->
                val st = a?.stage
                if (st is PairingAttempt.Stage.Paired) paired(st.server)
            }
        }
    }

    /**
     * Where this device shows a pairing code: the camera pointed at one, or a link with its code
     * in the paste box (or the desktop's field). Nothing else.
     */
    private fun secure(s: WelcomePicture.Showing): Boolean = s is WelcomePicture.Showing.Scanning || (s is WelcomePicture.Showing.PasteBox && s.text.isNotBlank())

    private fun paired(key: ServerKey) {
        // Pairing a new server leaves the combined view and shows the new one.
        app.store.update { s -> s.copy(arrangement = (s.arrangement ?: HomeState.defaultArrangement(key)).copy(scope = Scope.OneServer(key))) }
        local.update { it.copy(scanning = false, pasteBox = false, text = "", remark = null, justPaired = true) }
    }

    private fun compute(i: Inputs, l: Local, a: PairingAttempt?, q: OutsideLinkQuestion?, f: LinkFinding?): WelcomePicture {
        val now = i.now
        val nothingPaired = i.views.isEmpty()
        // The question comes first: it fills the screen whatever is under it.
        if (q != null) {
            val canAgree = now >= q.armedAt
            if (!canAgree) app.ticker.at(q.armedAt)
            val name = q.link.claimedName
            val all = l.allShownFor === q
            val shown = if (all) q.link.addresses + listOfNotNull(q.link.pairedAddress) else q.shownAddresses
            val more = if (all) 0 else q.moreAddresses
            return WelcomePicture(WelcomePicture.Showing.Question(WordsPairing.questionTitle, WordsPairing.questionClaim(name), WordsPairing.questionHonesty,
                WordsPairing.questionWhere, shown.map { WordsPairing.address(it) }, more.takeIf { it > 0 }?.let { WordsPairing.moreAddresses(it) },
                WordsPairing.agree, canAgree, WordsPairing.decline,
                WordsPairing.questionSpoken(name, shown, more) + if (canAgree) "" else " " + WordsPairing.questionWaitSpoken,
                WordsPairing.covered.takeIf { l.coveredFor === q }), true)
        }
        val st = a?.stage
        when (st) {
            PairingAttempt.Stage.Looking, PairingAttempt.Stage.SendingCode -> {
                val name = a.link.claimedName
                val words = if (st == PairingAttempt.Stage.Looking) WordsPairing.looking(name) else WordsPairing.sendingCode(name)
                return WelcomePicture(WelcomePicture.Showing.Pairing(name, words, WordsPairing.cancel, WordsPairing.pairingSpoken(name, app.platform.device.desktop)), true)
            }
            is PairingAttempt.Stage.Paired -> {
                // Refused for good, the system won't ask again; Home's hold leads to its settings.
                val asks = app.platform.notifications.needAsking && !i.state.notificationsAsked && !app.platform.notifications.refusedForGood.value
                if (l.justPaired) return WelcomePicture(WelcomePicture.Showing.Paired(
                    if (st.replacedExisting) WordsPairing.pairedAgain(st.name) else WordsPairing.paired(st.name),
                    if (asks) WelcomePicture.Notifications(WordsPairing.notificationsTitle, WordsPairing.notificationsWhy, WordsPairing.notificationsAllow, WordsPairing.notificationsNotNow) else null,
                    if (asks) null else WordsPairing.toItsSessions), true)
            }
            is PairingAttempt.Stage.Failed -> {
                val w = WordsPairing.failure(st.failure, a.link.claimedName, app.platform.device.desktop)
                return WelcomePicture(WelcomePicture.Showing.Failed(w.headline, w.next, WordsPairing.tryAgain.takeIf { st.failure.canRetrySameLink },
                    again(l), WordsPairing.ok), true)
            }
            null -> Unit
        }
        if (f != null && f !is LinkFinding.Found) {
            val w = WordsPairing.finding(f)!!
            return WelcomePicture(WelcomePicture.Showing.Failed(w.headline, w.next, null, again(l), WordsPairing.ok), true)
        }
        if (l.scanning) return WelcomePicture(WelcomePicture.Showing.Scanning(WordsPairing.scanning, WordsPairing.scanningHint, WordsPairing.cancel), true)
        // The desktop has no camera: its field for the link is the first meeting itself.
        if (l.pasteBox || (app.platform.device.desktop && nothingPaired)) return WelcomePicture(WelcomePicture.Showing.PasteBox(
            if (app.platform.device.desktop) WordsPairing.desktopField else WordsPairing.pasteTitle,
            if (app.platform.device.desktop) WordsPairing.desktopFieldHint else WordsPairing.pasteHint,
            l.text, l.remark, l.text.isNotBlank(), WordsPairing.pair, if (app.platform.device.desktop && nothingPaired) null else WordsPairing.cancel,
            // The desktop's first page reaches the settings as the phone's does.
            if (app.platform.device.desktop && nothingPaired) WayIn(WordsPairing.settings, WayIn.Does.Settings) else null,
            if (nothingPaired) nebrio.manage.WordsAgentAccounts.notTheirs else null), !nothingPaired)
        if (!nothingPaired) return WelcomePicture(WelcomePicture.Showing.Nothing, false)
        return WelcomePicture(firstMeeting(l), false)
    }

    private fun firstMeeting(l: Local): WelcomePicture.Showing.FirstMeeting {
        val cam = app.platform.camera.state.value
        val scan = WayIn(WordsPairing.scan, WayIn.Does.Scan)
        val paste = WayIn(WordsPairing.paste, WayIn.Does.Paste)
        val cameraUsable = cam == CameraState.Unasked || cam == CameraState.Granted
        val (primary, others) = if (cameraUsable) scan to listOf(paste) else paste to emptyList()
        val remark = l.remark ?: when (cam) { CameraState.None -> WordsPairing.noCamera; else -> null }
        return WelcomePicture.Showing.FirstMeeting(WordsPairing.title, WordsPairing.steps(app.config.pairCommand),
            WayIn(WordsPairing.getServer, WayIn.Does.GetServer), app.config.serverDownload, primary, others, remark,
            WayIn(WordsPairing.settings, WayIn.Does.Settings))
    }

    private fun again(l: Local): WayIn? = when (l.from) {
        PairingLink.From.Scanned -> WayIn(WordsPairing.scanAnother, WayIn.Does.Scan)
        PairingLink.From.Pasted -> WayIn(WordsPairing.pasteAnother, WayIn.Does.Paste)
        else -> null
    }

    // ---- what the person can do

    /** Scan: the camera is asked for only now. A refusal is acknowledged and pasting offered; no nagging. */
    fun scan() {
        when (app.platform.camera.state.value) {
            CameraState.None -> { paste(); return }
            CameraState.Refused -> { local.update { it.copy(pasteBox = true, remark = WordsPairing.cameraRefused) }; return }
            CameraState.Granted -> { start(scanning = true); return }
            CameraState.Unasked -> app.scope.launch {
                when (app.platform.camera.ask()) {
                    CameraState.Granted -> start(scanning = true)
                    else -> local.update { it.copy(scanning = false, pasteBox = true, remark = WordsPairing.cameraRefused) }
                }
            }
        }
    }

    private fun start(scanning: Boolean) { pairing.dismiss(); local.update { it.copy(scanning = scanning, remark = null) } }

    /** The camera read a code. The first readable one is taken; nothing to press. */
    fun scanned(text: String) {
        local.update { it.copy(scanning = false, from = PairingLink.From.Scanned) }
        pairing.offer(text, PairingLink.From.Scanned)
    }

    /** The camera couldn't start, or stopped: said, and pasting offered. */
    fun cameraFailed() { local.update { it.copy(scanning = false, pasteBox = true, remark = WordsPairing.cameraFailed) } }

    /**
     * "I have a link": the box, and in it already the link that was copied last, with the name it claims. It pairs only when the person
     * presses there: what lies in the clipboard may be older than they think, or have come from a page.
     */
    fun paste() {
        pairing.dismiss()
        val clip = app.platform.clipboard.text()
        local.update { it.copy(from = PairingLink.From.Pasted, scanning = false) }
        if (clip != null && clip.isNotBlank()) {
            when (val found = PairingLinks.find(clip, PairingLink.From.Pasted)) {
                is LinkFinding.Found -> local.update { it.copy(pasteBox = true, text = clip.trim(), remark = WordsPairing.clipboardHadLink(found.link.claimedName)) }
                is LinkFinding.OtherVersion -> { local.update { it.copy(pasteBox = false, text = "") }; pairing.offer(clip, PairingLink.From.Pasted) }
                is LinkFinding.TooLong -> local.update { it.copy(pasteBox = true, text = "", remark = WordsPairing.tooLong(found.limit)) }
                LinkFinding.NotALink -> local.update { it.copy(pasteBox = true, text = "", remark = WordsPairing.clipboardHadNoLink) }
            }
            return
        }
        local.update { it.copy(pasteBox = true, remark = null) }
    }

    /** Typing or pasting into the box (or the desktop's field). */
    fun type(text: String) { local.update { it.copy(text = text, remark = null) } }

    /** Pair with what is in the box. */
    fun submit() {
        val t = local.value.text
        if (t.isBlank()) return
        local.update { it.copy(from = PairingLink.From.Pasted) }
        when (pairing.offer(t, PairingLink.From.Pasted)) {
            is LinkFinding.Found -> local.update { it.copy(pasteBox = false, text = "") }
            else -> Unit
        }
    }

    /** A pairing link from a browser or another app: never pairs without the person's agreement (CS-16). */
    fun outsideLink(text: String) = pairing.offer(text, PairingLink.From.Outside)

    /** Shows every address the code could go to, before the person agrees to anything. */
    fun showAllAddresses() { pairing.question.value?.let { q -> local.update { it.copy(allShownFor = q) } } }

    /** Agree to the outside link: ignored for the first moment after the question appears (CS-16). */
    fun agree(): Boolean {
        if (pressedThrough) { local.update { it.copy(coveredFor = pairing.question.value) }; return false }
        return pairing.agree(clock.now())
    }

    /**
     * True while a touch is handled that reached this app through another app's drawing: what the person saw there may not have been the question.
     * Only the system knows, so the phone says it; a key or a screen reader's press is no touch and has nothing over it.
     */
    @Volatile var pressedThrough = false

    /** Back out of the question: nothing was sent and the code isn't spent. */
    fun decline() = pairing.decline()

    /** Cancel while pairing: it never finishes later behind the person's back. */
    fun cancel() { pairing.cancel(); local.update { it.copy(scanning = false, pasteBox = it.pasteBox && app.connections.views.value.isEmpty()) } }

    /** Try the same link again (offered only where it could work). */
    fun retry(): Boolean = pairing.retry()

    /** Close a failure or a "not a link" remark. */
    fun close() { pairing.dismiss(); local.update { it.copy(scanning = false, pasteBox = it.pasteBox && it.text.isNotEmpty(), remark = null) } }

    /** Leave the scanner or the paste box. */
    fun leave() { local.update { it.copy(scanning = false, pasteBox = false, text = "", remark = null) } }

    /** On from the page that says "paired", to what the computer has. */
    fun toSessions() { local.update { it.copy(justPaired = false) }; pairing.dismiss() }

    /** The answer to the question on the page that says "paired": asks the platform only on Allow; asked once either way. */
    fun notifications(allow: Boolean) {
        app.store.update { it.copy(notificationsAsked = true) }
        toSessions()
        // Refused for good, asking does nothing; the system's own page is where they are turned on.
        if (allow && app.platform.notifications.refusedForGood.value) app.platform.notifications.openMend(nebrio.platform.SystemHold.NotificationsHeld)
        else if (allow) app.scope.launch { app.platform.notifications.ask() }
    }

    /** Add another server (from the server list): the same ways in. */
    fun addAnother(scan: Boolean) = if (scan && app.platform.camera.state.value != CameraState.None) scan() else paste()
}
