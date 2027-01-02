package nebrio.talk

import nebrio.platform.*
import java.net.IDN

/**
 * What a link in a chat or a terminal leads to (VS-28, VS-29). Only web addresses open, and only
 * after the person saw the whole address with the real site made plain; an address on the computer itself opens as a
 * preview through the app; the path of a picture on the computer opens the picture; anything else does nothing.
 */
sealed interface LinkTarget {
    /**
     * A web address. [whole] is the address exactly as it will be opened (hidden characters revealed); [site] is the host
     * as the network will see it (international names in their ASCII form, so look-alike letters can't pose as another
     * site); [registrable] is the part of it that names who owns it; [notTheSite] is anything written before `@`, which a
     * crafted link uses to look like another site (RFC 3986).
     */
    data class Web(val whole: String, val site: String, val registrable: String, val notTheSite: String?, val shownHost: String?, val plain: Boolean) : LinkTarget
    /** A development site on the computer itself: opened through the app (`web.open site`), never directly. */
    data class OnComputer(val port: Int, val path: String, val whole: String) : LinkTarget
    /** The path of a picture on the computer: opened as a picture through the app (`files.open`). */
    data class PictureOnComputer(val path: String) : LinkTarget
    /** Anything else: nothing happens. */
    data object Nothing : LinkTarget
}

object Links {
    /**
     * What countries' registries put before their own two letters for commerce, schools, offices and the like (`co.uk`, `or.jp`, `gv.at`),
     * by the alphabet. One that is missing here shows a name too short to be anybody's, which is seen; a longer rule ("any short label")
     * would show `paypal.xyz.io` as one owner's name, which isn't.
     */
    private val secondLevel = setOf("ac", "co", "com", "edu", "go", "gov", "gv", "ltd", "mil", "ne", "net", "nic", "or", "org", "plc", "sch")
    private val loopbackNames = setOf("localhost", "127.0.0.1", "0.0.0.0", "::1", "[::1]")

    /**
     * Judges [raw] (a link's address, or a path). [computerHosts] are the server's own addresses: a link to one of them, or
     * to loopback, is the computer itself.
     */
    fun judge(raw: String, computerHosts: Set<String> = emptySet()): LinkTarget {
        val text = raw.trim()
        if (text.isEmpty()) return LinkTarget.Nothing
        if (text.startsWith("/") || text.startsWith("~/") || text.lowercase().startsWith("file://")) {
            val path = if (text.lowercase().startsWith("file://")) text.substring(7).let { if (it.startsWith("localhost/")) it.substring(9) else it } else text
            return if (Pictures.named(path) && !path.contains('\n')) LinkTarget.PictureOnComputer(percentDecode(path)) else LinkTarget.Nothing
        }
        val schemeEnd = text.indexOf("://")
        if (schemeEnd <= 0) return LinkTarget.Nothing
        val scheme = text.substring(0, schemeEnd).lowercase()
        if (scheme != "http" && scheme != "https") return LinkTarget.Nothing
        val rest = text.substring(schemeEnd + 3)
        val authorityEnd = rest.indexOfFirst { it == '/' || it == '?' || it == '#' }.let { if (it < 0) rest.length else it }
        val authority = rest.substring(0, authorityEnd)
        val path = rest.substring(authorityEnd)
        val at = authority.lastIndexOf('@')
        val userInfo = if (at >= 0) authority.substring(0, at) else null
        val hostPort = if (at >= 0) authority.substring(at + 1) else authority
        val (hostRaw, port) = splitHostPort(hostPort) ?: return LinkTarget.Nothing
        if (hostRaw.isEmpty()) return LinkTarget.Nothing
        val host = hostRaw.lowercase().trimEnd('.')
        if (host in loopbackNames || host.removeSurrounding("[", "]") in computerHosts || host in computerHosts) {
            val p = port ?: if (scheme == "https") 443 else 80
            return LinkTarget.OnComputer(p, path.ifEmpty { "/" }, Visible.reveal(text).text)
        }
        val ascii = try { IDN.toASCII(host, IDN.ALLOW_UNASSIGNED) } catch (_: IllegalArgumentException) { return LinkTarget.Nothing }
        val shown = if (ascii != host) host else null
        return LinkTarget.Web(
            whole = Visible.reveal(text).text,
            site = ascii,
            registrable = registrable(ascii),
            notTheSite = userInfo?.let { Visible.reveal(percentDecode(it)).text },
            shownHost = shown?.let { Visible.reveal(it).text },
            plain = scheme == "http",
        )
    }

    private fun splitHostPort(hp: String): Pair<String, Int?>? {
        if (hp.startsWith("[")) {
            val end = hp.indexOf(']')
            if (end < 0) return null
            val port = hp.substring(end + 1).removePrefix(":").takeIf { it.isNotEmpty() }?.let { it.toIntOrNull() ?: return null }
            return hp.substring(0, end + 1) to port
        }
        val colon = hp.lastIndexOf(':')
        if (colon < 0) return hp to null
        val port = hp.substring(colon + 1).let { if (it.isEmpty()) null else it.toIntOrNull() ?: return null }
        return hp.substring(0, colon) to port
    }

    /** The part of a host that names who owns it, wherever the app says so: the last two labels, or three under a known second level (`co.uk`). */
    fun registrable(host: String): String {
        if (host.startsWith("[") || host.all { it.isDigit() || it == '.' }) return host
        val labels = host.split('.').filter { it.isNotEmpty() }
        if (labels.size <= 2) return labels.joinToString(".")
        val tld = labels.last()
        val second = labels[labels.size - 2]
        val take = if (tld.length == 2 && second in secondLevel) 3 else 2
        return labels.takeLast(take).joinToString(".")
    }

    private fun percentDecode(s: String): String = try { java.net.URLDecoder.decode(s.replace("+", "%2B"), "UTF-8") } catch (_: IllegalArgumentException) { s }

    private val urlPattern = Regex("""https?://[^\s<>()\[\]{}"'`]+""")

    /** Web addresses written bare in text, with their places, trailing punctuation left out. */
    fun findIn(text: String): List<IntRange> = urlPattern.findAll(text).map { m ->
        var end = m.range.last
        while (end > m.range.first && text[end] in ".,;:!?") end--
        m.range.first..end
    }.toList()
}
