package nebrio.desktop

import java.io.File
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption

/** The one name this app has on a computer: its folders, its entries in the keychain, its links, its start with the computer. */
const val DesktopName = "nebrio-desktop"

/**
 * Every folder and file name of the desktop app on the three systems (DESIGN.md §11.1), worked out from the system's
 * environment and nothing else: nothing is made or looked at here.
 */
class SystemFolders(
    val system: SystemKind,
    private val env: Map<String, String> = System.getenv(),
    private val home: String = System.getProperty("user.home"),
) {
    /** A variable of the XDG rules counts only when it is a whole path. */
    private fun xdg(name: String): String? = env[name]?.takeIf { it.startsWith("/") }
    private val local get() = env["LOCALAPPDATA"]?.takeIf { it.isNotBlank() } ?: "$home\\AppData\\Local"
    private fun at(parent: String, child: String): Path = File(parent, child).toPath()

    /** What the app keeps. On Windows the local folder, which doesn't travel with a roaming profile. */
    val data: Path get() = when (system) {
        SystemKind.Linux -> at(xdg("XDG_DATA_HOME") ?: "$home/.local/share", DesktopName)
        SystemKind.Mac -> at(home, "Library/Application Support/$DesktopName")
        SystemKind.Windows -> at(local, DesktopName)
    }

    /** Where the running app's socket lies: the user's runtime folder, which the system empties when the user leaves. */
    val run: Path get() = when (system) {
        SystemKind.Linux -> xdg("XDG_RUNTIME_DIR")?.let { at(it, DesktopName) } ?: data.resolve("run")
        SystemKind.Mac -> at(home, "Library/Caches/$DesktopName/run")
        SystemKind.Windows -> data.resolve("run")
    }

    /** Where the program itself may lie: put there by the one line, or by a package. */
    val program: List<Path> get() = when (system) {
        SystemKind.Linux -> listOf(at(home, ".local/lib/$DesktopName"), Path.of("/opt/$DesktopName"))
        SystemKind.Mac -> listOf(Path.of("/Applications/Nebrio.app"))
        SystemKind.Windows -> listOf(at(local, "Programs\\Nebrio"))
    }

    /** Linux: what starts with the computer, and the entry that takes pairing links. */
    val autostart: Path get() = at(xdg("XDG_CONFIG_HOME") ?: "$home/.config", "autostart/$DesktopName.desktop")
    val links: Path get() = at(xdg("XDG_DATA_HOME") ?: "$home/.local/share", "applications/$DesktopName-links.desktop")

    /** Linux: where a package or the one line puts the app's entry in the menus, which takes links too; the first there counts. */
    val entries: List<Path> get() = (listOf(xdg("XDG_DATA_HOME") ?: "$home/.local/share") +
        (env["XDG_DATA_DIRS"]?.takeIf { it.isNotBlank() } ?: "/usr/local/share:/usr/share").split(':').filter { it.startsWith("/") }).map { at(it, "applications/$DesktopName.desktop") }

    /** A Mac's: what starts with the computer. */
    val agent: Path get() = at(home, "Library/LaunchAgents/$AgentLabel.plist")

    companion object {
        /** The launch agent's name, beside the server's `io.github.ljmerza.nebrio.host`. The build gives the Mac's app the same. */
        const val AgentLabel = "io.github.ljmerza.nebrio.desktop"
    }
}

/**
 * Starting with the computer, only when the person asks, and the `nebrio://` links handed to this app. Both name the
 * installed app's own launcher ([launcher], from the package): run from a build folder there is nothing stable to name, so
 * neither is offered. Linux: an autostart entry, and for the links the entry of the package, or a hidden one where there is
 * none; a Mac: a launch agent (the bundle's Info.plist names the scheme); Windows: the user's Run key, and the links' keys
 * under `HKCU\Software\Classes`, by `reg`. When the app is removed the links go back to whoever had them ([leave]).
 */
class SystemPlaces(private val programs: Programs, private val launcher: String?, val folders: SystemFolders = SystemFolders(programs.system)) {
    private val system get() = programs.system
    val canStartWithComputer: Boolean get() = launcher != null
    private val runKey = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run"
    private fun reg(vararg args: String) = programs.run("reg", args.toList(), timeoutMillis = QuickMillis)

    /** Whether the app starts with the computer now (as the system has it, not as remembered). */
    fun startsWithComputer(): Boolean = when (system) {
        SystemKind.Linux -> Files.isRegularFile(folders.autostart)
        SystemKind.Mac -> Files.isRegularFile(folders.agent)
        SystemKind.Windows -> reg("query", runKey, "/v", DesktopName).ok
    }

    /** Asked for, or no longer: true when the system now has it so. */
    fun startWithComputer(on: Boolean): Boolean {
        val exe = launcher ?: return false
        try {
            when (system) {
                SystemKind.Linux -> if (on) write(folders.autostart, desktopEntry(exe, "--hidden", autostart = true)) else Files.deleteIfExists(folders.autostart)
                SystemKind.Mac -> if (on) write(folders.agent, launchAgent(exe)) else Files.deleteIfExists(folders.agent)
                SystemKind.Windows -> if (on) reg("add", runKey, "/v", DesktopName, "/t", "REG_SZ", "/d", "\"$exe\" --hidden", "/f") else reg("delete", runKey, "/v", DesktopName, "/f")
            }
        } catch (_: java.io.IOException) { return false }
        return startsWithComputer() == on
    }

    /** Makes pairing links open this app, also where another program took them before. Twice is once. */
    fun registerLinks(): Boolean {
        val exe = launcher ?: return false
        return when (system) {
            SystemKind.Linux -> {
                // The package's own entry goes with the package, and the links then go back by themselves. One of ours beside it would stay.
                val packaged = folders.entries.firstOrNull { Files.isRegularFile(it) }?.takeIf { starts(it, exe) }
                try { if (packaged != null) Files.deleteIfExists(folders.links) else write(folders.links, desktopEntry(exe, "%u", autostart = false)) } catch (_: java.io.IOException) { return false }
                val own = (packaged ?: folders.links).fileName.toString()
                val asked = programs.run("xdg-mime", listOf("query", "default", LinkType), timeoutMillis = QuickMillis)
                asked.ok && asked.text.trim() == own || programs.run("xdg-mime", listOf("default", own, LinkType), timeoutMillis = QuickMillis).ok
            }
            // The bundle's Info.plist names the scheme; which of two apps that name it is asked, the system has to be told.
            SystemKind.Mac -> programs.run("osascript", listOf("-l", "JavaScript", "-e", MacTakesLinks), timeoutMillis = QuickMillis).let { it.ok && it.text.trim() == "0" }
            SystemKind.Windows -> {
                val key = LinkKey
                val before = linkCommand(key)
                // Another program's are kept whole beside, to be given back.
                if (before != null && !isOurs(before, exe)) { reg("delete", LinksBefore, "/f"); reg("copy", key, LinksBefore, "/s", "/f") }
                reg("add", key, "/ve", "/d", "URL:Nebrio pairing link", "/f").ok && reg("add", key, "/v", "URL Protocol", "/d", "", "/f").ok &&
                    reg("add", "$key\\shell\\open\\command", "/ve", "/d", "\"$exe\" \"%1\"", "/f").ok
            }
        }
    }

    /**
     * What a package has the app do before it goes (`--leave`): nothing starts with the computer any more, and links open what they opened
     * before, unless another program has taken them since. [there]: whether a program is still where it was.
     */
    fun leave(there: (String) -> Boolean = { File(it).exists() }): Boolean {
        val exe = launcher ?: return false
        val stopped = !startsWithComputer() || startWithComputer(false)
        return stopped && when (system) {
            // The system passes over what isn't there any more (a package's entry, an app in the Trash).
            SystemKind.Linux -> try { Files.deleteIfExists(folders.links); true } catch (_: java.io.IOException) { false }
            SystemKind.Mac -> true
            SystemKind.Windows -> {
                if (linkCommand(LinkKey)?.let { isOurs(it, exe) } == true) {
                    reg("delete", LinkKey, "/f")
                    val before = linkCommand(LinksBefore)
                    if (before != null && !isGone(before, there)) reg("copy", LinksBefore, LinkKey, "/s", "/f")
                }
                reg("delete", OwnKey, "/f")
                linkCommand(LinkKey)?.let { isOurs(it, exe) } != true
            }
        }
    }

    private fun starts(entry: Path, exe: String): Boolean = try {
        Files.readAllLines(entry).any { l -> l.startsWith("Exec=$exe ") || l.startsWith("Exec=${execQuoted(exe)} ") }
    } catch (_: java.io.IOException) { false }

    /** What `reg` says a link under [key] opens; null where there is nothing. */
    private fun linkCommand(key: String): String? = reg("query", "$key\\shell\\open\\command", "/ve").takeIf { it.ok }?.text

    /** By the program's name and its folder's alone: `reg` writes a person's name in the letters of an old code page. */
    private fun isOurs(command: String, exe: String) = exe.split('\\').takeLast(2).joinToString("\\", "\\", "\"") in command

    /** Only a path that surely came through whole is judged. */
    private fun isGone(command: String, there: (String) -> Boolean): Boolean =
        Regex("\"([A-Za-z]:\\\\[\\x20-\\x7e&&[^\"%]]+)\"").find(command)?.groupValues?.get(1)?.let { !there(it) } ?: false

    private fun write(p: Path, text: String) {
        Files.createDirectories(p.parent)
        val beside = p.resolveSibling(".${p.fileName}.tmp")
        Files.writeString(beside, text)
        Files.move(beside, p, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
    }

    companion object {
        /** What a pairing link begins with (PROTOCOL.md §3). */
        const val LinkScheme = "nebrio"
        private const val LinkType = "x-scheme-handler/$LinkScheme"
        /** Windows: what a link opens, and beside the app's own name what it opened before this app. */
        private const val LinkKey = "HKCU\\Software\\Classes\\$LinkScheme"
        private const val OwnKey = "HKCU\\Software\\$DesktopName"
        private const val LinksBefore = "$OwnKey\\LinksBefore"
        /** Launch Services' own call, made by the system's script runner; it answers 0 when it is done. */
        private const val MacTakesLinks = "ObjC.import('CoreServices'); $.LSSetDefaultHandlerForURLScheme($('$LinkScheme'), $('${SystemFolders.AgentLabel}'))"
        /** The system's small programs answer at once; one that hasn't after this long won't. */
        private const val QuickMillis = 5_000L

        /** A `.desktop` entry's Exec value: quoted, with `"`, `` ` ``, `$` and `\` escaped as the specification asks. */
        fun execQuoted(exe: String): String = "\"" + exe.replace("\\", "\\\\\\\\").replace("\"", "\\\"").replace("`", "\\`").replace("$", "\\$") + "\""

        /** Quoted only where it has to be: `xdg-mime` takes the quotes for a part of the name, and then doesn't find the program. */
        fun execWord(exe: String): String = if (Regex("[A-Za-z0-9/._+-]+").matches(exe)) exe else execQuoted(exe)

        fun desktopEntry(exe: String, arg: String, autostart: Boolean): String = buildString {
            // A program that is gone isn't offered: a package can't take out what lies in a person's own folders.
            append("[Desktop Entry]\nType=Application\nName=Nebrio\nTryExec=${exe.replace("\\", "\\\\")}\n")
            append("Exec=${execWord(exe)} $arg\n")
            append("Icon=$DesktopName\nTerminal=false\n")
            if (autostart) append("X-GNOME-Autostart-enabled=true\n") else append("NoDisplay=true\nMimeType=$LinkType;\n")
        }

        private fun xml(s: String) = s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

        fun launchAgent(exe: String): String = """<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${SystemFolders.AgentLabel}</string>
  <key>ProgramArguments</key><array><string>${xml(exe)}</string><string>--hidden</string></array>
  <key>RunAtLoad</key><true/>
</dict></plist>
"""

        /** What the AppImage's `AppRun` says of itself: the folder it is in for this one start, and the path that starts it again. */
        const val AppDirVariable = "NEBRIO_DESKTOP_APPDIR"
        const val LauncherVariable = "NEBRIO_DESKTOP_LAUNCHER"

        /**
         * The installed app's launcher, by a path that still starts it tomorrow; null when there is none: run from a build, or on a Mac
         * out of the disk image or from the made-up place macOS starts a downloaded app in. [program] is what jpackage sets.
         */
        fun launcherOfPackage(program: String? = System.getProperty("jpackage.app-path"), env: Map<String, String> = System.getenv()): String? {
            if (program == null || !File(program).exists()) return null
            val from = env[AppDirVariable]; val stays = env[LauncherVariable]
            // Only when this very program lies in there: a program started by another one has that one's environment.
            if (from != null && stays != null && stays.startsWith("/") && File(program).startsWith(from)) return stays.takeIf { File(it).exists() }
            return program.takeUnless { it.startsWith("/Volumes/") || "/AppTranslocation/" in it }
        }

        /** Asked by a package: [TakeLinks] once the files are there, [Leave] before they go. The app does it and ends, without a window or its folders. */
        const val TakeLinks = "--take-links"
        const val Leave = "--leave"
    }
}
