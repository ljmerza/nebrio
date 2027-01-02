package nebrio.isolated

import androidx.compose.runtime.Immutable
import nebrio.manage.WordsCommon
import nebrio.model.connection.Feature
import nebrio.model.schedules.ScheduleWhat.Start.Sealed
import nebrio.model.sealed.*
import nebrio.model.wire.JsonObject
import nebrio.talk.Offer
import nebrio.talk.Visible

enum class IsolatedReach { Internet, HomeNetwork, Places, NoInternet }

@Immutable data class PresetOffer(val presetId: String, val name: String, val says: String, val chosen: Boolean, val offer: Offer)
@Immutable data class ReachOffer(val reach: IsolatedReach, val label: String, val says: String, val chosen: Boolean, val offer: Offer)
@Immutable data class ListOffer(val listId: String, val name: String, val places: String, val warns: List<String>, val chosen: Boolean)
@Immutable data class MinutesOffer(val minutes: Int, val label: String, val chosen: Boolean)
/** [minutes] null: never by itself. */
@Immutable data class FinishOffer(val minutes: Int?, val label: String, val chosen: Boolean)
@Immutable data class FormSwitch(val label: String, val says: String, val on: Boolean, val offer: Offer)
/**
 * The form of an isolated start: on top the preset (none at first, the project's own before the others), how long, and what it may
 * reach; the rest under [more], whose one line [unusual] says what in there isn't as usual. [sends] always stands beside the reach
 * and is never folded away (TS-58).
 */
@Immutable data class IsolatedForm(val presets: List<PresetOffer>, val minutes: List<MinutesOffer>, val reach: List<ReachOffer>, val sends: String, val lists: List<ListOffer>, /** As many lists are chosen as fit: no other can be ticked. */ val listsFull: String?, /** As they are; [shownNames] beside them, in the same order, as they are to be drawn. */ val names: List<String>, val shownNames: List<String>, val namesWrong: String?, val neighbours: String?, val more: String, val unusual: String?,
    val onCopy: FormSwitch, val cleanStart: FormSwitch, val withoutProject: FormSwitch, val finish: List<FinishOffer>, val browser: FormSwitch, val tools: List<String>?, /** Something in it this app can't read: nothing of it can be changed here. */ val fixed: String?, val spoken: String,
    /** What the sign-in inside means, whole: drawn before every start, never folded away (TS-88). */ val signIn: String? = null,
    /** Nobody has signed in for isolated sessions there: said beside the way to [nebrio.model.device.LastScreen.Screen.AgentAccounts]. */ val signInFirst: String? = null,
    /** The person's connected tools, each to be had inside or not; empty: not asked for yet ([nebrio.talk.StartSheet.isolatedToolsShow]), a clean start has none, or a server that can't leave some out. */ val toolChoices: List<ToolChoice> = emptyList(),
    /** Can be asked for, or why the list isn't there. */ val toolsOffer: Offer = Offer(false, null), val toolsSays: String? = null,
    /** Under [more]. Which of the two images it runs in. */ val images: List<ImageOffer> = emptyList(),
    /** Under [more]. Only beside the internet, and only where the person allowed it. */ val home: FormSwitch = FormSwitch("", "", false, Offer(false, null)),
    /** null: the internet can be chosen. */ val internetShut: InternetClosed? = null,
    /** Its maker is held to by address alone: said beside the reach, never folded away. */ val makerUnread: String? = null,
    /** Under [more]. Empty: a server that doesn't count. */ val disk: List<DiskOffer> = emptyList()) {
    fun offerOf(r: IsolatedReach): Offer = if (r == IsolatedReach.HomeNetwork) home.offer else reach.firstOrNull { it.reach == r }?.offer ?: Offer(false, null)
}
/** [says]: what is in it, and its size once it is made. */
@Immutable data class ImageOffer(val image: SealedImage, val label: String, val says: String, val chosen: Boolean, val offer: Offer)
/** One of the person's connected tools, by its name. */
@Immutable data class ToolChoice(val name: String, val label: String, val chosen: Boolean)

/** The internet is off for isolated sessions there: [says] stands beside each reach that goes further, [switchOn] opens the switch ([nebrio.sealing.SealedScreen]). */
@Immutable data class InternetClosed(val says: String, val switchOn: String)
/** [size] null: as the server is set. */
@Immutable data class DiskOffer(val size: RoomSize?, val label: String, val chosen: Boolean, val offer: Offer)

/** What of a form a refusal is about ([nebrio.model.common.Refusal.field]): mark it, and bring it on the screen. */
enum class FormField { Name, Folder, AgentsMay, ReadFolders, WriteFolders, OnCopy, Reach, Places, CleanStart, Tools, Minutes, Finish, Browser, Provider, Caution, Image, Disk, /** Said at the foot of the form. */ Other;
    companion object {
        /** The last part that is known: `sealed.less.places`, `change.what.less.places` and `change.places` are all the places. Null: about no field. */
        fun of(field: String?): FormField? = field?.let { f -> f.split('.').asReversed().firstNotNullOfOrNull(::word) ?: Other }
        private fun word(w: String): FormField? = when (w) {
            "name" -> Name; "folder", "forFolder" -> Folder; "agentsMay" -> AgentsMay; "readFolders" -> ReadFolders; "writeFolders" -> WriteFolders; "onCopy" -> OnCopy; "network", "less" -> Reach
            "places", "lists", "names" -> Places; "clean" -> CleanStart; "tools" -> Tools; "minutes" -> Minutes; "finish" -> Finish; "browser" -> Browser; "disk" -> Disk; "image" -> Image; "providerId" -> Provider; "caution" -> Caution; else -> null
        }
    }
}

/** Pure: a start's choices as the wire takes them, changed one at a time. What takes nothing away is said without [SealedLess]. */
internal object IsolatedStart {
    private val W get() = WordsIsolatedForm
    const val Internet = "internet_only"; const val Home = "home_network"
    /** Offered, each about twice the one before, from one errand to the most there is. */
    val Minutes = listOf(IsolatedLimits.MORE_MINUTES, IsolatedLimits.MINUTES, 60, 120, IsolatedLimits.MINUTES_MOST)
    /** Minutes after its last word: just noticed, as usual, a meal, the most the server takes; null: never by itself. */
    val Finishes = listOf(5, IsolatedLimits.FINISH, 30, 60, null)

    fun reach(s: Sealed): IsolatedReach? = when (s.network) { Internet -> IsolatedReach.Internet; Home -> IsolatedReach.HomeNetwork
        SealedLess.NetworkWord -> when (s.less?.network) { SealedLess.Network.MakerOnly -> IsolatedReach.NoInternet; SealedLess.Network.Places -> IsolatedReach.Places; SealedLess.Network.InternetOnly -> IsolatedReach.Internet; SealedLess.Network.HomeNetwork -> IsolatedReach.HomeNetwork; else -> null }
        else -> null }
    fun known(s: Sealed) = !s.notAllKnown && reach(s) != null && s.less?.clean != SealedLess.Clean.Unknown && s.more?.finish !is SealedFinish.Unrecognised && s.more?.image != SealedImage.Unknown && s.more?.disk !is RoomSize.Unrecognised

    private fun build(s: Sealed, network: SealedLess.Network, clean: SealedLess.Clean, places: SealedPlaces?, tools: List<String>?): Sealed {
        val l = SealedLess(network, clean, if (network == SealedLess.Network.Places) places ?: SealedPlaces(emptyList(), emptyList()) else null, tools?.takeIf { clean == SealedLess.Clean.No })
        return if (l.takesSomethingAway) s.copy(network = SealedLess.NetworkWord, less = l) else s.copy(network = if (network == SealedLess.Network.HomeNetwork) Home else Internet, less = null)
    }
    private fun less(s: Sealed) = s.less ?: SealedLess(if (s.network == Home) SealedLess.Network.HomeNetwork else SealedLess.Network.InternetOnly, SealedLess.Clean.No)
    fun reach(s: Sealed, r: IsolatedReach): Sealed { val l = less(s); return build(s, when (r) { IsolatedReach.Internet -> SealedLess.Network.InternetOnly; IsolatedReach.HomeNetwork -> SealedLess.Network.HomeNetwork; IsolatedReach.Places -> SealedLess.Network.Places; IsolatedReach.NoInternet -> SealedLess.Network.MakerOnly }, l.clean, l.places, l.tools).let { if (reachesLess(r)) more(it) { m -> m.copy(browser = null) } else it } }
    /** A browser goes only beside the internet: with less, whatever a page talks it into would have no wall around it yet. */
    fun reachesLess(r: IsolatedReach?) = r != IsolatedReach.Internet && r != IsolatedReach.HomeNetwork
    fun clean(s: Sealed, c: SealedLess.Clean): Sealed { val l = less(s); return build(s, l.network, c, l.places, l.tools) }
    fun tools(s: Sealed, t: List<String>?): Sealed { val l = less(s); return build(s, l.network, l.clean, l.places, t) }
    fun places(s: Sealed, f: (SealedPlaces) -> SealedPlaces): Sealed { val l = less(s); return build(s, l.network, l.clean, f(l.places ?: SealedPlaces(emptyList(), emptyList())), l.tools) }
    /** One more than fit isn't taken. */
    fun list(s: Sealed, id: String, on: Boolean): Sealed = places(s) { p -> if (!on) p.copy(lists = p.lists - id) else if (id in p.lists || full(p)) p else p.copy(lists = p.lists + id) }
    private fun full(p: SealedPlaces?) = p != null && p.lists.size >= IsolatedLimits.LISTS_IN_A_START
    fun more(s: Sealed, f: (SealedStartMore) -> SealedStartMore): Sealed = s.copy(more = f(s.more ?: SealedStartMore()).takeIf { it != SealedStartMore() })
    fun onCopy(s: Sealed, on: Boolean) = s.copy(onCopy = on, writeFolders = if (on) emptyList() else s.writeFolders)
    fun preset(p: IsolatedPreset): Sealed = preset(p.what).copy(more = SealedStartMore(p.what.minutes, p.what.finish, p.what.browser, p.presetId, p.what.image))
    private fun preset(w: PresetWhat): Sealed = Sealed(w.network, w.readFolders, emptyList(), w.onCopy, w.less, null)
    /** A start that names no image has the one with the tools. */
    fun image(s: Sealed, i: SealedImage) = more(s) { it.copy(image = i.takeIf { x -> x == SealedImage.Small }) }
    /** Changed after it was picked, a preset is no longer what its name says. */
    fun notPreset(s: Sealed) = more(s) { it.copy(presetId = null) }

    fun inFolder(forFolder: String?, folder: String?) = forFolder == null || folder != null && (folder == forFolder || folder.startsWith(forFolder.trimEnd('/') + "/"))

    /** A name as a list shows it: one that stands for other letters (`xn--`) as it is, with its reading beside it (TS-61). */
    fun shown(n: String): String {
        val clean = Visible.line(n)
        if (n.split('.').none { it.startsWith("xn--", true) }) return clean
        val read = n.split('.').map { p -> if (p.startsWith("xn--", true)) reading(p.drop(4)) ?: return W.reads(clean, null) else p }.joinToString(".")
        return W.reads(clean, Visible.line(read))
    }
    /** RFC 3492. null: not one. */
    private fun reading(s: String): String? {
        val cut = s.lastIndexOf('-'); val out = ArrayList<Int>(); if (cut > 0) s.take(cut).forEach { out += it.code }
        var i = if (cut > 0) cut + 1 else 0; var n = 128; var at = 0L; var bias = 72; var first = true
        while (i < s.length) {
            val was = at; var w = 1L; var k = 36
            while (true) {
                if (i >= s.length) return null
                val c = s[i++].lowercaseChar(); val d = when (c) { in 'a'..'z' -> c - 'a'; in '0'..'9' -> c - '0' + 26; else -> return null }
                at += d * w; if (at > Int.MAX_VALUE) return null
                val t = (k - bias).coerceIn(1, 26); if (d < t) break
                w *= 36 - t; k += 36; if (w > Int.MAX_VALUE) return null
            }
            var delta = if (first) (at - was) / 700 else (at - was) / 2; first = false; delta += delta / (out.size + 1)
            var j = 0; while (delta > 455) { delta /= 35; j += 36 }; bias = (j + 36 * delta / (delta + 38)).toInt()
            n += (at / (out.size + 1)).toInt(); at %= out.size + 1
            if (n > 0x10ffff || n in 0xd800..0xdfff) return null
            out.add(at.toInt(), n); at++
        }
        return buildString { out.forEach { appendCodePoint(it) } }
    }

    /** `name`, `*.name`, with `:port`; the server judges anew. Null: fine. */
    fun wrongName(n: String): String? {
        val host = n.substringBefore(':'); val port = n.substringAfter(':', "")
        val bare = host.removePrefix("*.")
        return when {
            n.any { it.isWhitespace() || it.code > 0x7e || it.code < 0x21 } || '/' in n || '@' in n -> W.nameOnly
            ':' in n && port.toIntOrNull()?.let { it in 1..65535 } != true -> W.namePort
            bare.split('.').let { p -> p.size < 2 || p.any { it.isEmpty() || it.length > 63 || !it.all { c -> c.isLetterOrDigit() || c == '-' || c == '_' } } } -> W.nameOnly
            bare.substringAfterLast('.').let { it.all(Char::isDigit) || it.startsWith("0x", true) } -> W.nameNumber
            else -> null
        }
    }

    /** Null: [n] still fits among [names], or is there already. */
    fun tooManyNames(names: List<String>, n: String, most: Int): String? = if (n in names || names.size < most) null else W.listFull(most)

    fun form(s: Sealed, f: Set<Feature>, choices: IsolatedChoices?, folder: String?, homeOffer: Offer, subscription: Boolean, agent: nebrio.model.common.AgentKind? = null, box: nebrio.model.accounts.IsolatedSignIn? = null, tools: List<String>? = null, toolsSays: String? = null, images: List<SealedStatus.OfTwo>? = null,
        /** It was set without an end by time: no length is marked. */ noEnd: Boolean = false,
        /** `ServerSettings.isolatedInternet`: null, a server without that switch, where every start chooses. */ internet: Boolean? = null, server: String = WordsCommon.theServer, room: RoomSettings? = null): IsolatedForm {
        val shut = if (internet == false) InternetClosed(WordsIsolated.internetOff(server), WordsIsolated.internetTurnOn) else null
        val r = reach(s); val l = s.less; val m = s.more ?: SealedStartMore()
        val signIn = if (agent == null || !subscription) null else WordsIsolated.signInWith(less(s).network)
        val unread = if (agent == nebrio.model.common.AgentKind.Codex && subscription && r == IsolatedReach.NoInternet) WordsIsolated.makerUnread(agent) else null
        val first = if (agent == null || !subscription || box == null || box.state != nebrio.model.accounts.SignedIn.No && box.state != nebrio.model.accounts.SignedIn.NotMade) null else WordsIsolated.signInFirst(agent)
        val sends = WordsIsolated.sends(less(s).network)
        val less = Feature.SealedLess in f; val c = Feature.IsolatedChoices in f; val none = Offer(false, null)
        val fixed = if (known(s)) null else W.fixed
        fun o(x: Offer): Offer = if (fixed != null) Offer.no(fixed) else x
        fun wide(x: Offer): Offer = o(if (shut != null) Offer.no(shut.says) else x)
        val reaches = buildList {
            add(ReachOffer(IsolatedReach.Internet, W.internet, W.internetSays, r == IsolatedReach.Internet || r == IsolatedReach.HomeNetwork, wide(Offer.Yes)))
            if (c) add(ReachOffer(IsolatedReach.Places, W.places, W.placesSays, r == IsolatedReach.Places, wide(Offer.Yes)))
            if (less) add(ReachOffer(IsolatedReach.NoInternet, W.none, W.noneSays, r == IsolatedReach.NoInternet, o(if (subscription) Offer.Yes else Offer.no(WordsIsolated.providerNeedsInternet))))
        }
        fun preset(p: IsolatedPreset): Offer = if (p.broken != null) Offer.no(Visible.line(p.broken)) else if (reach(preset(p.what)) == IsolatedReach.NoInternet) o(Offer.Yes) else wide(Offer.Yes)
        val presets = if (!c) emptyList() else choices?.presets.orEmpty().filter { inFolder(it.forFolder, folder) }.sortedBy { it.forFolder == null }.map { p -> PresetOffer(p.presetId, Visible.line(p.name), says(p.what, choices), m.presetId == p.presetId, preset(p)) }
        val places = l?.places
        val lists = if (r != IsolatedReach.Places) emptyList() else choices?.lists.orEmpty().filter { inFolder(it.forFolder, folder) || it.listId in places?.lists.orEmpty() }.sortedBy { it.forFolder == null }.map { list(it, it.listId in places?.lists.orEmpty()) }
        val clean = l?.clean ?: SealedLess.Clean.No
        val unusual = listOfNotNull(if (r == IsolatedReach.HomeNetwork) W.unusualHome else null, if (s.onCopy) W.unusualCopy else null, when (clean) { SealedLess.Clean.OwnLeftOut -> W.unusualClean; SealedLess.Clean.ProjectLeftOutToo -> W.unusualWithoutProject; else -> null },
            m.finish?.let { WordsIsolated.finish(it)?.replaceFirstChar(Char::lowercase) }, if (m.browser == true) W.unusualBrowser else null, WordsIsolated.imageUnusual(m.image), l?.tools?.let { W.unusualTools }, s.readFolders.size.takeIf { it > 0 }?.let(W::mayRead), s.writeFolders.size.takeIf { it > 0 }?.let(W::mayChange), m.disk?.let(W::unusualDisk))
        val minute = m.minutes ?: if (noEnd) null else IsolatedLimits.MINUTES
        val disk = if (room == null || Feature.IsolatedRoom !in f) emptyList() else (listOf(null) + RoomSize.Disk.map { RoomSize.UpTo(it) } + RoomSize.NoLimit + m.disk).distinct().map { d -> DiskOffer(d, if (d == null) WordsIsolated.diskAsSet(room.disk) else WordsIsolated.size(d), d == m.disk, o(Offer.Yes)) }
        return IsolatedForm(presets, if (!c) emptyList() else (Minutes + listOfNotNull(minute)).distinct().sorted().map { MinutesOffer(it, WordsCommon.duration(it * 60L), it == minute) }, reaches, sends, lists, if (full(places) && lists.any { !it.chosen }) WordsIsolated.listsFull else null, places?.names.orEmpty(), places?.names.orEmpty().map(::shown), if (r == IsolatedReach.Places && places?.let { it.lists.isEmpty() && it.names.isEmpty() } != false) W.chosenNothing else null,
            if (r == IsolatedReach.Places) WordsIsolated.neighbours else null, W.folded, if (unusual.isEmpty()) null else unusual.joinToString(", ").replaceFirstChar(Char::uppercase),
            FormSwitch(W.onCopy, W.onCopySays, s.onCopy, o(Offer.Yes)),
            FormSwitch(W.clean, W.cleanSays, clean == SealedLess.Clean.OwnLeftOut || clean == SealedLess.Clean.ProjectLeftOutToo, if (less) o(Offer.Yes) else none),
            FormSwitch(W.withoutProject, W.withoutProjectSays, clean == SealedLess.Clean.ProjectLeftOutToo, if (less && clean != SealedLess.Clean.No) o(Offer.Yes) else none),
            if (!c) emptyList() else (Finishes + listOfNotNull((m.finish as? SealedFinish.After)?.minutes)).distinct().sortedBy { it ?: Int.MAX_VALUE }.map { n -> FinishOffer(n, W.finish(n),
                when (val x = m.finish) { null -> n == IsolatedLimits.FINISH; is SealedFinish.After -> x.minutes == n; SealedFinish.Never -> n == null; else -> false }) },
            FormSwitch(W.browser, W.browserSays, m.browser == true, if (Feature.IsolatedBrowser !in f) none else o(if (reachesLess(r)) Offer.no(W.withInternetOnly) else Offer.Yes)), l?.tools, fixed,
            listOfNotNull(WordsIsolated.session, if (r == IsolatedReach.HomeNetwork) W.presetHome.replaceFirstChar(Char::uppercase) else reaches.firstOrNull { it.chosen }?.label ?: fixed, minute?.takeIf { c }?.let { WordsCommon.duration(it * 60L) }, unusual.joinToString(", ").ifBlank { null }, sends).let { WordsCommon.sentences(*it.toTypedArray(), signIn, unread, first) }, signIn, first,
            if (!c || clean != SealedLess.Clean.No || tools == null) emptyList() else (tools + l?.tools.orEmpty()).distinct().map { ToolChoice(it, Visible.line(it), l?.tools?.let { t -> it in t } != false) }, if (c && clean == SealedLess.Clean.No) o(Offer.Yes) else none, toolsSays,
            listOf(SealedImage.WithTools, SealedImage.Small).map { i -> val one = images?.firstOrNull { it.which == i }
                ImageOffer(i, WordsIsolated.image(i), WordsIsolated.imageSays(i, one), (m.image ?: SealedImage.WithTools) == i, o(if (one == null || one.image.state == SealedStatus.Image.State.Ready || one.image.state == SealedStatus.Image.State.Outdated) Offer.Yes else Offer.no(WordsIsolated.imageNotMade))) },
            FormSwitch(W.home, W.homeSays, r == IsolatedReach.HomeNetwork, wide(if (reachesLess(r)) Offer.no(W.withInternetOnly) else homeOffer)), shut, unread, disk)
    }

    fun list(l: PlaceList, chosen: Boolean) = ListOffer(l.listId, Visible.line(l.name), l.places.joinToString(", ") { shown(it.name) }, l.places.flatMap { p -> p.warns.map { warn(p.name, it) } }, chosen)
    fun warn(name: String, w: PlaceList.Warns) = W.warns(shown(name), w)
    fun says(w: PresetWhat, choices: IsolatedChoices?): String {
        val r = when (reach(preset(w))) { IsolatedReach.Internet -> W.presetInternet; IsolatedReach.HomeNetwork -> W.presetHome; IsolatedReach.NoInternet -> WordsIsolated.noInternet; null -> WordsIsolated.less
            IsolatedReach.Places -> w.less?.places.let { p -> W.presetPlaces(p?.lists.orEmpty().map { id -> choices?.lists?.firstOrNull { it.listId == id }?.let { "“${Visible.line(it.name)}”" } ?: W.listGone } + p?.names.orEmpty().map(::shown)) } }
        return listOfNotNull(r, w.minutes?.let { WordsCommon.duration(it * 60L) }, if (w.onCopy) W.unusualCopy else null, w.less?.copy(network = SealedLess.Network.InternetOnly)?.let(WordsIsolated::parts)?.joinToString(", ")?.ifBlank { null }, w.finish?.let { WordsIsolated.finish(it)?.replaceFirstChar(Char::lowercase) },
            if (w.browser == true) W.unusualBrowser else null, WordsIsolated.imageUnusual(w.image), w.readFolders.size.takeIf { it > 0 }?.let(W::mayRead)).joinToString(", ")
    }

    // ---- kept while the system may end the app: a start with less reach must never come back as one with more

    fun json(s: Sealed): JsonObject = with(nebrio.talk.J) { obj("network" to s.network, "onCopy" to s.onCopy, "less" to s.less?.let { l -> obj("network" to l.network.wire, "clean" to l.clean.wire, "lists" to l.places?.lists, "names" to l.places?.names, "tools" to l.tools) },
        "minutes" to s.more?.minutes, "after" to (s.more?.finish as? SealedFinish.After)?.minutes, "never" to (s.more?.finish == SealedFinish.Never).takeIf { it }, "browser" to s.more?.browser, "presetId" to s.more?.presetId, "image" to s.more?.image?.wire,
        "disk" to (s.more?.disk as? RoomSize.UpTo)?.gb, "diskNoLimit" to (s.more?.disk == RoomSize.NoLimit).takeIf { it }) }
    fun read(o: JsonObject): Sealed? = with(nebrio.talk.J) {
        val less = o.o("less")?.let { l ->
            val n = SealedLess.Network.entries.firstOrNull { it.wire == l.s("network") && it != SealedLess.Network.Unknown } ?: return null
            val c = SealedLess.Clean.entries.firstOrNull { it.wire == l.s("clean") && it != SealedLess.Clean.Unknown } ?: return null
            SealedLess(n, c, if (n == SealedLess.Network.Places) SealedPlaces(l.strings("lists"), l.strings("names")) else null, if (l.members.containsKey("tools")) l.strings("tools") else null)
        }
        val network = o.s("network") ?: return null
        val image = o.s("image")?.let { w -> SealedImage.entries.firstOrNull { it.wire == w && it != SealedImage.Unknown } ?: return null }
        if ((network == SealedLess.NetworkWord) != (less != null)) return null
        Sealed(network, emptyList(), emptyList(), o.b("onCopy") == true, less, SealedStartMore(o.n("minutes")?.toInt(), o.n("after")?.let { SealedFinish.After(it.toInt()) } ?: if (o.b("never") == true) SealedFinish.Never else null, o.b("browser"), o.s("presetId"), image,
            o.n("disk")?.let { RoomSize.UpTo(it.toInt()) } ?: if (o.b("diskNoLimit") == true) RoomSize.NoLimit else null).takeIf { it != SealedStartMore() })
    }
}
