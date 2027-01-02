package atlas

import androidx.compose.foundation.layout.Box
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.sp
import atlas.desktop.DesktopFonts
import atlas.uitest.runSkikoComposeUiTest
import org.jetbrains.skia.Data
import org.jetbrains.skia.Font
import org.jetbrains.skia.FontMgr
import org.jetbrains.skia.Typeface
import kotlin.test.Test
import kotlin.test.assertContentEquals
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The fonts that come with the app: three for words, one for code, each with its licence. */
@OptIn(ExperimentalTestApi::class)
class FontsTest {
    private fun bytes(file: String) = javaClass.getResourceAsStream("/${FontFiles.Folder}$file")!!.use { it.readBytes() }
    private fun face(file: String): Typeface = FontMgr.default.makeFromData(Data.makeFromBytes(bytes(file)))!!
    private fun Typeface.has(cp: Int) = getUTF32Glyph(cp) != 0.toShort()

    @Test fun `every font file has its licence beside it, one that lets it be shipped`() {
        val licences = mapOf("cascadia_mono_regular" to "OFL-CascadiaMono", "cascadia_mono_bold" to "OFL-CascadiaMono", "plus_jakarta_sans" to "OFL-PlusJakartaSans", "atkinson_hyperlegible_next" to "OFL-AtkinsonHyperlegibleNext",
            "noto_sans_regular" to "OFL-NotoSans", "noto_sans_bold" to "OFL-NotoSans")
        assertEquals(FontFiles.all.map { it.removeSuffix(".ttf") }.toSet(), licences.keys)
        for ((_, text) in licences) assertTrue("SIL OPEN FONT LICENSE Version 1.1" in String(bytes("$text.txt")), text)
    }

    @Test fun `a letter a font lacks is Noto's, by the table that the files themselves give`() {
        val noto = listOf("noto_sans_regular.ttf", "noto_sans_bold.ttf").map(::face)
        for ((file, table) in listOf("plus_jakarta_sans.ttf" to Lacking.Jakarta, "atkinson_hyperlegible_next.ttf" to Lacking.Atkinson, "cascadia_mono_regular.ttf" to Lacking.Code, "cascadia_mono_bold.ttf" to Lacking.Code)) {
            val own = face(file)
            val ranges = mutableListOf<Int>()
            for (cp in 0..0x1FFFF) {
                val lacks = noto.all { it.has(cp) } && !own.has(cp) && Character.getType(cp) !in setOf(Character.CONTROL, Character.FORMAT, Character.PRIVATE_USE, Character.SURROGATE, Character.UNASSIGNED).map { it.toInt() }
                if (lacks) { if (ranges.isNotEmpty() && ranges.last() == cp - 1) ranges[ranges.lastIndex] = cp else { ranges += cp; ranges += cp } }
            }
            assertContentEquals(ranges.toIntArray(), table, "$file: put these into Letters.kt: " + ranges.joinToString { "0x%04X".format(it) })
        }
    }

    private val type = AtlasType.of(DesktopFonts, FontChoice.Atkinson)
    private fun notoIn(text: String, t: AtlasType = type) = t.whole(AnnotatedString(text), t.words).spanStyles.filter { it.item.fontFamily == DesktopFonts.noto }.map { text.substring(it.start, it.end) }

    @Test fun `only what is missing changes its font, a letter with its marks as one`() {
        assertEquals(listOf("Лодка"), notoIn("The Лодка at the pier"))
        assertEquals(emptyList(), notoIn("Straße, garçon, øre: 100 €"))
        assertEquals(listOf("e\u0323"), notoIn("he\u0323ron"), "a letter isn't parted from the mark under it")
        assertEquals(emptyList(), notoIn("東京 🚢"), "what Noto hasn't got either is left to the system")
        assertEquals(emptyList(), notoIn("Лодка", AtlasType.of(DesktopFonts, FontChoice.Noto)))
        assertNull(type.lacking(null))
    }

    @Test fun `the sign for a character that isn't seen comes from the font of code, on the line of the words round it`() {
        val words = "heron ⟨U+202E⟩ and ⟨U+E0041⟩, not ⟨this⟩"
        for (choice in FontChoice.entries) {
            val t = AtlasType.of(DesktopFonts, choice)
            val drawn = t.whole(AnnotatedString(words), t.words)
            assertEquals(listOf("❮U+202E❯", "❮U+E0041❯"), drawn.spanStyles.filter { it.item.fontFamily == t.mono }.map { drawn.text.substring(it.start, it.end) }, "$choice")
            assertEquals(words.length, drawn.length, "a letter for a letter: the cursor and the marks stay where they were")
            for (weight in listOf("regular", "bold")) assertTrue(face("cascadia_mono_$weight.ttf").let { it.has('❮'.code) && it.has('❯'.code) })
            runSkikoComposeUiTest(Size(600f, 100f), Density(1f)) {
                setContent { Themed(font = choice) { androidx.compose.foundation.layout.Column { Text("A name ⟨U+202E⟩ here", Modifier.testTag("with")); Text("A name here", Modifier.testTag("without")) } } }
                onNodeWithTag("with").assertTextEquals("A name ⟨U+202E⟩ here")
                val with = onNodeWithTag("with").fetchSemanticsNode().size.height; val without = onNodeWithTag("without").fetchSemanticsNode().size.height
                assertTrue(with - without in 0..1, "$choice: $with beside $without")
            }
        }
    }

    @Test fun `what covers a secret comes from the font of code too, and a line with it is as high as one without`() {
        val words = "deploy --token ⟦hidden⟧ --to ⟦hidden:12⟧, not ⟦this⟧"
        for (choice in FontChoice.entries) {
            val t = AtlasType.of(DesktopFonts, choice)
            val drawn = t.whole(AnnotatedString(words), t.words)
            assertEquals(listOf("❮hidden❯", "❮hidden:12❯"), drawn.spanStyles.filter { it.item.fontFamily == t.mono }.map { drawn.text.substring(it.start, it.end) }, "$choice")
            assertEquals(words.length, drawn.length)
            runSkikoComposeUiTest(Size(600f, 100f), Density(1f)) {
                setContent { Themed(font = choice) { androidx.compose.foundation.layout.Column {
                    Text("run ⟦hidden⟧", Modifier.testTag("with"), style = codeStyle(CodeKind.Command)); Text("run it", Modifier.testTag("without"), style = codeStyle(CodeKind.Command))
                } } }
                onNodeWithTag("with").assertTextEquals("run ⟦hidden⟧")
                assertEquals(onNodeWithTag("without").fetchSemanticsNode().size.height, onNodeWithTag("with").fetchSemanticsNode().size.height, "$choice")
            }
        }
    }

    @Test fun `T-14 the letters are drawn in Noto Sans, in a line and while they are typed`() = runSkikoComposeUiTest(Size(600f, 300f), Density(1f)) {
        val word = "Лодка"
        setContent {
            androidx.compose.foundation.layout.Column {
                Themed(font = FontChoice.Atkinson) { androidx.compose.foundation.layout.Column {
                    Text(word, Modifier.testTag("ours"), style = Atlas.type.body.copy(fontSize = 40.sp, lineHeight = 60.sp))
                    Text(word, Modifier.testTag("noto"), style = Atlas.type.body.copy(fontSize = 40.sp, lineHeight = 60.sp, fontFamily = DesktopFonts.noto))
                    TextInput(word, {}, label = "Name")
                } }
            }
        }
        // The rows that hold ink: the line round them may be a pixel taller where two fonts share it.
        fun drawn(tag: String) = onNodeWithTag(tag).captureToImage().toPixelMap().let { m -> (0 until m.height).map { y -> (0 until m.width).map { x -> m[x, y] } } }.filter { it.toSet().size > 1 }
        assertTrue(drawn("ours").size > 20)
        assertEquals(drawn("noto"), drawn("ours"), "drawn the same as in Noto Sans itself")
        val typed = mutableListOf<TextLayoutResult>()
        onNode(hasSetTextAction()).fetchSemanticsNode().config[SemanticsActions.GetTextLayoutResult].action!!(typed)
        assertTrue(typed.single().layoutInput.text.spanStyles.any { it.item.fontFamily == DesktopFonts.noto })
    }

    /** How far apart two characters of the code font are: the part of their ink that only one of them has. */
    private fun apart(font: Font, a: Char, b: Char): Double {
        fun ink(c: Char): Set<Int> {
            val bmp = org.jetbrains.skia.Bitmap().apply { allocN32Pixels(60, 90); erase(-1) }
            org.jetbrains.skia.Canvas(bmp).drawString("$c", 5f, 65f, font, org.jetbrains.skia.Paint())
            return (0 until 60 * 90).filterTo(HashSet()) { bmp.getColor(it % 60, it / 60) and 0xff < 128 }
        }
        val x = ink(a); val y = ink(b)
        return ((x - y).size + (y - x).size).toDouble() / (x + y).size
    }

    @Test fun `in the font of code no two characters are taken for each other, and every box sign is there, one width all`() {
      for (weight in listOf("regular", "bold")) {
        val code = face("cascadia_mono_$weight.ttf")
        val font = Font(code, 60f)
        for (group in listOf("0Oo", "1lI|", "`'", "5S", "8B", ".,:;", "-_~")) for (i in group.indices) for (j in i + 1 until group.length) {
            val d = apart(font, group[i], group[j])
            assertTrue(d > if (weight == "bold") 0.19 else 0.2, "$weight: ${group[i]} and ${group[j]} share all but $d of their ink")
        }
        val terminal = (0x20..0x7E) + (0x2500..0x259F)
        assertTrue(terminal.all { code.has(it) }, "missing: " + terminal.filterNot { code.has(it) })
        assertEquals(1, terminal.map { font.getWidths(shortArrayOf(code.getUTF32Glyph(it))).single() }.toSet().size)
      }
    }

    @Test fun `each family has its own regular and its own bold`() = runSkikoComposeUiTest(Size(600f, 600f), Density(1f)) {
        setContent {
            Themed { androidx.compose.foundation.layout.Column {
                for ((i, f) in listOf(DesktopFonts.mono, DesktopFonts.jakarta, DesktopFonts.atkinson, DesktopFonts.noto).withIndex()) for (s in listOf(Atlas.type.body, Atlas.type.strong))
                    Box { Text("Harbour 0O1lI", Modifier.testTag("$i ${s.fontWeight?.weight}"), style = s.copy(fontFamily = f)) }
            } }
        }
        val drawn = (0..3).flatMap { listOf("$it 400", "$it 700") }.map { t -> onNodeWithTag(t).captureToImage().let { it.width to it.toPixelMap().buffer.toList() } }
        assertEquals(8, drawn.toSet().size)
    }
}
