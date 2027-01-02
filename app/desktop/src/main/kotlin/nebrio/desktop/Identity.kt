package nebrio.desktop

import nebrio.model.common.AppMark
import nebrio.model.connection.Platform
import nebrio.platform.AppIdentity
import nebrio.platform.FileStore
import nebrio.screens.apps.Kept
import java.io.File
import java.security.SecureRandom

/**
 * What this installation says about itself when pairing: a mark made once and kept in the desktop's
 * own folder, the one key's alias, the computer's name (which the person sees on the server's list of devices), the
 * system and its version, and the app's version as the package gives it.
 */
object Identity {
    const val KeyAlias = "nebrio-desktop-device"

    fun of(store: FileStore, env: Map<String, String> = System.getenv(), random: SecureRandom = SecureRandom()): AppIdentity {
        val id = Kept.appMark(store, random::nextBytes)
        return AppIdentity(
            appMark = AppMark(id),
            keyAlias = KeyAlias,
            deviceName = computerName(env),
            deviceModel = "${System.getProperty("os.name") ?: "Desktop"} ${System.getProperty("os.version") ?: ""}".trim() + " (${System.getProperty("os.arch") ?: "?"})",
            platform = Platform.Desktop,
            appVersion = version,
            versionCode = codeOf(version),
        )
    }

    /** The build says it (`desktop/build.gradle.kts`), to every test as well; started in any other way it has none, and says the lowest a server takes (`hello.app.versionCode` is 1 or more). */
    val version: String get() = System.getProperty("nebrio.version") ?: "0.0.1"

    /** One number from the version (DESIGN.md §11.2): 1.0.0 is 1000000. */
    fun codeOf(version: String): Long = version.split('.').map { it.toLong() }.let { (major, minor, patch) -> major * 1_000_000 + minor * 1_000 + patch }

    /** The computer's own name, without asking the network (that can hang): the environment, then `/etc/hostname`. */
    fun computerName(env: Map<String, String>, hostnameFile: File = File("/etc/hostname")): String =
        listOfNotNull(env["COMPUTERNAME"], env["HOSTNAME"], runCatching { hostnameFile.readText() }.getOrNull())
            .map { it.trim() }.firstOrNull { it.isNotEmpty() }?.take(72) ?: "Desktop"
}
