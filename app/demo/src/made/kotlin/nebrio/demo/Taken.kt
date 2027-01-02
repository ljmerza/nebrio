package nebrio.demo

import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import java.io.File
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId

/** Every picture of the phone, in the order a person meets them, and the wide one for the project's page. */
object Pictures {
    /** The points of a common phone's screen: 360 × 800 units, three points to each. */
    const val Width = 1080
    const val Height = 2400
    /** What the code host asks of a project's preview: 1280 × 640, under a megabyte. */
    const val WideWidth = 1280
    const val WideHeight = 640
    const val WideMost = 1_000_000L

    const val Wide = "preview"
    val phone = listOf("home", "under", "ask", "question", "answer", "changes", "helpers", "terminal", "new-session", "runs-on", "usage")
    val all = phone + Wide

    /** Where the demo's module lies, and where pictures are put before they are looked over. */
    val module get() = File(System.getProperty("nebrio.demo"))
    val taken get() = File(System.getProperty("nebrio.demo.taken"))

    /** "Now" in the pictures: this day, in the middle of a morning, so that no picture is of a night at which nobody sits there. */
    fun morning(day: LocalDate = LocalDate.now()): Long = day.atTime(LocalTime.of(10, 24)).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()
}

/** Whether the list has this session: as a card, or as a line under whoever started it. */
fun nebrio.home.HomePicture.lists(session: String): Boolean = groups.flatMap { it.cards }.any { c ->
    c.sessionId.value == session || c.hanging?.rows.orEmpty().any { (it.line.opens as? nebrio.model.sessions.HangingLine.Opens.SessionPage)?.session?.value == session } }

/** Words as they stood in a picture, and where. [drawn]: letters on the screen; else what a screen reader says in their place. */
data class Words(val text: String, val left: Int, val top: Int, val right: Int, val bottom: Int, val drawn: Boolean)

/** One picture with the words in it, so that what differs between two of them can be told. */
class Taken(val name: String, val width: Int, val height: Int, val argb: IntArray, val words: List<Words>) {
    fun save(folder: File) = Png.write(folder.resolve("$name.png"), width, height, argb)
}

/** All words under [node], each with the room it was drawn in. */
fun wordsUnder(node: SemanticsNode): List<Words> = buildList {
    fun go(n: SemanticsNode) {
        val b = n.boundsInRoot
        val drawn = n.config.getOrNull(SemanticsProperties.Text).orEmpty().map { it.text } + listOfNotNull(n.config.getOrNull(SemanticsProperties.EditableText)?.text)
        val heard = n.config.getOrNull(SemanticsProperties.ContentDescription).orEmpty()
        if (b.width > 0 && b.height > 0) (drawn.map { it to true } + heard.map { it to false }).filter { it.first.isNotBlank() }
            .forEach { (said, seen) -> add(Words(said, b.left.toInt(), b.top.toInt(), kotlin.math.ceil(b.right).toInt(), kotlin.math.ceil(b.bottom).toInt(), seen)) }
        n.children.forEach(::go)
    }
    go(node)
}

/** Writes every word of the pictures, so that names can be looked for in them too. */
fun saveWords(half: String, pictures: List<Taken>) = Pictures.taken.resolve("words").also { it.mkdirs() }.resolve("$half.txt").writeText(pictures.flatMap { it.words }.joinToString("\n") { it.text })

/** Writes what went between [servers] and the app, each frame as a sample of its own, for `check-frames.ts`. */
fun saveFrames(half: String, servers: List<DemoServer>) {
    val to = Pictures.taken.resolve("frames/$half").also { it.deleteRecursively(); it.mkdirs() }
    servers.flatMap { it.frames }.forEachIndexed { n, (name, frame) -> to.resolve("$name~demo-$half-$n.json").writeText(nebrio.model.wire.Json.write(frame)) }
}
