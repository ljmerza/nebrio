package nebrio.screens.apps

/**
 * Files handed between the app and the system, the rules both apps keep alike: a name from outside made
 * safe as a file name anywhere, a fresh name for the app's own copies, how large a photo is sent, the room a copy leaves
 * free, and a file's type from its name or its first bytes. How each system copies, picks, shows or saves a file is the
 * app's own.
 */
object Handed {
    /** A photo is sent at most this many pixels on its long side (PROTOCOL §2.4). */
    const val Longest = 2_576

    /**
     * JPEG's quality, of 100, for a photo made smaller. People photograph screens and pages for an agent to read, and letters are
     * what JPEG spoils first; at 90 their edges stay clean.
     */
    const val PhotoQuality = 90

    /** A copy is made only when this much room is left after it. */
    const val Margin = 64L * 1024 * 1024

    /** Whether [size] bytes can be copied where [free] bytes are free, leaving [Margin]. */
    fun roomFor(size: Long, free: Long): Boolean = free >= size + Margin

    /** A long name keeps its beginning and its end, as the server cuts it (PROTOCOL §2.4): a number, a date and every ending stay, and app and server call the file the same. */
    private const val NameLongest = 72
    private const val NameBegins = 44
    private const val NameEnds = NameLongest - NameBegins - 1

    /**
     * A name the server or another app gave, safe as a file name anywhere: no folders, no control characters, nothing a
     * system reserves (Windows' `CON`, `COM1` …), not hidden, [NameLongest] at most; [fallback] when nothing is left.
     */
    fun cleanName(name: String, fallback: String = "file"): String {
        val base = name.substringAfterLast('/').substringAfterLast('\\')
            .filter { it >= ' ' && it != '\u007f' && it !in "<>:\"|?*" }
            .trim().trimStart('.', ' ').let { if (it.length <= NameLongest) it else it.take(NameBegins) + "~" + it.takeLast(NameEnds) }
        val stem = base.substringBefore('.').uppercase()
        val reserved = stem in setOf("CON", "PRN", "AUX", "NUL") || Regex("(COM|LPT)[0-9]").matches(stem)
        return when { base.isBlank() -> fallback; reserved -> "_$base"; else -> base }
    }

    /** A fresh name for one of the app's own copies: [bytes] random bytes as hex (letters and digits only). */
    fun freshName(random: (ByteArray) -> Unit, bytes: Int = 12): String = Kept.hex(ByteArray(bytes).also(random))

    /** The kind of file a name says, by its ending; [Unknown] when it says nothing known. */
    fun typeOfName(name: String): String = Endings[name.substringAfterLast('.', "").lowercase()] ?: Unknown

    /** What a server may be sent from a device by name alone, as IANA calls it: pictures, and what people hand an agent to read. */
    private val Endings = mapOf(
        "jpg" to "image/jpeg", "jpeg" to "image/jpeg", "png" to "image/png", "gif" to "image/gif", "webp" to "image/webp", "bmp" to "image/bmp",
        "heic" to "image/heic", "heif" to "image/heic",
        "txt" to "text/plain", "log" to "text/plain", "md" to "text/plain", "json" to "application/json", "pdf" to "application/pdf", "zip" to "application/zip")

    const val Unknown = "application/octet-stream"

    /** A picture's kind from its first bytes (JPEG, PNG, GIF, WebP, HEIF), for a file whose name or picker says nothing. */
    fun sniff(head: ByteArray): String? {
        fun at(i: Int) = if (i < head.size) head[i].toInt() and 0xff else -1
        fun text(from: Int, n: Int) = if (head.size >= from + n) head.copyOfRange(from, from + n).decodeToString() else ""
        return when {
            at(0) == 0xFF && at(1) == 0xD8 -> "image/jpeg"
            at(0) == 0x89 && text(1, 3) == "PNG" -> "image/png"
            text(0, 4) == "GIF8" -> "image/gif"
            text(0, 4) == "RIFF" && text(8, 4) == "WEBP" -> "image/webp"
            text(4, 8) in setOf("ftypheic", "ftypheix", "ftypmif1", "ftyphevc") -> "image/heic"
            else -> null
        }
    }

    /** A picture that is a photo, and so made smaller before it is sent (JPEG and HEIF); others are sent sharp. */
    fun isPhoto(type: String?): Boolean = type == "image/jpeg" || type == "image/heic" || type == "image/heif"
}
