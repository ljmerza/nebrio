package nebrio.manage

import nebrio.platform.*
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.model.accounts.Credit
import nebrio.model.accounts.EntryKind
import nebrio.model.accounts.KeyCheck
import nebrio.model.accounts.KeyInput
import nebrio.model.accounts.ModelsToPick
import nebrio.model.accounts.Provider
import nebrio.model.accounts.ProviderKind
import nebrio.model.accounts.ProviderPicks
import nebrio.model.accounts.Service
import nebrio.model.common.AgentKind
import nebrio.model.common.LocalAt
import nebrio.model.common.ProviderId
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.connection.ServerView
import nebrio.model.wire.CheckProvider
import nebrio.model.wire.ListModels
import nebrio.model.wire.ReadCredit
import nebrio.model.wire.ReadServices
import nebrio.model.wire.RemoveProvider
import nebrio.model.wire.SaveProvider
import java.net.Inet4Address
import java.net.InetAddress
import java.net.URI
import java.time.ZoneId

data class ProviderRow(
    val id: ProviderId,
    val name: String,
    val subscription: Boolean,
    val sendsTo: String,
    val models: String?,
    val key: String?,
    /** As far as can be told; empty when nothing can be learnt (never a zero). */
    val credit: List<String>,
    val trouble: String?,
    val sessions: String,
    val removable: Boolean,
    val editable: Boolean,
    val spoken: String,
)

data class ProvidersPicture(val serverName: String, val known: Boolean, val rows: List<ProviderRow>, val old: Boolean, val press: Press, val question: YesQuestion?, val note: String?)

/** The providers of Claude Code on one server. Opening the page reads credit afresh. */
class ProvidersKept(
    private val link: ServerLink,
    private val server: ServerKey,
    private val ticker: Ticker,
    private val zone: ZoneId,
    parent: CoroutineScope,
) : ScreenMind(parent) {
    private val press = MutableStateFlow<Press>(Press.Ready)
    private val yes = YesKeeper()
    /** The last good reading per provider; a failed reading leaves it. */
    private val credits = MutableStateFlow<Map<ProviderId, Credit>>(emptyMap())
    private val view = link.viewOrNull(server)

    val picture: StateFlow<ProvidersPicture> = scope.picture(view, ticker.now, scope.picture(press, yes.question) { p, q -> p to q }, credits) { v, now, pq, cr -> draw(v, now, pq.first, pq.second, cr) }

    init { readCredit() }

    private fun draw(v: ServerView?, now: LocalAt, p: Press, q: YesQuestion?, cr: Map<ProviderId, Credit>): ProvidersPicture {
        val name = v?.name ?: ""
        val list = v?.picture?.providers
        if (v == null || list == null) return ProvidersPicture(name, v?.picture == null, emptyList(), v?.live != true, p, q,
            if (v?.picture != null) WordsCommon.needsUpdating(name) else null)
        val sorted = list.sortedBy { if (it.kind == ProviderKind.Subscription) 0 else 1 }
        val rows = sorted.map { pr ->
            val sub = pr.kind == ProviderKind.Subscription
            val c = listOfNotNull(pr.credit, cr[pr.id]).maxByOrNull { it.readAt }
            val creditLines = c?.let { WordsAccounts.creditLines(it.copy(readAt = v.local(it.readAt)), now) }.orEmpty()
            val trouble = pr.trouble?.takeIf { CardMaker.stillCounts(v, it, now) }?.let { WordsAccounts.providerTroubleShort(pr.name, it, now, zone, v::local) }
            val sendsTo = if (sub) WordsAccounts.subscriptionDetail else WordsAccounts.sendsTo(pr.address)
            val models = WordsAccounts.usesModels(pr.models)
            val key = if (sub) null else WordsAccounts.keyStored(pr.hasKey)
            ProviderRow(pr.id, if (sub) WordsAccounts.subscription else pr.name, sub, sendsTo, models, key, creditLines, trouble, WordsAccounts.sessionsUsing(pr.sessionsUsing),
                !sub && v.live, !sub && v.live, listOfNotNull(if (sub) WordsAccounts.subscription else pr.name, sendsTo, models, key).plus(creditLines).plus(listOfNotNull(trouble)).joinToString(". ") + ".")
        }
        return ProvidersPicture(name, true, rows, !v.live, p, q, null)
    }

    /** Reads credit of every OpenRouter provider; others have no figure (and no zero is shown). */
    fun readCredit() {
        scope.launch {
            val ps = view.value?.picture?.providers.orEmpty().filter { it.kind == ProviderKind.OpenRouter && it.hasKey }
            for (pr in ps) {
                val r = link.act(server) { id, c -> ReadCredit(id, pr.id, c) }
                if (r is Acted.Ok) credits.update { it + (pr.id to r.value) }
            }
        }
    }

    val question: StateFlow<YesQuestion?> get() = yes.question
    fun yes() = scope.launch { press.first { !it.busy }; yes.yes() }
    fun no() = yes.no()

    /** Removing asks first and says how many sessions will stop. The subscription can't be removed. */
    fun remove(id: ProviderId) {
        val pr = view.value?.picture?.providers?.firstOrNull { it.id == id } ?: return
        if (pr.kind == ProviderKind.Subscription) return
        yes.onceAgreed(YesQuestion(WordsAccounts.removeTitle(pr.name), WordsAccounts.removeSays(pr.name, pr.sessionsUsing), null, null, emptyList(), WordsAccounts.remove, WordsCommon.keepAsIs)) { c -> send(id, pr.name, c) }
    }

    private fun send(id: ProviderId, pname: String, confirmed: List<String>) {
        press.value = Press.OnItsWay
        scope.launch {
            val name = picture.value.serverName
            val r = link.act(server, confirmed, untilKnown = true) { rid, c -> RemoveProvider(rid, id, c) }
            press.value = if (r is Acted.NeedsYes) { yes.ask(r.confirmation, WordsAccounts.removeTitle(pname), WordsAccounts.remove) { c -> send(id, pname, c) }; Press.Ready }
            else r.press(name, WordsAccounts.removed)
        }
    }
}

// =====================================================================================================================

data class ProviderFormPicture(
    val serverName: String,
    val editing: Boolean,
    val kind: ProviderKind,
    val name: String,
    val address: String,
    val models: ProviderPicks,
    /** Only whether a key was typed or is stored: the key itself never comes back (AS-1). */
    val keyTyped: Boolean,
    val keyStored: Boolean,
    val keyHint: String?,
    /** Problems by field ("name", "address", "key"), in the app's words. */
    val problems: Map<String, String>,
    val check: String?,
    val checking: Boolean,
    val saved: Boolean,
    val modelChoices: List<String>,
    val modelNote: String?,
    val press: Press,
    val old: Boolean,
    /** Keep the screen out of screenshots and the list of running apps: a key is being typed. */
    val secure: Boolean = false,
    /** What was said it is, on a server with the one list ([Entries]); null: the older form, with its two kinds. */
    val what: String? = null,
    /** The services to choose from, while it is one and none is chosen yet. By the alphabet. */
    val services: List<Service>? = null, val servicesNote: String? = null,
    /** A service that answers at several places: which is meant. */
    val addresses: List<Service.Address> = emptyList(),
    /** False: Anthropic itself, which has no address to give. */
    val asksAddress: Boolean = true,
    /** Who sees what is written, who is paid, and what else its documentation says: said before the key is typed. */
    val toKnow: List<String> = emptyList(),
    /** Back to choosing among the services. */
    val canChooseAgain: Boolean = false,
)

/**
 * Adding or changing one provider. The typed key is held here as characters only until it is sent, then wiped (AS-5); a
 * check or save whose address or key changed meanwhile has its answer dropped.
 */
class ProviderEntry(
    private val link: ServerLink,
    private val server: ServerKey,
    private val existing: Provider?,
    parent: CoroutineScope,
    /** What the person said it is; null: a server without the one list, or changing one that is there. */
    private val adding: EntryKind? = null,
) : ScreenMind(parent) {
    private data class Fields(val kind: ProviderKind, val name: String, val address: String, val models: ProviderPicks, val serviceId: String? = null)
    private sealed interface Known { data object Asking : Known; data object Lost : Known; data class Got(val list: List<Service>) : Known }
    private val oneList = link.viewOrNull(server).value?.picture?.runsOn != null
    private val known = MutableStateFlow<Known>(Known.Asking)

    private val fields = MutableStateFlow(Fields(existing?.kind ?: when (adding) { EntryKind.AnthropicKey -> ProviderKind.AnthropicKey; EntryKind.Service, EntryKind.OwnAddress -> ProviderKind.AnthropicCompatible; else -> ProviderKind.OpenRouter },
        existing?.name ?: "", existing?.address ?: "", existing?.models ?: ProviderPicks(null, null, null, null), existing?.serviceId))
    @Volatile private var key: CharArray? = null
    private val keyTyped = MutableStateFlow(false)
    private val problems = MutableStateFlow<Map<String, String>>(emptyMap())
    private val check = MutableStateFlow<String?>(null)
    private val checking = MutableStateFlow(false)
    private val saved = MutableStateFlow(false)
    private val press = MutableStateFlow<Press>(Press.Ready)
    private val models = MutableStateFlow<Pair<List<String>, String?>>(emptyList<String>() to null)
    @Volatile private var edits = 0
    @Volatile private var basedOn: String? = existing?.revision
    @Volatile private var keyStored = existing?.hasKey == true
    private val view = link.viewOrNull(server)

    private val a = scope.picture(fields, keyTyped, problems, check) { f, k, pr, c -> Quad(f, k, pr, c) }
    private val b = scope.picture(checking, saved, press, models) { c, s, p, m -> Quad(c, s, p, m) }
    val picture: StateFlow<ProviderFormPicture> = scope.picture(a, b, view, known) { x, y, v, k ->
        val f = x.a; val list = (k as? Known.Got)?.list.orEmpty(); val service = serviceOf(f, list)
        val choosing = oneList && existing == null && adding == EntryKind.Service && f.serviceId == null && k != Known.Lost
        ProviderFormPicture(v?.name ?: "", existing != null, f.kind, f.name, f.address, f.models, x.b, keyStored,
            if (existing != null && keyStored && !x.b) WordsAccounts.keepTyped() else null, x.c, x.d, y.a, y.b, y.d.first, y.d.second, y.c, v?.live != true,
            secure = x.b, what = if (oneList) service?.name ?: WordsRunsOn.kind(entryKind(f)) else null,
            services = if (choosing) list.filter { it.serviceId != Anthropic && it.serviceId != OpenRouterId } else null,
            servicesNote = if (oneList && adding == EntryKind.Service && k == Known.Lost) WordsRunsOn.servicesLost else if (choosing && k == Known.Asking) nebrio.talk.Words.loading() else null,
            addresses = service?.addresses?.takeIf { it.size > 1 }.orEmpty(), asksAddress = f.kind != ProviderKind.AnthropicKey,
            toKnow = if (!oneList || choosing) emptyList() else if (service != null) (listOf(service.sees, service.paid) + service.notes).map(nebrio.talk.Visible::line)
                else if (f.kind != ProviderKind.AnthropicKey) listOf(WordsRunsOn.ownSees, WordsRunsOn.ownPaid, WordsRunsOn.ownNote) else emptyList(),
            canChooseAgain = oneList && existing == null && adding == EntryKind.Service && f.serviceId != null)
    }

    private fun entryKind(f: Fields) = when { f.kind == ProviderKind.AnthropicKey -> EntryKind.AnthropicKey; f.kind == ProviderKind.OpenRouter -> EntryKind.OpenRouter; f.serviceId != null || adding == EntryKind.Service -> EntryKind.Service; else -> EntryKind.OwnAddress }
    private fun serviceOf(f: Fields, list: List<Service>): Service? {
        val id = when (f.kind) { ProviderKind.AnthropicKey -> Anthropic; ProviderKind.OpenRouter -> OpenRouterId; else -> f.serviceId } ?: return null
        // An address changed to another's isn't that service any more: nothing of it is said then. One on the person's own computers may stand anywhere.
        return list.firstOrNull { it.serviceId == id }?.takeIf { s -> f.kind == ProviderKind.AnthropicKey || f.address.isBlank() && f.kind == ProviderKind.OpenRouter || s.addresses.all { it.address.startsWith("http:") } || s.addresses.any { host(it.address) == host(f.address) } }
    }

    init { if (oneList) readServices() }
    /** The list is the server's; it is asked for with the form and not kept. Without it the form still takes an address and a key. */
    private fun readServices() { scope.launch {
        val r = link.act(server) { id, c -> ReadServices(id, c) }
        known.value = if (r is Acted.Ok) Known.Got(r.value) else Known.Lost
        if (r is Acted.Ok && existing == null && fields.value.kind == ProviderKind.OpenRouter) fields.update { f -> if (f.address.isEmpty()) f.copy(address = serviceOf(f, r.value)?.addresses?.firstOrNull()?.address ?: "", name = f.name.ifBlank { WordsRunsOn.kind(EntryKind.OpenRouter) }) else f }
    } }
    /** The service it is: what is known of it is filled in, and every field can still be changed. */
    fun chooseService(serviceId: String) {
        val s = (known.value as? Known.Got)?.list?.firstOrNull { it.serviceId == serviceId } ?: return
        fields.update { it.copy(serviceId = s.serviceId, address = s.addresses.firstOrNull()?.address ?: "", name = it.name.ifBlank { s.name }) }; edited()
    }
    /** Another service: what the first one filled in goes, and so does a key typed for it. */
    fun chooseAgain() { if (existing != null || adding != EntryKind.Service) return; fields.update { Fields(it.kind, "", "", ProviderPicks(null, null, null, null)) }; setKey(CharArray(0)); models.value = emptyList<String>() to null
        // One saved before in this form is on the list by now, with its key: this is another.
        keyStored = false; basedOn = null; saved.value = false; press.value = Press.Ready }

    private data class Quad<A, B, C, D>(val a: A, val b: B, val c: C, val d: D)

    private fun edited() { edits++; check.value = null; problems.value = emptyMap() }

    fun setKind(k: ProviderKind) { if (existing == null) { fields.update { it.copy(kind = k) }; edited() } }
    fun setName(n: String) { fields.update { it.copy(name = n) }; problems.update { it - "name" } }
    fun setAddress(a: String) { fields.update { it.copy(address = a) }; edited() }
    fun setModels(m: ProviderPicks) { fields.update { it.copy(models = m) } }

    /** Takes the typed key; the caller's array is wiped. An empty key while editing means "keep it". */
    fun setKey(typed: CharArray) {
        val old = key
        key = typed.copyOf().takeIf { it.isNotEmpty() }
        typed.fill('\u0000'); old?.fill('\u0000')
        keyTyped.value = key != null
        edited()
    }

    override fun close() { key?.fill('\u0000'); key = null; super.close() }

    /** Problems found here, before anything is sent (AS-3, AS-4). */
    fun localProblems(): Map<String, String> {
        val f = fields.value
        val out = LinkedHashMap<String, String>()
        val name = f.name.trim()
        if (name.isEmpty()) out["name"] = WordsAccounts.nameMissing() else if (name.length > nebrio.model.common.Limits.PROVIDER_NAME) out["name"] = WordsAccounts.nameTooLong()
        val addr = f.address.trim()
        if (f.kind != ProviderKind.AnthropicKey && (f.kind != ProviderKind.OpenRouter || addr.isNotEmpty())) addressProblem(addr)?.let { out["address"] = it }
        key?.let { k -> if (keyAsMeant(k) == null) out["key"] = WordsAccounts.keyBad() }
        if (key == null) {
            val newHost = existing != null && existing.hasKey && host(existing.address) != host(addr.ifEmpty { null })
            if (newHost) out["key"] = WordsAccounts.keyForNewHost()
            else if ((f.kind == ProviderKind.OpenRouter || f.kind == ProviderKind.AnthropicKey || service()?.key == Service.Key.Needed) && !keyStored) out["key"] = WordsAccounts.wantsKey()
        }
        return out
    }

    private fun keyInput(forHost: String?): KeyInput {
        val k = key
        if (k != null) return KeyInput.Typed(keyAsMeant(k)!!)
        if (keyStored && host(existing?.address) == forHost) return KeyInput.Keep
        // It takes any word for a key, so there is nothing to ask the person for: its own name goes.
        return service()?.takeIf { it.key == Service.Key.AnyWord }?.let { KeyInput.Typed(it.serviceId.toCharArray()) } ?: KeyInput.None
    }
    private fun service(): Service? = serviceOf(fields.value, (known.value as? Known.Got)?.list.orEmpty())
    /** What it offers, where the try said so; else that the names are typed. */
    private fun offered(c: KeyCheck) {
        if (c !is KeyCheck.Works) return
        val l = c.models.orEmpty()
        if (l.isNotEmpty()) models.value = l.map { it.id } to WordsRunsOn.typeModels
        else if (c.noList) models.value = emptyList<String>() to WordsRunsOn.noList
    }

    /** Tries the key and address without saving. How long the service is given to answer, the server decides; the button says that it is trying for as long. */
    fun check() {
        val p = localProblems()
        problems.value = p
        if (p.isNotEmpty() || checking.value) return
        val f = fields.value
        val addr = f.address.trim().ifEmpty { null }
        val input = keyInput(host(addr))
        val at = edits
        checking.value = true
        check.value = WordsAccounts.checking
        scope.launch {
            try {
                val r = link.act(server) { id, c -> CheckProvider(id, f.kind, input, existing?.id, addr, c) }
                if (edits != at) { check.value = WordsAccounts.checkDropped(); return@launch }
                if (r is Acted.Ok) offered(r.value)
                check.value = when (r) { is Acted.Ok -> WordsAccounts.check(r.value); else -> (r.press(picture.value.serverName, "") as? Press.Refused)?.says ?: WordsCommon.notConnected(picture.value.serverName) }
            } finally { (input as? KeyInput.Typed)?.key?.fill('\u0000'); checking.value = false }
        }
    }

    /** Saves. The key is wiped once sent; a refused key keeps the form open; a key not tried is said to be so. */
    fun save() {
        val p = localProblems()
        problems.value = p
        if (p.isNotEmpty() || press.value.busy) return
        val f = fields.value
        val addr = f.address.trim().ifEmpty { null }
        val input = keyInput(host(addr))
        val at = edits
        press.value = Press.OnItsWay
        scope.launch {
            val name = picture.value.serverName
            try {
                val r = link.act(server) { id, c -> SaveProvider(id, existing?.id, basedOn, f.kind, f.name.trim(), addr, input, f.models, c, f.serviceId) }
                when (r) {
                    is Acted.Ok -> {
                        if (input is KeyInput.Typed) { key?.fill('\u0000'); key = null; keyTyped.value = false }
                        keyStored = r.value.provider.hasKey
                        basedOn = r.value.provider.revision
                        val c = r.value.check; offered(c)
                        check.value = if (c is KeyCheck.KeyUntried) WordsAccounts.savedUnchecked(c) else WordsAccounts.check(c)
                        val refusedKey = c is KeyCheck.KeyTurnedDown
                        saved.value = !refusedKey
                        press.value = if (refusedKey) Press.Refused(WordsAccounts.check(c), false) else Press.Done(if (c is KeyCheck.KeyUntried) WordsAccounts.savedUnchecked(c) else WordsAccounts.saved())
                    }
                    is Acted.Refused -> {
                        val ref = r.refusal
                        if (ref.cause == Refusal.Cause.Stale) {
                            basedOn = view.value?.picture?.providers?.firstOrNull { it.id == existing?.id }?.revision
                            press.value = Press.Refused(WordsAccounts.stale(), false)
                        } else if (ref.cause == Refusal.Cause.Invalid && ref.field != null) {
                            problems.value = mapOf(ref.field to when (ref.field) {
                                "key" -> if (edits == at && existing != null && key == null) WordsAccounts.keyForNewHost() else WordsAccounts.keyBad()
                                "address" -> WordsAccounts.addressPlain()
                                "name" -> WordsAccounts.nameTooLong()
                                else -> WordsCommon.refusal(ref, name)
                            })
                            press.value = Press.Refused(problems.value.values.first(), false)
                        } else press.value = r.press(name, "")
                    }
                    else -> press.value = r.press(name, "")
                }
            } finally { (input as? KeyInput.Typed)?.key?.fill('\u0000') }
        }
    }

    /** What the provider lists, to choose a model from (an incomplete or stand-in list says so). */
    fun listModels(query: String? = null) {
        scope.launch {
            val r = link.act(server) { id, c -> ListModels(id, AgentKind.ClaudeCode, existing?.id, query, c) }
            if (r is Acted.Ok<ModelsToPick>) models.value = r.value.models.map { it.model.id } to r.value.gap
        }
    }

    companion object {
        /** The two of the server's services that are kinds of their own here. */
        private const val Anthropic = "anthropic"; private const val OpenRouterId = "openrouter"

        /** The key without the line breaks a copied one ends with; null when it is empty or holds what no key has in it (AS-4). */
        fun keyAsMeant(k: CharArray): CharArray? {
            var end = k.size
            while (end > 0 && (k[end - 1] == '\n' || k[end - 1] == '\r')) end--
            if (end == 0) return null
            for (i in 0 until end) if (k[i].code !in 0x21..0x7e) return null
            return k.copyOf(end)
        }

        fun host(address: String?): String? = address?.let { try { URI(it.trim()).host?.lowercase() } catch (_: Exception) { null } }

        /** May a key travel to this address (AS-3)? By https to any; without it no further than this computer, a private network or a VPN. */
        fun addressProblem(a: String): String? {
            if (a.isEmpty()) return WordsAccounts.addressMissing()
            val u = try { URI(a) } catch (_: Exception) { return WordsAccounts.addressBad() }
            val scheme = u.scheme?.lowercase()
            if (scheme != "https" && scheme != "http") return WordsAccounts.addressBad()
            if (u.rawUserInfo != null || (u.rawAuthority?.contains('@') == true)) return WordsAccounts.addressUserInfo()
            val host = u.host ?: return WordsAccounts.addressBad()
            if (scheme == "http" && !privateHost(host)) return WordsAccounts.addressPlain()
            return null
        }

        fun privateHost(h: String): Boolean {
            val host = h.trim('[', ']').lowercase()
            if (host == "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".home.arpa")) return true
            val literal = host.all { it.isDigit() || it == '.' } || host.contains(':')
            if (!literal) return false
            val ip = try { InetAddress.getByName(host) } catch (_: Exception) { return false }
            if (ip.isLoopbackAddress || ip.isSiteLocalAddress || ip.isLinkLocalAddress) return true
            val b = ip.address
            if (ip is Inet4Address) return (b[0].toInt() and 0xff) == 100 && (b[1].toInt() and 0xc0) == 64 // 100.64/10, private VPNs
            return (b[0].toInt() and 0xfe) == 0xfc // fc00::/7
        }
    }
}
