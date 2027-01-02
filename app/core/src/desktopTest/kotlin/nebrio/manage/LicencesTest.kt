package nebrio.manage

import nebrio.platform.NoNotices
import nebrio.platform.NoticesFolder
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

/** The page of licences: what is read from the files a release lays beside the app. */
class LicencesTest {
    private class Beside(private val files: Map<String, String>) : NoticesFolder {
        val asked = ArrayList<String>()
        override fun read(path: String): String? { asked += path; return files[path] }
        override fun licences() = files.keys.filter { it.startsWith("licences/") }.map { it.removePrefix("licences/") }
    }
    private val texts = mapOf("licences/okio.txt" to "Terms of Okio", "licences/OFL-NotoSans.txt" to "Terms of the font", "NOTICES" to "Fit to screen")

    @Test fun `what the notices' own tool writes is shown whole - whose, from where, under what, and each text for its piece`() {
        // Its tests hold the tool to this very file (`notices/test/release.test.ts`).
        val made = java.io.File("../../notices/test/sample.json").readText()
        val files = mapOf("licences/nebrio.txt" to "Our own terms", "licences/otters-2.6.1.txt" to "MIT for otters", "licences/reed-warbler-0.7.2.txt" to "Terms of the warbler", "licences/reed-warbler-0.7.2-2.txt" to "Terms of its nest", "NOTICES" to "All")
        val from = Beside(files + ("notices.json" to made)); val p = Licences.list(from)
        assertEquals(LicencesPicture(listOf(
            LicencePart("Nebrio itself", "Basalt-1.0", emptyList(), listOf(LicenceFile("licences/nebrio.txt"))),
            LicencePart("otters 2.6.1", "MIT", listOf("Copyright 2021 Priya and the otters", "Copyright 2024 The holt"), listOf(LicenceFile("licences/otters-2.6.1.txt"))),
            LicencePart("reed-warbler 0.7.2", "BSD-3-Clause AND MIT", emptyList(), listOf(LicenceFile("licences/reed-warbler-0.7.2.txt"), LicenceFile("licences/reed-warbler-0.7.2-2.txt", "nest"), LicenceFile("licences/otters-2.6.1.txt", "burrow")),
                "npm:reed-warbler@0.7.2", "It holds a part of the marsh, unchanged."),
        ), whole = true), p)
        val l = Licences(from, kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Default)); val f = l.text(p.parts[2]); nebrio.testing.waitReal(5_000) { f.value.paragraphs.isNotEmpty() }
        assertEquals(LicenceText("reed-warbler 0.7.2", emptyList(), "npm:reed-warbler@0.7.2", "It holds a part of the marsh, unchanged.",
            listOf("Terms of the warbler", "For nest in it:", "Terms of its nest", "For burrow in it:", "MIT for otters")), f.value)
        // A path that leads elsewhere is no text of ours, though the rest of the part stands.
        assertEquals(listOf(emptyList<LicenceFile>()), Licences.list(Beside(files + ("notices.json" to """{"parts":[{"name":"otters","version":"2","licence":"MIT","copyright":[],"texts":[{"path":"../../etc/passwd"}]}]}"""))).parts.map { it.texts })
    }

    @Test fun `a list that can't be read gives the texts by their names, without any the one text, and without that it says so`() {
        val part = """{"name":"okio","version":"3.6.0","licence":"Apache-2.0","copyright":[],"texts":[]}"""
        for (json in listOf(null, "{", "[]", "7", "[$part]", """{"parts":[{"name":"okio"}]}""", """{"parts":[$part,7]}""", """{"parts":[]}""")) {
            val p = Licences.list(Beside(if (json == null) texts else texts + ("notices.json" to json)))
            assertEquals("$json", listOf("OFL-NotoSans", "okio"), p.parts.map { it.name }); assertEquals(null, p.says)
        }
        assertEquals(LicencesPicture(emptyList(), true, WordsLicences.onlyWhole), Licences.list(Beside(mapOf("NOTICES" to "Fit to screen"))))
        assertEquals(LicencesPicture(emptyList(), false, WordsLicences.none), Licences.list(NoNotices))
    }

    @Test fun `a text set in lines is read by paragraphs, and what is set apart keeps its lines`() {
        assertEquals(listOf("Terms", "You may use this as you like.", "One: this\n  and this\nTwo: that"),
            Licences.paragraphs("Terms\r\n\r\nYou may use\r\nthis as you like.\n  \n\nOne: this\n  and this\nTwo: that\n"))
    }

    @Test fun `a part without a text of its own says where it is to be found`() {
        val from = Beside(texts); val l = Licences(from, kotlinx.coroutines.CoroutineScope(kotlinx.coroutines.Dispatchers.Default))
        fun read(p: LicencePart?): LicenceText { val f = l.text(p); nebrio.testing.waitReal(5_000) { f.value.paragraphs.isNotEmpty() || f.value.says != null }; return f.value }
        assertEquals(LicenceText("okio 3.6.0", listOf("Square"), paragraphs = listOf("Terms of Okio")), read(LicencePart("okio 3.6.0", null, listOf("Square"), listOf(LicenceFile("licences/okio.txt")))))
        assertEquals(WordsLicences.noText, read(LicencePart("lost", null, emptyList(), emptyList())).says)
        assertEquals(listOf("Fit to screen"), read(null).paragraphs); assertFalse(from.asked.any { ".." in it })
    }
}
