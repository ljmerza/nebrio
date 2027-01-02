package nebrio.desktop

/**
 * What the system says about how things should look, read once at start by its own programs, each with a short
 * time limit; an answer that can't be read leaves the plain default. [dark]: the system's light or dark; [textScale]:
 * how much larger the system draws its words (1.0 = as designed); [uiScale]: Linux's whole-screen scale, which Java
 * doesn't read by itself from GNOME; [lessMotion]: animations switched off.
 */
data class SystemStyle(val dark: Boolean? = null, val textScale: Float = 1f, val uiScale: Int? = null, val lessMotion: Boolean = false) {
    companion object {
        fun read(programs: Programs, timeout: Long = 2_000): SystemStyle = when (programs.system) {
            SystemKind.Linux -> {
                // A gsettings that hangs or isn't there is asked once, not once per setting.
                var gone = false
                fun g(key: String): String? = if (gone) null else programs.run("gsettings", listOf("get", "org.gnome.desktop.interface", key), timeoutMillis = timeout)
                    .also { if (it is Ran.WasStopped || it is Ran.CouldNotStart) gone = true }.takeIf { it.ok }?.text?.trim()
                SystemStyle(
                    dark = g("color-scheme")?.let { parseColorScheme(it) } ?: g("gtk-theme")?.let { it.contains("dark", ignoreCase = true) },
                    textScale = g("text-scaling-factor")?.let(::parseFactor) ?: 1f,
                    uiScale = g("scaling-factor")?.let(::parseUint)?.takeIf { it in 1..4 },   // more is no screen there is, and would leave no way back to the settings
                    lessMotion = g("enable-animations") == "false",
                )
            }
            SystemKind.Mac -> {
                val style = programs.run("defaults", listOf("read", "-g", "AppleInterfaceStyle"), timeoutMillis = timeout)
                val motion = programs.run("defaults", listOf("read", "com.apple.universalaccess", "reduceMotion"), timeoutMillis = timeout)
                SystemStyle(
                    dark = when { style.ok -> style.text.trim().equals("Dark", true); style is Ran.SaysNo && style.exit == 1 -> false; else -> null },
                    lessMotion = motion.ok && motion.text.trim() == "1",
                )
            }
            SystemKind.Windows -> {
                fun q(key: String, value: String) = programs.run("reg", listOf("query", key, "/v", value), timeoutMillis = timeout).takeIf { it.ok }?.text?.let { regValue(it, value) }
                SystemStyle(
                    dark = q("HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize", "AppsUseLightTheme")?.let { it == 0 },
                    textScale = q("HKCU\\Software\\Microsoft\\Accessibility", "TextScaleFactor")?.let { (it / 100f).coerceIn(1f, 2.25f) /* what the setting's slider goes to */ } ?: 1f,
                    lessMotion = q("HKCU\\Control Panel\\Desktop\\WindowMetrics", "MinAnimate") == 0,
                )
            }
        }

        fun parseColorScheme(s: String): Boolean? = when (s.trim('\'', '"', ' ')) {
            "prefer-dark" -> true
            "prefer-light", "default" -> false
            else -> null
        }

        /** `1.25` → 1.25, within what GNOME's own schema lets it be. */
        fun parseFactor(s: String): Float? = s.trim().toFloatOrNull()?.takeIf { it.isFinite() }?.coerceIn(0.5f, 3f)

        /** `uint32 2` → 2; 0 means the system's own choice, which is no number. */
        fun parseUint(s: String): Int? = s.trim().removePrefix("uint32").trim().toIntOrNull()?.takeIf { it > 0 }

        /** A `reg query` line `    Name    REG_DWORD    0x7d` → 125. */
        fun regValue(out: String, name: String): Int? = out.lineSequence().map { it.trim() }.firstOrNull { it.startsWith("$name ") || it.startsWith("$name\t") }
            ?.split(Regex("\\s+"))?.lastOrNull()?.let { v -> if (v.startsWith("0x")) v.removePrefix("0x").toIntOrNull(16) else v.toIntOrNull() }
    }
}
