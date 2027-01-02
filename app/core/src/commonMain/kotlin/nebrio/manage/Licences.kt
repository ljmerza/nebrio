package nebrio.manage

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import nebrio.model.wire.Json
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonObject
import nebrio.model.wire.JsonString
import nebrio.model.wire.JsonValue
import nebrio.platform.*

/** One text of a part, by its path from the folder of `notices.json`. [of]: the piece of the part it is for, where it isn't for all of it. */
@Immutable
data class LicenceFile(val path: String, val of: String? = null)

/** Something others made that is in the app, by its name and version; Nebrio itself where it has a licence. [note]: what its licence asks to be said besides. */
@Immutable
data class LicencePart(val name: String, val licence: String?, val copyright: List<String>, val texts: List<LicenceFile>, val from: String? = null, val note: String? = null)

/** The page of licences. [says]: there is nothing to list, and why; null while it is being read, and when there is. [whole]: all of it can be read as one text. */
@Immutable
data class LicencesPicture(val parts: List<LicencePart> = emptyList(), val whole: Boolean = false, val says: String? = null)

/** One text to read, by its paragraphs, below whose it is and what has to be said of it. [says]: in its place, when there is none. */
@Immutable
data class LicenceText(val title: String, val copyright: List<String> = emptyList(), val from: String? = null, val note: String? = null, val paragraphs: List<String> = emptyList(), val says: String? = null)

/**
 * What the app is made of besides itself, read from what the release laid beside it. `notices.json` has the one form of DESIGN.md §11.1; where it isn't
 * there or has another, the texts themselves are listed, which are what the licences ask for.
 */
class Licences internal constructor(private val from: NoticesFolder, private val scope: CoroutineScope) {
    private val flow by lazy { MutableStateFlow(LicencesPicture()).also { f -> scope.launch(Dispatchers.IO) { f.value = list(from) } } }
    val picture: StateFlow<LicencesPicture> get() = flow

    /** The text of [part], or with null all of it as one. */
    fun text(part: LicencePart?): StateFlow<LicenceText> = MutableStateFlow(LicenceText(part?.name ?: WordsLicences.whole, part?.copyright.orEmpty(), part?.from, part?.note)).also { f ->
        scope.launch(Dispatchers.IO) {
            val texts = if (part == null) listOfNotNull(from.read(WHOLE)?.let { null to it }) else part.texts.mapNotNull { t -> from.read(t.path)?.let { t.of to it } }
            f.value = f.value.copy(paragraphs = texts.flatMap { (of, t) -> listOfNotNull(of?.let(WordsLicences::of)) + paragraphs(t) }, says = WordsLicences.noText.takeIf { texts.isEmpty() })
        }
    }

    internal companion object {
        const val WHOLE = "NOTICES"
        const val BY_PART = "notices.json"
        const val TEXTS = "licences"

        fun list(from: NoticesFolder): LicencesPicture {
            val files = from.licences().sorted().map { "$TEXTS/$it" }
            val named = from.read(BY_PART)?.let { t -> try { parts(Json.parse(t), files.toSet()) } catch (_: Exception) { null } }.orEmpty()
            val parts = named.ifEmpty { files.map { f -> LicencePart(f.removePrefix("$TEXTS/").substringBeforeLast('.'), null, emptyList(), listOf(LicenceFile(f))) } }
            val whole = from.read(WHOLE)?.isNotBlank() == true
            return LicencesPicture(parts, whole, if (parts.isEmpty()) (if (whole) WordsLicences.onlyWhole else WordsLicences.none) else null)
        }

        /** Nebrio's own licence first, once it has one; then each of `parts`, in the order it is written in. Null: the form is another. */
        private fun parts(v: JsonValue, files: Set<String>): List<LicencePart>? {
            val o = v as? JsonObject ?: return null
            // Only files that are there: a path in the list never leads out of its folder.
            fun there(path: String) = path.takeIf { it in files }
            val own = (o.members["ownLicence"] as? JsonObject)?.let { l ->
                val name = l.word("name") ?: return null
                LicencePart(WordsLicences.nebrio, name, emptyList(), listOfNotNull(l.word("text")?.let(::there)).map { LicenceFile(it) })
            }
            val parts = (o.members["parts"] as? JsonArray ?: return null).items.map { x ->
                val p = x as? JsonObject ?: return null
                LicencePart("${p.word("name") ?: return null} ${p.word("version") ?: return null}", p.word("licence") ?: return null,
                    (p.members["copyright"] as? JsonArray ?: return null).items.map { (it as? JsonString ?: return null).value },
                    (p.members["texts"] as? JsonArray ?: return null).items.mapNotNull { t -> (t as? JsonObject ?: return null).let { f -> there(f.word("path") ?: return null)?.let { LicenceFile(it, f.word("of")) } } },
                    p.word("from"), p.word("note"))
            }
            return listOfNotNull(own) + parts
        }
        private fun JsonObject.word(key: String): String? = (members[key] as? JsonString)?.value

        /** Licence texts are set for paper, in lines of 70 characters. Lines of one paragraph are joined, so they fit any window; what stands apart, or in from the edge, stays. */
        fun paragraphs(text: String): List<String> = text.replace("\r\n", "\n").split(Regex("\n[ \\t\u000c]*\n+")).map { p ->
            val lines = p.lines().map { it.trimEnd() }.filter { it.isNotBlank() }
            if (lines.size > 1 && lines.drop(1).any { it.startsWith("  ") != lines[1].startsWith("  ") }) lines.joinToString("\n") else lines.joinToString(" ") { it.trim() }
        }.filter { it.isNotBlank() }
    }
}

/** The page of licences. Whoever opens it looks for one name or one text. */
object WordsLicences {
    const val title = "Licences"
    const val sub = "Open source licences"
    const val intro = "Nebrio is built with these people's work. Choose a name to read its licence."
    const val whole = "All licences as one text"
    const val nebrio = "Nebrio itself"
    /** Over a text that is for one piece of a part only. */
    fun of(piece: String) = "For $piece in it:"
    fun from(where: String) = "From $where"
    const val onlyWhole = "The list can't be read here. Everything is in the one text below."
    const val none = "This trial build comes without the licences. Every release has them."
    const val noText = "Its text isn't among the files. It is in the one text of all licences."
}
