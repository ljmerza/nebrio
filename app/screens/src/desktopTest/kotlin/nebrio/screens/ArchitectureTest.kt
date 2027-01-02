package nebrio.screens

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * The five rules of ARCHITECTURE.md, kept by reading the sources. Each rule has a check over the whole tree (it must
 * find nothing) and a check over one made-up file that breaks it (it must find exactly that), so the failure each rule
 * gives is shown once, here and in ARCHITECTURE.md.
 */
class ArchitectureTest {

    /** One source file: its module (core, look, screens, phone, desktop), its path from the module, its text. */
    data class Src(val module: String, val path: String, val text: String) {
        /** The text without comments and string literals: what the code names, not what it says. */
        val code: String by lazy { stripped(text) }
        val imports: List<String> by lazy { Regex("^import ([\\w.]+)", RegexOption.MULTILINE).findAll(text).map { it.groupValues[1] }.toList() }
        val isTest: Boolean get() = path.contains("Test/")
        /** A screen of a piece: home, talk, manage or the shared parts, not a joint of the root package. */
        val isScreen: Boolean get() = module == "screens" && !isTest && Regex("nebrio/screens/(home|talk|manage|parts)/").containsMatchIn(path)
        /** One of the pieces both apps share (`nebrio.screens.apps`): the apps' code, kept in the screens' module. */
        val isShared: Boolean get() = module == "screens" && path.contains("nebrio/screens/apps/")
    }

    // ---- the rules ----

    /** Rule 1. One way down: phone and desktop → screens → look and core. */
    fun oneWayDown(all: List<Src>): List<String> = all.filter { !it.isTest }.flatMap { s ->
        val bad = mutableListOf<String>()
        for (i in s.imports) {
            when (s.module) {
                "core" -> if (i.startsWith("androidx.compose.ui") || i.startsWith("androidx.compose.foundation") || i.startsWith("atlas.") || i.startsWith("nebrio.screens"))
                    bad += "${s.path}: core draws nothing, but imports $i"
                "look" -> if (i.startsWith("nebrio.")) bad += "${s.path}: look knows nothing of sessions, servers or agents, but imports $i"
                "screens" -> if (i.startsWith("nebrio.phone") || i.startsWith("nebrio.desktop")) bad += "${s.path}: screens import an app: $i"
            }
            if (s.module in setOf("core", "look", "screens") && (i.startsWith("android.") || i.startsWith("java.awt") || i.startsWith("javax.swing")))
                bad += "${s.path}: ${s.module} names a system ($i)"
        }
        if (s.module == "look" && Regex("\\b(ServerKey|SessionId|AgentKind|Session|Server)\\b").containsMatchIn(s.code.lines().filter { it.startsWith("fun ") || it.contains(" fun ") }.joinToString("\n")))
            bad += "${s.path}: a look piece takes a session, server or agent"
        bad
    }

    /** Rule 2. The apps have no screens: their composables draw only what the system draws, each listed with its reason. */
    fun appsHaveNoScreens(all: List<Src>, systemDrawn: Map<String, String>): List<String> = all.filter { it.module in setOf("phone", "desktop") && !it.isTest }.flatMap { s ->
        Regex("@Composable\\s+(?:(?:private|internal|public)\\s+)?fun\\s+(?:[\\w.<>]+\\.)?(\\w+)").findAll(s.code).map { it.groupValues[1] }
            .filter { it !in systemDrawn }.map { "${s.path}: $it is a composable of the app that is not in the list of system-drawn things" }.toList()
    }

    /**
     * Rule 2, the rest: the apps draw only what the system draws, and decide and word nothing. An app reaches the screens
     * through the joints alone (`WholeApp`, `Surroundings`, `Room`, `ScreensTheme`, `Drops`, `TermSight`, `PageEnd`) and the pieces both apps share
     * (`nebrio.screens.apps`), never a screen of a piece; and the look only for what a platform supplies (fonts, motion,
     * haptics, Back, pointing, colours for what the system draws).
     */
    fun appsReachTheJointsOnly(all: List<Src>): List<String> = all.filter { it.module in setOf("phone", "desktop") && !it.isTest }.flatMap { s ->
        s.imports.mapNotNull { i ->
            when {
                i.startsWith("nebrio.screens.") && !(i.startsWith("nebrio.screens.apps.") || i in joints) -> "${s.path}: the app reaches a screen ($i); it reaches the screens through their joints"
                i.startsWith("atlas.") && !(i.startsWith("atlas.desktop.") || i.removePrefix("atlas.") in lookForPlatforms) -> "${s.path}: the app draws with a piece of the look ($i); it draws only what the system draws"
                else -> null
            }
        }
    }

    /**
     * Rule 2, words: an app words nothing itself and keeps no file of words; nowhere does
     * an app hand a written word to what a person reads (a note, a notification, a menu, a dialog, what is heard).
     */
    fun appsWordNothing(all: List<Src>): List<String> {
        // The pieces both apps share are the apps' code too: they word nothing either.
        return all.filter { (it.module in setOf("phone", "desktop") || it.isShared) && !it.isTest }.flatMap { s ->
            val bad = mutableListOf<String>()
            if (Regex("(^|/)\\w*Words\\w*\\.kt$").containsMatchIn(s.path)) bad += "${s.path}: the app keeps a words file; its words are the core's"
            for (m in Regex("\\b(say|post|setContentTitle|setContentText|setTicker|contentDescription\\s*=|MenuItem|CheckboxMenuItem|Item|Menu|NotificationChannel|println|FileDialog\\([^,]*,|setTitle|Toast\\.makeText\\([^,]*,)\\s*\\(?\\s*\"([^\"]*)\"").findAll(s.text.lines().filterNot { it.trimStart().startsWith("//") || it.trimStart().startsWith("*") }.joinToString("\n"))) {
                if (Regex("[A-Z][a-z]+|[a-z]{2,} [a-z]{2,}").containsMatchIn(m.groupValues[2].replace(Regex("\\$\\{[^}]*}|\\$\\w+"), "")))
                    bad += "${s.path}: writes its own words \"${m.groupValues[2]}\"; the app's words are the core's"
            }
            bad
        }
    }

    /**
     * Rule 1 for the pieces both apps share (`nebrio.screens.apps`: the terminal's cells, keys and colours, the apps' own
     * small files, files handed on): they draw nothing and name no system (rule 1 already keeps screens off Android, AWT
     * and Swing), and only the apps use them; no screen does.
     */
    fun sharedByTheAppsOnly(all: List<Src>): List<String> = all.filter { it.module == "screens" && !it.isTest }.flatMap { s ->
        val bad = mutableListOf<String>()
        val shared = s.isShared
        if (shared && Regex("@Composable").containsMatchIn(s.code)) bad += "${s.path}: the apps' shared pieces draw nothing; a drawing is a screen's or the system's"
        // The terminal is written once and drawn by each system: what is looked at in it goes from the screens to the drawing through these two joints.
        if (!shared && s.path.substringAfterLast("nebrio/screens/") !in setOf("TermSight.kt", "Terminals.kt") && s.imports.any { it.startsWith("nebrio.screens.apps.") }) bad += "${s.path}: a screen uses what only the apps share (${s.imports.first { it.startsWith("nebrio.screens.apps.") }})"
        bad
    }

    /** Rule 3. A piece is made once: no composable twice, nothing of the look's made again in screens. */
    fun madeOnce(all: List<Src>): List<String> {
        val bad = mutableListOf<String>()
        val defs = all.filter { !it.isTest && it.module in setOf("look", "screens") }.flatMap { s ->
            Regex("@Composable\\s+(?:@\\w+(?:\\([^)]*\\))?\\s+)*(?:(public|internal|private)\\s+)?fun\\s+(?:[\\w.<>]+\\.)?(\\w+)\\(").findAll(s.code)
                .filter { it.groupValues[1] != "private" }.map { Triple(it.groupValues[2], s.module, s.path) }.toList()
        }
        // The joints in the root package share their piece's name on purpose (`SessionPane(app, …)`).
        val pieces = defs.filter { !(it.second == "screens" && Regex("nebrio/screens/[A-Z]\\w+\\.kt$").containsMatchIn(it.third)) }
        for ((name, ds) in pieces.groupBy { it.first }) {
            val files = ds.map { it.third }.distinct()
            if (files.size > 1) bad += "$name is made in ${files.joinToString(" and ")}"
        }
        return bad
    }

    /**
     * Rule 3, for words: every word a person reads is the core's. No string the screens write holds words (a capitalised
     * word, or two words with a space between). Test tags ("card-allow-why"), keys and `${…}` joins are not words. A
     * `@Suppress` name is the compiler's, not a word.
     */
    fun noWordsOfTheirOwn(all: List<Src>): List<String> = all.filter { it.module == "screens" && !it.isTest && !it.isShared }.flatMap { s ->
        val bad = mutableListOf<String>()
        if (Regex("(^|/)Words\\.kt$").containsMatchIn(s.path)) bad += "${s.path}: the screens keep a words file; their words are the core's"
        for (l in literals(s.text.replace(Regex("@Suppress\\([^)]*\\)"), ""))) {
            val bare = l.replace(Regex("\\$\\{[^}]*}|\\$\\w+"), "")
            if (Regex("[A-Z][a-z]+|[a-z]{2,} [a-z]{2,}").containsMatchIn(bare)) bad += "${s.path}: writes its own words \"$l\""
        }
        bad
    }

    /**
     * Rule 3, for code: the monospace font is for code alone, and code is drawn by one piece, `atlas.Code`,
     * which says what kind of code it is. A screen never names a mono style itself.
     */
    fun monoOnlyForCode(all: List<Src>): List<String> = all.filter { it.module == "screens" && !it.isTest }.flatMap { s ->
        Regex("\\b(?:t|type)\\.(code|codeInput|codeStrong)\\b").findAll(s.code)
            .map { "${s.path}: draws in mono by itself (${it.value}); code is atlas.Code, with its kind" }.toList()
    }

    /** Rule 4. Screens decide nothing: a screen takes a picture and functions, never the App. */
    fun picturesOf(all: List<Src>): List<String> = all.filter { it.isScreen }.flatMap { s ->
        val bad = mutableListOf<String>()
        if (s.imports.any { it.startsWith("nebrio.app.") }) bad += "${s.path}: a screen takes the App"
        if (Regex(":\\s*App\\b").containsMatchIn(s.code)) bad += "${s.path}: a screen takes the App"
        if (Regex("\\bapp\\.(home|talk|manage|connections|platform)\\b").containsMatchIn(s.code)) bad += "${s.path}: a screen reaches into the App"
        bad
    }

    /**
     * Rule 5, targets: how large a press must be is the look's to answer (`Atlas.target`: a finger's or a pointer's). A
     * screen naming one of them itself keeps a finger's height under a pointer, and stands apart from its neighbours.
     */
    fun targetsAreTheLooks(all: List<Src>): List<String> = all.filter { it.module == "screens" && !it.isTest }.flatMap { s ->
        Regex("\\bMetrics\\.(target|smallTarget|pointerTarget)\\b").findAll(s.code)
            .map { "${s.path}: names a target itself (${it.value}); Atlas.target answers for a finger and a pointer" }.toList()
    }

    /** Rule 5. Device differences are asked of one place (Room, Pointing): no screen asks whether it is a desktop or a phone. */
    fun oneAskOfTheDevice(all: List<Src>): List<String> = all.filter { it.isScreen || (it.module == "look" && !it.isTest && it.path.contains("commonMain")) }.flatMap { s ->
        Regex("\\b(desktop|isDesktop|isPhone|isAndroid|platform\\.device|Platform\\.)\\b").findAll(s.code)
            .map { "${s.path}: asks the device (${it.value}) instead of Room or Pointing" }.toList()
    }

    // ---- over the whole tree ----

    @Test fun `the tree keeps every rule`() {
        val all = tree()
        assertTrue(all.count { it.module == "screens" } > 30 && all.count { it.module == "look" } > 10 && all.count { it.module == "core" } > 30, "the tree was read")
        val found = oneWayDown(all) + appsHaveNoScreens(all, systemDrawn) + appsReachTheJointsOnly(all) + appsWordNothing(all) + sharedByTheAppsOnly(all) +
            madeOnce(all) + noWordsOfTheirOwn(all) + monoOnlyForCode(all) + picturesOf(all) + oneAskOfTheDevice(all) + targetsAreTheLooks(all)
        assertEquals(emptyList(), found)
        assertTrue(all.count { it.module == "desktop" } > 10 && all.count { it.module == "phone" } > 10, "the apps were read too")
    }

    @Test fun `rule 2 fails when an app reaches a screen, draws with the look's pieces or words anything itself`() {
        val app = Src("phone", "src/main/kotlin/nebrio/phone/Bad.kt",
            "package nebrio.phone\nimport nebrio.screens.talk.SessionPane\nimport nebrio.screens.WholeApp\nimport nebrio.screens.apps.Vt\nimport atlas.Button\nimport atlas.AtlasFonts\n" +
                "fun f() { app.home.notes.say(\"Pair again in a moment\"); notes.say(WordsCommon.diskFull); println(\"debug-only\") }\n")
        assertEquals(listOf(
            "src/main/kotlin/nebrio/phone/Bad.kt: the app reaches a screen (nebrio.screens.talk.SessionPane); it reaches the screens through their joints",
            "src/main/kotlin/nebrio/phone/Bad.kt: the app draws with a piece of the look (atlas.Button); it draws only what the system draws",
        ), appsReachTheJointsOnly(listOf(app)))
        assertEquals(listOf("src/main/kotlin/nebrio/phone/Bad.kt: writes its own words \"Pair again in a moment\"; the app's words are the core's"), appsWordNothing(listOf(app)))
        val words = Src("desktop", "src/main/kotlin/nebrio/desktop/DesktopWords.kt", "object DesktopWords {\n    const val a = \"Choose files\"\n}\n")
        assertEquals(listOf("src/main/kotlin/nebrio/desktop/DesktopWords.kt: the app keeps a words file; its words are the core's"), appsWordNothing(listOf(words)))
    }

    @Test fun `rule 1 fails when the apps' shared pieces draw, or a screen uses them`() {
        val found = sharedByTheAppsOnly(listOf(
            Src("screens", "src/commonMain/kotlin/nebrio/screens/apps/Bad.kt", "package nebrio.screens.apps\n@Composable\nfun Cells() {}\n"),
            Src("screens", "src/commonMain/kotlin/nebrio/screens/talk/Bad.kt", "package nebrio.screens.talk\nimport nebrio.screens.apps.Vt\n"),
        ))
        assertEquals(listOf(
            "src/commonMain/kotlin/nebrio/screens/apps/Bad.kt: the apps' shared pieces draw nothing; a drawing is a screen's or the system's",
            "src/commonMain/kotlin/nebrio/screens/talk/Bad.kt: a screen uses what only the apps share (nebrio.screens.apps.Vt)",
        ), found)
    }

    // ---- each rule's failure, shown once ----

    @Test fun `rule 1 fails when core draws, look knows a session, or anything names a system`() {
        val found = oneWayDown(listOf(
            Src("core", "src/commonMain/kotlin/nebrio/talk/Bad.kt", "package nebrio.talk\nimport androidx.compose.foundation.layout.Box\n"),
            Src("look", "src/commonMain/kotlin/atlas/Bad.kt", "package atlas\nimport nebrio.model.common.SessionId\n"),
            Src("screens", "src/commonMain/kotlin/nebrio/screens/home/Bad.kt", "package nebrio.screens.home\nimport java.awt.Toolkit\n"),
        ))
        assertEquals(listOf(
            "src/commonMain/kotlin/nebrio/talk/Bad.kt: core draws nothing, but imports androidx.compose.foundation.layout.Box",
            "src/commonMain/kotlin/atlas/Bad.kt: look knows nothing of sessions, servers or agents, but imports nebrio.model.common.SessionId",
            "src/commonMain/kotlin/nebrio/screens/home/Bad.kt: screens names a system (java.awt.Toolkit)",
        ), found)
    }

    @Test fun `rule 2 fails when an app draws a screen of its own`() {
        val found = appsHaveNoScreens(listOf(Src("desktop", "src/main/kotlin/nebrio/desktop/Main.kt",
            "package nebrio.desktop\n@Composable\nfun SettingsWindow() {}\n@Composable\nfun CameraView() {}\n")), mapOf("CameraView" to "the system's camera"))
        assertEquals(listOf("src/main/kotlin/nebrio/desktop/Main.kt: SettingsWindow is a composable of the app that is not in the list of system-drawn things"), found)
    }

    @Test fun `rule 3 fails when a piece is made twice`() {
        val found = madeOnce(listOf(
            Src("look", "src/commonMain/kotlin/atlas/Lines.kt", "@Composable\nfun ChangedLines(lines: List<DiffRow>) {}\n"),
            Src("screens", "src/commonMain/kotlin/nebrio/screens/talk/Pieces.kt", "@Composable\nfun ChangedLines(lines: List<DiffLine>) {}\n"),
            Src("screens", "src/commonMain/kotlin/nebrio/screens/SessionPane.kt", "@Composable\nfun SessionPane(app: App) {}\n"),
            Src("screens", "src/commonMain/kotlin/nebrio/screens/talk/SessionPane.kt", "@Composable\nfun SessionPane(p: SessionPicture) {}\n"),
        ))
        assertEquals(listOf(
            "ChangedLines is made in src/commonMain/kotlin/atlas/Lines.kt and src/commonMain/kotlin/nebrio/screens/talk/Pieces.kt",
        ), found)
    }

    @Test fun `rule 3 fails when the screens write words of their own`() {
        val found = noWordsOfTheirOwn(listOf(
            Src("screens", "src/commonMain/kotlin/nebrio/screens/parts/Words.kt", "object W {\n    const val cancel = \"Cancel\"\n}\n"),
            Src("screens", "src/commonMain/kotlin/nebrio/screens/talk/Bad.kt",
                "// \"Words in a comment\" are fine\n@Suppress(\"RedundantSuspendModifier\")\nval t = Modifier.testTag(\"card-allow-why\")\nval j = \"\${a} · \${b}\"\nval w = \"try again\"\n"),
        ))
        assertEquals(listOf(
            "src/commonMain/kotlin/nebrio/screens/parts/Words.kt: the screens keep a words file; their words are the core's",
            "src/commonMain/kotlin/nebrio/screens/parts/Words.kt: writes its own words \"Cancel\"",
            "src/commonMain/kotlin/nebrio/screens/talk/Bad.kt: writes its own words \"try again\"",
        ), found)
    }

    @Test fun `rule 3 fails when a screen draws in mono by itself`() {
        val found = monoOnlyForCode(listOf(Src("screens", "src/commonMain/kotlin/nebrio/screens/home/Bad.kt",
            "package nebrio.screens.home\nfun f() { Text(card.project, style = t.code) }\n// t.code in a comment is fine\nfun g() { atlas.Code(path, CodeKind.Path) }\n")))
        assertEquals(listOf("src/commonMain/kotlin/nebrio/screens/home/Bad.kt: draws in mono by itself (t.code); code is atlas.Code, with its kind"), found)
    }

    @Test fun `rule 4 fails when a screen takes the App`() {
        val found = picturesOf(listOf(Src("screens", "src/commonMain/kotlin/nebrio/screens/manage/Bad.kt",
            "package nebrio.screens.manage\nimport nebrio.app.App\n@Composable\nfun Bad(app: App) { app.manage.usage() }\n")))
        assertEquals(listOf(
            "src/commonMain/kotlin/nebrio/screens/manage/Bad.kt: a screen takes the App",
            "src/commonMain/kotlin/nebrio/screens/manage/Bad.kt: a screen takes the App",
            "src/commonMain/kotlin/nebrio/screens/manage/Bad.kt: a screen reaches into the App",
        ), found)
    }

    @Test fun `rule 5 fails when a screen asks whether it is a desktop`() {
        val found = oneAskOfTheDevice(listOf(Src("screens", "src/commonMain/kotlin/nebrio/screens/home/Bad.kt",
            "package nebrio.screens.home\n// a desktop is fine in a comment\nfun f(desktop: Boolean) = if (desktop) 1 else 2\n")))
        assertEquals(listOf(
            "src/commonMain/kotlin/nebrio/screens/home/Bad.kt: asks the device (desktop) instead of Room or Pointing",
            "src/commonMain/kotlin/nebrio/screens/home/Bad.kt: asks the device (desktop) instead of Room or Pointing",
        ), found)
    }

    @Test fun `rule 5 fails when a screen names a finger's target itself`() {
        val found = targetsAreTheLooks(listOf(Src("screens", "src/commonMain/kotlin/nebrio/screens/talk/Bad.kt",
            "package nebrio.screens.talk\nval a = Modifier.heightIn(min = Metrics.target)\nval b = Modifier.heightIn(min = Atlas.target)\n")))
        assertEquals(listOf("src/commonMain/kotlin/nebrio/screens/talk/Bad.kt: names a target itself (Metrics.target); Atlas.target answers for a finger and a pointer"), found)
    }

    @Test fun `a screen is drawn in a test from its picture alone`() {
        // Rule 4's other half: no App, no core, three lines. The joined tests draw each piece this way
        // (home: HomeScreen(HomeIn(HomePictures(flow)), where); talk: SessionPane(picture, object : SessionDoes {}, where);
        // manage: SettingsPage(picture, object : SettingsDoes {}, ManageNav, facts, where)). Here: that each takes no App.
        val screens = tree().filter { it.isScreen }
        val entry = Regex("@Composable\\s+fun\\s+(HomeScreen|SessionPane|SettingsPage|FolderPage|AgentsPage|WelcomeScreen)\\(([^)]*)\\)").findAll(screens.joinToString("\n") { it.code })
            .map { it.groupValues[1] to it.groupValues[2] }.toList()
        assertTrue(entry.isNotEmpty())
        for ((name, params) in entry) assertTrue("App" !in Regex("\\b\\w+\\b").findAll(params).map { it.value }.toList(), "$name takes the App: $params")
    }

    companion object {
        /** The composables an app may hold: each is drawn by the system, with why. None yet: Surroundings hands them in. */
        val systemDrawn: Map<String, String> = mapOf(
            "CameraPreview" to "the camera's picture is the system's (Surroundings.camera)",
            "WebPage" to "a server's page is the system's web view (Surroundings.page)",
            "TerminalSurface" to "a terminal's cells are drawn by the system's terminal (Surroundings.terminal)",
        )

        /** What an app may take of the screens: the joints. */
        val joints = setOf("nebrio.screens.WholeApp", "nebrio.screens.Surroundings", "nebrio.screens.Room", "nebrio.screens.parts.ScreensTheme", "nebrio.screens.Drops", "nebrio.screens.TermSight", "nebrio.screens.PageEnd")

        /** What an app may take of the look: what a platform supplies to it, and the colours of what the system draws. */
        val lookForPlatforms = setOf("Atlas", "AtlasFonts", "FontFiles", "FontFace", "AtlasPlatform", "MotionPolicy", "Haptics", "HapticKind",
            "BackDispatcher", "Pointing", "Palette", "AtlasColors")

        fun tree(): List<Src> {
            val root = generateSequence(File("").absoluteFile) { it.parentFile }.first { File(it, "settings.gradle.kts").exists() }
            return listOf("core", "look", "screens", "phone", "desktop").flatMap { m ->
                val dir = File(root, m)
                if (!dir.exists()) emptyList()
                else dir.walkTopDown().onEnter { it.name != "build" }.filter { it.isFile && it.extension == "kt" }
                    .map { Src(m, it.relativeTo(dir).path, it.readText()) }.toList()
            }
        }

        /** The insides of the string literals, comments left out. */
        fun literals(t: String): List<String> {
            val out = mutableListOf<String>()
            var i = 0
            while (i < t.length) {
                when {
                    t.startsWith("//", i) -> { while (i < t.length && t[i] != '\n') i++ }
                    t.startsWith("/*", i) -> { val e = t.indexOf("*/", i + 2); i = if (e < 0) t.length else e + 2 }
                    t.startsWith("\"\"\"", i) -> { val e = t.indexOf("\"\"\"", i + 3); val end = if (e < 0) t.length else e; out += t.substring(i + 3, end); i = if (e < 0) t.length else e + 3 }
                    t[i] == '"' -> { var j = i + 1; while (j < t.length && t[j] != '"' && t[j] != '\n') { if (t[j] == '\\') j++; j++ }; out += t.substring(i + 1, minOf(j, t.length)); i = j + 1 }
                    else -> i++
                }
            }
            return out
        }

        /** Drops comments and the insides of string literals. */
        fun stripped(t: String): String {
            val out = StringBuilder()
            var i = 0
            while (i < t.length) {
                when {
                    t.startsWith("//", i) -> { while (i < t.length && t[i] != '\n') i++ }
                    t.startsWith("/*", i) -> { val e = t.indexOf("*/", i + 2); i = if (e < 0) t.length else e + 2 }
                    t.startsWith("\"\"\"", i) -> { val e = t.indexOf("\"\"\"", i + 3); out.append("\"\""); i = if (e < 0) t.length else e + 3 }
                    t[i] == '"' -> { i++; while (i < t.length && t[i] != '"' && t[i] != '\n') { if (t[i] == '\\') i++; i++ }; i++; out.append("\"\"") }
                    else -> { out.append(t[i]); i++ }
                }
            }
            return out.toString()
        }
    }
}
