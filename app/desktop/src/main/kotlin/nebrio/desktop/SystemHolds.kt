package nebrio.desktop

/**
 * Whether the system is holding the app's notifications back, and where the person mends it, for [DesktopNotifications].
 * Only what can be read without asking is read: GNOME's "do not disturb" (`show-banners`), and Windows' switch for all
 * notifications (`ToastEnabled`). A Mac doesn't let another program read its Focus or the app's own notification switch, so
 * there it is "can't tell".
 */
object SystemHolds {
    /** True: held; false: not; null: can't tell. */
    fun notificationsHeld(programs: Programs, timeout: Long = 2_000): Boolean? = when (programs.system) {
        SystemKind.Linux -> programs.run("gsettings", listOf("get", "org.gnome.desktop.notifications", "show-banners"), timeoutMillis = timeout)
            .takeIf { it.ok }?.text?.trim()?.let { when (it) { "false" -> true; "true" -> false; else -> null } }
        SystemKind.Windows -> programs.run("reg", listOf("query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\PushNotifications", "/v", "ToastEnabled"), timeoutMillis = timeout)
            .takeIf { it.ok }?.text?.let { SystemStyle.regValue(it, "ToastEnabled") }?.let { it == 0 }
        SystemKind.Mac -> null
    }

    /** Opens the system's notification settings; false where it couldn't. */
    fun openNotificationSettings(programs: Programs): Boolean = when (programs.system) {
        // One that isn't there or can't start says so at once; one still running after this is on the screen.
        SystemKind.Linux -> programs.open("gnome-control-center", listOf("notifications"), waitMillis = 2_000).ok
        SystemKind.Mac -> programs.open("open", listOf("x-apple.systempreferences:com.apple.preference.notifications")).ok
        // explorer ends with 1 even when it opened the page: only its absence counts.
        SystemKind.Windows -> programs.open("explorer", listOf("ms-settings:notifications")) !is Ran.CouldNotStart
    }
}
