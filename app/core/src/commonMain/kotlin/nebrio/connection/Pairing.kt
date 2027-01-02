package nebrio.connection

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import nebrio.model.common.At
import nebrio.model.common.LocalAt
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.connection.Address
import nebrio.platform.DeviceKey
import nebrio.platform.hex
import nebrio.model.connection.OfflineReason
import nebrio.model.connection.OutsideLinkQuestion
import nebrio.model.connection.PairingAttempt
import nebrio.model.connection.PairingFailure
import nebrio.model.connection.PairingLink
import nebrio.model.connection.Platform
import nebrio.model.connection.Route
import nebrio.model.connection.ServerRecord
import nebrio.model.connection.TryResult
import nebrio.model.wire.HelloAnswer
import nebrio.model.wire.PairAnswer
import nebrio.model.wire.PairRequest
import java.security.SecureRandom
import java.util.Base64

/** What the hub does with a finished pairing. */
internal interface PairingHost {
    val env: Environment
    /** Saves the server (replacing one with the same pinned certificate) and starts connecting. */
    suspend fun commitPairing(done: PairingDone): Pair<ServerKey, Boolean>
    /** The installation's key, made if there is none; held off while one that serves nobody any more is taken away. */
    suspend fun key(): DeviceKey
    /** No attempt needs the key any more. */
    fun noAttempt()
}

/** Everything a successful pairing learnt. */
internal class PairingDone(
    val link: PairingLink,
    val address: Address,
    val hello: HelloAnswer,
    val pair: PairAnswer,
    val certificate: ServerRecord.DeviceCertificate,
    val serverCertificateNotAfter: At,
)

/**
 * Pairing, from the person's side (PROTOCOL.md §2.2): a link from a scan, a paste or outside; the
 * outside-link question, whose yes stays shut at first; hello to every address at once; the key; the one question, with the code, and its one answer;
 * cancelling at any point; pairing again with a server already known.
 */
class Pairing internal constructor(private val host: PairingHost, private val scope: CoroutineScope) {
    private val env get() = host.env
    private val clock get() = env.clock
    private val random = SecureRandom()

    private companion object {
        /** The longest name and model of a device the server takes (contract/ts/connection.ts, `PairRequest`): a longer one would be refused, and the pairing with it. */
        const val MaxDeviceWords = 72
        /** A sentence of the server's on the page that says why pairing failed: two or three lines on a phone. */
        const val MaxSays = 300
        /** The longest name of a version (contract/ts/frames.ts, `HelloFrame`). */
        const val MaxVersion = 40
        /** When a refusal for wrong codes doesn't say how long: the time in which they are counted (PROTOCOL.md §9). */
        const val WrongCodesWindowSeconds = 12 * 60
        /** An answer lost on the way is asked for again so often: one dropped connection, and one more while the network changes. */
        const val MoreAsks = 2
    }

    private val attemptFlow = MutableStateFlow<PairingAttempt?>(null)
    private val questionFlow = MutableStateFlow<OutsideLinkQuestion?>(null)
    private val findingFlow = MutableStateFlow<LinkFinding?>(null)
    private val lock = Any()
    private var running: Job? = null
    /** The attempt whose answers are still wanted. A cancelled attempt's id is forgotten (PROTOCOL.md §2.2). */
    @Volatile private var current: String? = null

    /** The attempt under way or just finished. */
    val attempt: StateFlow<PairingAttempt?> get() = attemptFlow
    /** The full-screen question for a link from outside (CS-16). */
    val question: StateFlow<OutsideLinkQuestion?> get() = questionFlow
    /** The last offered text that held no pairing link ([LinkFinding.NotALink], [LinkFinding.TooLong]). */
    val finding: StateFlow<LinkFinding?> get() = findingFlow

    /**
     * A scan, a paste or an outside link. Scanned and pasted links start pairing at once (the person already said what
     * they want); an outside link raises the question; text without a link is reported, except from outside while a
     * pairing is under way (it would interrupt it).
     */
    fun offer(text: String, from: PairingLink.From): LinkFinding {
        val f = PairingLinks.find(text, from)
        when (f) {
            is LinkFinding.Found -> {
                findingFlow.value = null
                if (from == PairingLink.From.Outside) questionFlow.value = PairingLinks.question(f.link, clock.now())
                else start(f.link)
            }
            else -> {
                val busy = attemptFlow.value?.stage.let { it != null && it !is PairingAttempt.Stage.Failed && it !is PairingAttempt.Stage.Paired }
                if (!(from == PairingLink.From.Outside && busy)) findingFlow.value = f
            }
        }
        return f
    }

    /** The person agreed to the outside link. Ignored before [OutsideLinkQuestion.armedAt] (CS-16). */
    fun agree(at: LocalAt = clock.now()): Boolean {
        val q = questionFlow.value ?: return false
        if (at < q.armedAt) return false
        questionFlow.value = null
        start(q.link)
        return true
    }

    /** Backing out of the question: no trace, nothing sent, the code not spent. */
    fun decline() { questionFlow.value = null }

    /** Cancels the attempt: a late answer is discarded. A device the computer let in meanwhile, which never comes, leaves its list by itself (PROTOCOL.md §2.2). */
    fun cancel() = synchronized(lock) {
        current = null
        running?.cancel()
        running = null
        attemptFlow.value = null
        host.noAttempt()
    }

    /**
     * Tries the same link again, only where that could work ([PairingFailure.canRetrySameLink]). The code may have been used by then, by this
     * very device: to its key the computer gives the same yes again.
     */
    fun retry(): Boolean {
        val a = attemptFlow.value ?: return false
        val s = a.stage as? PairingAttempt.Stage.Failed ?: return false
        if (!s.failure.canRetrySameLink) return false
        start(a.link)
        return true
    }

    /**
     * Called whenever the keychain may have opened: by the platform's word, by unlocking, by the app being looked at. A
     * pairing that was held up there goes on without the person. True if there was one.
     */
    internal fun keychainOpened(): Boolean = (attemptFlow.value?.stage as? PairingAttempt.Stage.Failed)?.failure is PairingFailure.Keychain && retry()

    /** Puts a finished attempt away. */
    fun dismiss() = synchronized(lock) {
        val s = attemptFlow.value?.stage
        if (s is PairingAttempt.Stage.Failed || s is PairingAttempt.Stage.Paired) { attemptFlow.value = null; host.noAttempt() }
        findingFlow.value = null
    }

    private fun newId() = "pa-" + random.hex(8)

    private fun start(link: PairingLink) = synchronized(lock) {
        running?.cancel()
        val id = newId()
        current = id
        attemptFlow.value = PairingAttempt(id, link, PairingAttempt.Stage.Looking, clock.now())
        running = scope.launch { run(id, link) }
    }

    private fun stage(id: String, s: PairingAttempt.Stage): Boolean = synchronized(lock) {
        if (current != id) return false
        attemptFlow.value = attemptFlow.value?.copy(stage = s)
        true
    }

    private fun fail(id: String, f: PairingFailure) { stage(id, PairingAttempt.Stage.Failed(f)) }

    private suspend fun run(id: String, link: PairingLink) {
        if (env.network.state.value.none) return fail(id, PairingFailure.NotReached(OfflineReason.PHONE_NO_NETWORK, emptyMap()))
        val pins = listOf(ServerRecord.Pin(link.fingerprint, null, Long.MAX_VALUE))
        val client = client(pins) { null }
        try {
            val http = ServerHttp(client, clock)

            // 1. Hello to every address at once, each with the time of [Timings.helloMillis]; the first answer decides. No code and no certificate.
            val all = link.addresses.map { Candidate(Route.Direct, it, Turn.AtOnce, env.timings.helloMillis) } +
                listOfNotNull(link.pairedAddress?.let { Candidate(Route.PairedAddress, it, Turn.AtOnce, env.timings.helloMillis) })
            val race = Routes.race<HelloAnswer>(all, clock, 0) { c ->
                when (val r = http.hello(c.address, clock.now() + c.timeoutMillis)) {
                    is HttpResult.Ok -> Probe.Win(r.value)
                    is HttpResult.TurnedDown -> Probe.Lose(OfflineReason.SERVER_TROUBLE)
                    is HttpResult.NotNebrio -> Probe.Lose(OfflineReason.NOT_RUNNING)
                    is HttpResult.Failed -> Probe.Lose(Failures.reasonOf(r.result))
                }
            }
            if (current != id) return
            val (address, hello) = when (race) {
                is RaceResult.Won -> race.candidate.address to race.value
                is RaceResult.Stopped -> return fail(id, PairingFailure.NotReached(OfflineReason.SERVER_TROUBLE, emptyMap()))
                is RaceResult.AllFailed -> return fail(id, PairingFailure.NotReached(Failures.overall(race.perRoute.values), race.perAddress))
            }
            val serverNotAfter = client.trust.lastProvedNotAfter ?: Long.MAX_VALUE

            // 2. Versions, before the code is spent.
            if (!hello.speaksOurs) {
                return fail(id, versionsApart(PairingLinks.sideToUpdate(hello.speaks), hello))
            }
            if (!hello.pairing) return fail(id, PairingFailure.NoCodeShowing)

            // 3. The key, before anything is asked: a keychain that says no leaves the code unspent and nothing to clear up.
            val key = try { host.key() } catch (e: KeychainProblem) { return fail(id, PairingFailure.Keychain(e.trouble)) }

            // 4. The one question, on the address that answered, over a connection of its own: its certificate shows the key, the handshake
            // proves it, and the code travels only in this body (CS-12).
            if (!stage(id, PairingAttempt.Stage.SendingCode)) return
            val asking = client(pins) { OwnCertificate.of(key) }
            val paired = try { ask(ServerHttp(asking, clock), link, address) } finally { asking.close() }
            if (current != id) return
            val pair = when (paired) {
                is HttpResult.Ok -> paired.value
                is HttpResult.TurnedDown -> return fail(id, refusalFailure(paired, hello))
                is HttpResult.NotNebrio -> return fail(id, notReached(address, OfflineReason.NOT_RUNNING))
                is HttpResult.Failed -> return fail(id, notReached(address, Failures.reasonOf(paired.result)))
            }
            val der = Base64.getDecoder().decode(pair.certificate.certificate)
            // For another key than the one that asked it would open nothing: then this isn't a yes to this device.
            if (runCatching { certificateFromDer(der).publicKey == key.publicKey }.getOrDefault(false).not()) return fail(id, PairingFailure.ServerSaid("", false))

            // 5. Saved, and connecting.
            if (current != id) return
            val (server, replaced) = host.commitPairing(PairingDone(link, address, hello, pair,
                ServerRecord.DeviceCertificate(der, pair.certificate.notAfter, pair.certificate.renewFrom), serverNotAfter))
            stage(id, PairingAttempt.Stage.Paired(server, PairingLinks.cleanClaim(pair.name, PairingLinks.MaxName), replaced))
        } finally {
            client.close()
        }
    }

    /**
     * The question itself. Where no answer came back nobody knows whether the code is used up, so the same is asked again, [MoreAsks] times:
     * the computer gives the key it has said yes to the same yes (PROTOCOL.md §2.2).
     */
    private suspend fun ask(http: ServerHttp, link: PairingLink, address: Address): HttpResult<PairAnswer> {
        var more = MoreAsks
        while (true) {
            val code = link.code.toCharArray()
            val request = PairRequest(code, PairRequest.Device(env.app.appMark, PairingLinks.cleanClaim(env.app.deviceName, MaxDeviceWords),
                PairingLinks.cleanClaim(env.app.deviceModel, MaxDeviceWords), env.app.platform))
            val r = try { http.pair(address, request, clock.now() + env.timings.httpMillis) } finally { code.fill('\u0000') }
            if (r !is HttpResult.Failed || r.result == TryResult.OtherCertificate || more-- == 0) return r
        }
    }

    private fun client(pins: List<ServerRecord.Pin>, credential: () -> DeviceCredential?) =
        Tls.client({ pins }, credential, clock, PrivateOnlyDns(env.resolver))

    /** The app the computer has on offer is told of only where it would help: to a phone, and only a newer one. */
    private fun versionsApart(side: PairingFailure.VersionsApart.Side, hello: HelloAnswer) = PairingFailure.VersionsApart(side,
        hello.appOffer?.takeIf { env.app.platform == Platform.Android && it.updates(env.app.trial, env.app.versionCode) }?.let { PairingLinks.cleanClaim(it.version, MaxVersion) })

    private fun notReached(at: Address, why: OfflineReason) = PairingFailure.NotReached(why, mapOf(at to why))

    /** PROTOCOL.md §2.2's refusals, each with what the person does next. */
    private fun refusalFailure(r: HttpResult.TurnedDown, hello: HelloAnswer): PairingFailure {
        val refusal = r.refusal ?: return PairingFailure.ServerSaid("", r.status >= 500)
        return when (refusal.cause) {
            Refusal.Cause.VersionMismatch -> versionsApart(if (refusal.update == Refusal.UpdateSide.App) PairingFailure.VersionsApart.Side.App else PairingFailure.VersionsApart.Side.Server, hello)
            Refusal.Cause.TooManyCodes -> PairingFailure.TooManyCodes(minutes(refusal.retryAfterSeconds ?: r.retryAfterSeconds ?: WrongCodesWindowSeconds))
            Refusal.Cause.NoCodeShowing -> PairingFailure.NoCodeShowing
            Refusal.Cause.CodeSpent -> PairingFailure.CodeSpent
            Refusal.Cause.CodeWrong -> PairingFailure.CodeWrong
            Refusal.Cause.ServerBroke -> PairingFailure.ServerSaid(PairingLinks.cleanClaim(refusal.says, MaxSays), true)
            else -> PairingFailure.ServerSaid(PairingLinks.cleanClaim(refusal.says, MaxSays), refusal.offersRetry)
        }
    }

    /** How long to wait is told in whole minutes, rounded up: who comes back when it said so isn't sent away again. */
    private fun minutes(seconds: Int): Int = maxOf(1, (seconds + 59) / 60)
}
