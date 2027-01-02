package nebrio.connection

import nebrio.model.common.Limits
import nebrio.model.common.LocalAt
import nebrio.model.connection.Address
import nebrio.model.connection.OutsideLinkQuestion
import nebrio.model.connection.PairingFailure
import nebrio.model.connection.PairingLink
import nebrio.model.wire.PROTOCOL_VERSION
import nebrio.talk.Visible
import okio.Buffer
import java.nio.charset.CharacterCodingException

/** What a scan, a paste or an outside link held. */
sealed interface LinkFinding {
    /** What the person is told when there is no link to pair with ([PairingFailure.NotAPairingLink], with its how-to sentence). */
    val failure: PairingFailure? get() = when (this) {
        is Found -> null
        NotALink -> PairingFailure.NotAPairingLink
        is TooLong -> PairingFailure.LinkTooLong(limit)
        is OtherVersion -> PairingFailure.VersionsApart(update)
    }

    data class Found(val link: PairingLink) : LinkFinding
    /** No pairing link in it: show a fresh one on the server ([PairingFailure.NotAPairingLink]). */
    data object NotALink : LinkFinding
    /** An absurdly long paste, turned away with a remark about its length (PROTOCOL.md §1.7). */
    data class TooLong(val limit: Int) : LinkFinding
    /** A pairing link of a contract this app doesn't speak: said before anything else of it is read, and nothing is sent. */
    data class OtherVersion(val update: PairingFailure.VersionsApart.Side) : LinkFinding
}

/**
 * Finding a pairing link in text, and cleaning what it claims (PROTOCOL.md §2.1; CS-10). The link is found anywhere in
 * pasted text. A link without a code, without a fingerprint of 64 hex characters, or without a usable address isn't
 * one, and none of its addresses may be used: nothing could be recognised there.
 */
object PairingLinks {
    const val MaxPaste = Limits.PASTED_LINK
    /** Characters of a server's name shown (PROTOCOL.md §2.1): one line on a phone. */
    const val MaxName = 64
    /** Direct addresses in a link: two for each of eight network cards. */
    const val MaxAddresses = 16
    /** Characters of a one-time code, its dashes not counted: 125 bits. */
    const val CodeLength = 25
    /** How long a code is good, as the server keeps it: time to fetch the phone and get the app. */
    const val CodeMinutes = 12
    /** Characters of a certificate's SHA-256 in hex. */
    const val FingerprintLength = 64
    /** Addresses the outside-link question shows; the rest is counted. A computer on cable and Wi-Fi with IPv4 and IPv6 has 4. */
    const val ShownFirst = 4
    /**
     * How long the yes stays shut (CS-16). A link from outside brings this question up by itself, under a finger that may be coming down for something else;
     * a yes given so would pair with a stranger's computer. In six tenths of a second that finger has landed, and nobody has read a question of three lines,
     * so nobody who has read it is kept waiting.
     */
    const val ArmAfterMillis = 600L

    /**
     * The link as the server shows it, as the browser's address bar has it on the pairing page's other faces, and as that
     * page hands it over.
     */
    private val linkPattern = Regex("""(?i)(https://[^\s/#?]+/join(\?(open|download))?|nebrio://join)#[^\s<>"'`]+""")

    /**
     * Whether [text] has a pairing link in it, one of another version of the protocol too: then it goes to pairing, which
     * says what is wrong with it, and is never shared or shown as words, since a code may be in it.
     */
    fun holdsLink(text: String): Boolean = find(text, PairingLink.From.Outside).let { it is LinkFinding.Found || it is LinkFinding.OtherVersion }

    fun find(text: String, from: PairingLink.From): LinkFinding {
        if (text.length > MaxPaste) return LinkFinding.TooLong(MaxPaste)
        for (m in linkPattern.findAll(text)) {
            val raw = m.value.trimEnd('.', ',', ';', '!', '?', ')', '}', ']', '>', '*', '_')
            otherVersion(raw)?.let { return LinkFinding.OtherVersion(it) }
            parse(raw, from)?.let { return LinkFinding.Found(it) }
        }
        return LinkFinding.NotALink
    }

    /** Who has to be updated when `speaks` doesn't have this app's contract; null when it has, or doesn't say (hello tells then). */
    private fun otherVersion(link: String): PairingFailure.VersionsApart.Side? {
        val said = partsOf(link.substringAfter('#', "")).firstOrNull { it.first == "speaks" }?.second ?: return null
        val speaks = said.split(',').map { it.toIntOrNull() ?: return null }
        return if (PROTOCOL_VERSION in speaks) null else sideToUpdate(speaks)
    }

    /** Of two that share no version, the one behind (PROTOCOL.md §2.2 step 2); a server that names none counts as behind. */
    internal fun sideToUpdate(serverSpeaks: List<Int>): PairingFailure.VersionsApart.Side =
        if (serverSpeaks.all { it < PROTOCOL_VERSION }) PairingFailure.VersionsApart.Side.Server else PairingFailure.VersionsApart.Side.App

    /** `name=value` and `name=value`, as they stand there. */
    private fun partsOf(fragment: String): List<Pair<String, String>> =
        fragment.split('&').filter { it.indexOf('=') > 0 }.map { it.substringBefore('=') to it.substringAfter('=') }

    /** One link, exactly. Null when it isn't a pairing link this app can use. */
    fun parse(link: String, from: PairingLink.From): PairingLink? {
        if ('#' !in link || otherVersion(link) != null) return null
        val page = link.substringBefore('#')
        val pageAddress = when {
            page.equals("nebrio://join", ignoreCase = true) -> null
            page.startsWith("https://", ignoreCase = true) -> addressOf(page.substring("https://".length).substringBefore('/')) ?: return null
            else -> return null
        }
        val parts = partsOf(link.substringAfter('#')).filter { it.first in Read }
        // One that is read stands there twice: which of them counts can't be known, so none does.
        if (parts.distinctBy { it.first }.size < parts.size) return null
        val said = parts.associate { (name, value) -> name to (percentDecode(value) ?: return null) }

        val code = said["code"]?.trim()?.takeIf(::isCode) ?: return null
        val fingerprint = said["proof"]?.lowercase()?.takeIf(::isFingerprint) ?: return null
        val direct = (listOf(pageAddress) + said["at"].orEmpty().split(',').take(MaxAddresses).map(::addressOf))
            .filterNotNull().filterNot { Addresses.isPublicLiteral(it.host) }.distinct().take(MaxAddresses)
        val paired = said["paired"]?.let(::addressOf)?.takeUnless { Addresses.isPublicLiteral(it.host) || it in direct }
        if (direct.isEmpty() && paired == null) return null
        return PairingLink(cleanClaim(said["name"].orEmpty(), MaxName), code, fingerprint, direct, paired, from)
    }

    /** The parts of a link this app reads (PROTOCOL.md §2.1). */
    private val Read = setOf("speaks", "proof", "code", "at", "paired", "name")

    /** An address with a user's name in front of it only looks like the one it begins with. */
    private fun addressOf(s: String): Address? = if ('@' in s) null else Addresses.parse(s)

    /** In groups with dashes, as it is shown to be read aloud, or without; it is sent as it stands. */
    private fun isCode(c: String): Boolean =
        c.all { it == '-' || it in '0'..'9' || it in 'A'..'Z' || it in 'a'..'z' } && c.count { it != '-' } == CodeLength && c.length < 2 * CodeLength

    private fun isFingerprint(f: String): Boolean = f.length == FingerprintLength && f.all { it in '0'..'9' || it in 'a'..'f' }

    /** The full-screen question for a link from outside (CS-16): agreeing is impossible until [OutsideLinkQuestion.armedAt]. */
    fun question(link: PairingLink, now: LocalAt): OutsideLinkQuestion {
        val all = link.addresses + listOfNotNull(link.pairedAddress)
        val shown = all.take(ShownFirst)
        return OutsideLinkQuestion(link, shownAt = now, armedAt = now + ArmAfterMillis, shownAddresses = shown, moreAddresses = all.size - shown.size)
    }

    /**
     * What a link says of itself, made fit to be seen (CS-10): whole in every script, and nothing in it that would make it read as another
     * name than it is ([Visible.name]).
     */
    fun cleanClaim(text: String, max: Int): String = Visible.name(text, max)

    /** Percent-decoding as UTF-8 (RFC 3986 §2.1), so a "+" is a plus; null for a broken escape or bytes that aren't UTF-8. */
    fun percentDecode(s: String): String? {
        val bytes = Buffer()
        var at = 0
        while (at < s.length) {
            val escape = s.indexOf('%', at).let { if (it < 0) s.length else it }
            bytes.writeUtf8(s, at, escape)
            if (escape == s.length) break
            val hex = s.substring(escape + 1, minOf(escape + 3, s.length))
            if (hex.length < 2 || !hex.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }) return null
            bytes.writeByte(hex.toInt(16))
            at = escape + 3
        }
        // A new decoder refuses what isn't UTF-8, where String() would put a sign in its place.
        return try { Charsets.UTF_8.newDecoder().decode(java.nio.ByteBuffer.wrap(bytes.readByteArray())).toString() } catch (_: CharacterCodingException) { null }
    }
}
