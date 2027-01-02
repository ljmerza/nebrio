package nebrio.desktop

import nebrio.connection.PairingLinks
import nebrio.home.SharedFile
import java.awt.Image
import java.awt.datatransfer.DataFlavor
import java.awt.datatransfer.Transferable
import java.io.File
import java.time.LocalDateTime
import java.time.format.DateTimeFormatter

/** What came in from outside, as the core takes it: a pairing link (which asks first), or words and files to share. */
sealed interface Incoming {
    data class Link(val text: String) : Incoming
    data class Share(val text: String?, val files: List<SharedFile>) : Incoming
}

/**
 * What a drop or a paste brings. One thing is often offered in several forms at once, and the form it is taken in is what the
 * person meant by it: files are files; a picture dragged out of a page brings its address along as words, so there the
 * picture counts; words copied out of a table bring a picture of themselves, so in a paste the words count.
 *
 * Nothing here chooses a server, a session or an option (CS-31): the core's share sheet and its pairing question ask.
 */
object Arrivals {
    /** Who offered a file: the desktop itself, for everything dropped or pasted (CS-30 is then the app's own folder only). */
    const val OfferedBy = "desktop"

    /** How a file manager without Java's own list names what it holds (RFC 2483). */
    private val uriList = DataFlavor("text/uri-list;class=java.lang.String")

    /** Null for nothing the app can take. */
    fun of(t: Transferable, copies: LocalCopies, how: SharedFile.How): Incoming? =
        if (how == SharedFile.How.Pasted) files(t, how) ?: words(t) ?: picture(t, copies, how)
        else files(t, how) ?: picture(t, copies, how) ?: words(t)

    /** What of a paste is the window's. Null: words, or nothing to be had, and the box with the cursor in it gets the key. */
    fun pasted(t: Transferable, copies: LocalCopies): Incoming? = of(t, copies, SharedFile.How.Pasted)?.takeIf { it is Incoming.Share && it.files.isNotEmpty() }

    /** A pairing link among the words is a link (the core asks first, CS-16); anything else is shared as words. */
    fun ofText(text: String): Incoming = if (PairingLinks.holdsLink(text)) Incoming.Link(text.trim()) else Incoming.Share(text, emptyList())

    /** Whether what is dragged over the window may be files: until it is let go, only the forms it has are told. */
    fun mayBeFiles(forms: Array<DataFlavor>): Boolean = DataFlavor.javaFileListFlavor in forms || uriList in forms

    /** The files themselves; folders and what is gone are left out. */
    fun files(t: Transferable): List<File> {
        val named = t.inForm<List<*>>(DataFlavor.javaFileListFlavor)?.filterIsInstance<File>()
            ?: t.inForm<String>(uriList)?.lines()?.filter { it.startsWith("file:") }?.mapNotNull { LocalCopies.pathOf(it.trim())?.toFile() }
        return named.orEmpty().filter(File::isFile)
    }

    private fun files(t: Transferable, how: SharedFile.How): Incoming? = files(t).takeIf { it.isNotEmpty() }?.let { found ->
        Incoming.Share(null, found.map { f ->
            val p = f.toPath().toAbsolutePath()
            SharedFile(p.toUri().toString(), f.name, LocalCopies.typeOf(p), OfferedBy, null, how)
        })
    }

    /** A picture without a file is kept as one first, named by its moment: several of a day then stand in their order. */
    private fun picture(t: Transferable, copies: LocalCopies, how: SharedFile.How): Incoming? {
        val kept = t.inForm<Image>(DataFlavor.imageFlavor)?.let(copies::keepPasted) ?: return null
        val name = "picture-${LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss"))}.png"
        return Incoming.Share(null, listOf(SharedFile(kept, name, "image/png", OfferedBy, null, how)))
    }

    private fun words(t: Transferable): Incoming? = t.inForm<String>(DataFlavor.stringFlavor)?.takeIf { it.isNotBlank() }?.let(::ofText)

    /** Null too when who offered it has gone meanwhile: a clipboard's content is fetched from its program only now. */
    private inline fun <reified T> Transferable.inForm(form: DataFlavor): T? =
        try { if (isDataFlavorSupported(form)) getTransferData(form) as? T else null } catch (_: Exception) { null }
}
