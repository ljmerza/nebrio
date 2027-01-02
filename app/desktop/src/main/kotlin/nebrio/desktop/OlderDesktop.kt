package nebrio.desktop

import nebrio.window.WordsDesktop
import java.io.File
import java.nio.file.Files

/**
 * Whether the older program's desktop app is installed beside this one (DESIGN.md §10.11), only to say so and how to
 * remove it. That it is there is all that is looked at: nothing of it is opened, read or written.
 */
object OlderDesktop {
    /** How it is removed on [system], in the app's words; null when it isn't there. [root]: where the system's folders begin (a test's own). */
    fun found(system: SystemKind, env: Map<String, String> = System.getenv(), home: String = System.getProperty("user.home"), root: File = File("/")): String? {
        val places = when (system) {
            SystemKind.Linux -> listOf(File(root, "opt/$Package"))
            SystemKind.Mac -> listOf(File(root, "Applications/$Title.app"), File(home, "Applications/$Title.app"))
            SystemKind.Windows -> listOf("LOCALAPPDATA" to Title, "LOCALAPPDATA" to "Programs\\$Title", "ProgramFiles" to Title, "ProgramFiles(x86)" to Title)
                .mapNotNull { (folder, name) -> env[folder]?.takeIf { it.isNotBlank() }?.let { File(it, name) } }
        }
        if (places.none { Files.isDirectory(it.toPath()) }) return null
        return when (system) {
            SystemKind.Linux -> WordsDesktop.olderOnLinux(Package)
            SystemKind.Mac -> WordsDesktop.olderOnMac(Title)
            SystemKind.Windows -> WordsDesktop.olderOnWindows(Title)
        }
    }

    /** What it is called: its Debian package, and the app on a Mac and on Windows. */
    private const val Package = "nebrio-client"
    private const val Title = "Nebrio Client"
}
