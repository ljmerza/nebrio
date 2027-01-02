package atlas

import java.io.File
import kotlin.test.Test
import kotlin.test.assertTrue

/** src/commonMain is common code: no JVM, desktop, Android or Material, and no words for people. */
class CommonCodeTest {
    private val src = File(System.getProperty("atlas.src") ?: "src/commonMain/kotlin")
    private val files = src.walkTopDown().filter { it.extension == "kt" }.toList()

    @Test fun onlyCommonImports() {
        assertTrue(files.isNotEmpty())
        val allowed = listOf("androidx.compose.runtime.", "androidx.compose.ui.", "androidx.compose.foundation.", "androidx.compose.animation.", "kotlin.", "kotlinx.coroutines.")
        val banned = listOf("androidx.compose.ui.awt", "androidx.compose.ui.window", "androidx.compose.ui.text.platform", "androidx.compose.ui.platform.Desktop", "kotlin.jvm", "kotlin.io")
        val bad = mutableListOf<String>()
        for (f in files) for ((i, line) in f.readLines().withIndex()) {
            val l = line.trim()
            if (l.startsWith("import ")) {
                val what = l.removePrefix("import ").trim()
                if (allowed.none { what.startsWith(it) } || banned.any { what.startsWith(it) }) bad += "${f.name}:${i + 1} $what"
            }
            // fully-qualified use without an import
            for (b in listOf("java.", "javax.", "android.", "androidx.compose.material", "org.jetbrains.skia", "java.awt")) {
                if (Regex("(^|[^.\\w])" + Regex.escape(b)).containsMatchIn(l) && !l.startsWith("//") && !l.startsWith("*") && !l.startsWith("/*")) bad += "${f.name}:${i + 1} $l"
            }
        }
        assertTrue(bad.isEmpty(), "not common code:\n" + bad.joinToString("\n"))
    }

    @Test fun noWordsForPeople() {
        val literal = Regex("\"([^\"\\\\]*+(?:\\\\.[^\"\\\\]*+)*+)\"")
        val bad = mutableListOf<String>()
        for (f in files) for ((i, line) in f.readLines().withIndex()) {
            val l = line.trim()
            if (l.startsWith("//") || l.startsWith("*") || l.startsWith("/*")) continue
            if ("error(" in l || "require(" in l || "check(" in l) continue // for developers, not people
            for (m in literal.findAll(l)) {
                val body = m.groupValues[1].replace(Regex("\\$\\{[^}]*}"), "").replace(Regex("\\$\\w+"), "")
                // A font's file name is a name for the platform, not words for people (FontFiles).
                if (Regex("[a-z_]+\\.ttf").matches(body) || body == "atlas/fonts/") continue
                // The app's spiral, as a path to draw.
                if (Regex("M[MLHVCSQTAZa-z0-9 ,.-]+").matches(body) && body.count { it.isDigit() } > body.length / 3) continue
                // How the contract covers a secret: recognised here, never said by the library (Letters).
                if (body.startsWith("⟦hidden(")) continue
                if (body.any { it.isLetter() }) bad += "${f.name}:${i + 1} \"${m.groupValues[1]}\""
            }
        }
        assertTrue(bad.isEmpty(), "words for people in the library:\n" + bad.joinToString("\n"))
    }
}
