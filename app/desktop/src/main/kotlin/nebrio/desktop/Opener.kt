package nebrio.desktop

import java.nio.file.Files
import java.nio.file.Path

/**
 * What is handed to the system to open, by the system's own program for it. Whatever that program becomes (it may turn into the person's
 * browser) is left alone and never stopped.
 */
class Opener(private val programs: Programs) {
    /** Opens [url] in the browser. Only web addresses: nothing else is handed to an opener from here. */
    fun browse(url: String): Boolean = isWeb(url) && open(url)

    /** Opens the file [p] with the program the person has for its kind. */
    fun open(p: Path): Boolean = open(p.toAbsolutePath().toString())

    /** An address or a file: each system has one program for both. */
    private fun open(what: String): Boolean = when (programs.system) {
        SystemKind.Linux -> started("xdg-open", what)
        SystemKind.Mac -> started("open", what)
        SystemKind.Windows -> started("rundll32", "url.dll,FileProtocolHandler", what)
    }

    /** Shows [p] in its folder, chosen there where the file manager can; a folder is opened as itself. */
    fun reveal(p: Path): Boolean {
        val file = p.toAbsolutePath()
        if (Files.isDirectory(file)) return open(file)
        return when (programs.system) {
            SystemKind.Linux -> shownByFileManager(file) || open(file.parent)
            SystemKind.Mac -> started("open", "-R", file.toString())
            // explorer ends 1 even when it did what was asked: that it was started is all that can be told.
            SystemKind.Windows -> programs.open("explorer", listOf("/select,$file")) !is Ran.CouldNotStart
        }
    }

    /** A file manager that isn't open yet needs a second or two to start; after five the folder is opened the plain way. freedesktop's File Manager Interface: a list of addresses in GVariant's writing, where only `'` would end one early, and no start-up id. */
    private fun shownByFileManager(file: Path): Boolean = programs.run("gdbus", listOf("call", "--session", "--dest", "org.freedesktop.FileManager1",
        "--object-path", "/org/freedesktop/FileManager1", "--method", "org.freedesktop.FileManager1.ShowItems",
        "['${file.toUri().toASCIIString().replace("'", "%27")}']", ""), timeoutMillis = 5_000).ok

    private fun started(name: String, vararg args: String): Boolean = programs.open(name, args.toList()).ok

    companion object {
        fun isWeb(url: String): Boolean {
            val u = try { java.net.URI(url) } catch (_: Exception) { return false }
            return u.scheme?.lowercase() in setOf("https", "http") && !u.host.isNullOrBlank()
        }
    }
}
