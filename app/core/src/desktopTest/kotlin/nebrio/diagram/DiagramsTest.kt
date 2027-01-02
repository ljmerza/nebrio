package nebrio.diagram

import nebrio.model.common.ShortText
import nebrio.talk.Block
import nebrio.talk.Md
import nebrio.testing.DiagramSamples
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.math.ceil

/** Diagrams read and laid out by the core (DESIGN §10.28). Words are measured by a rule here: 6.2 to a letter, 17 to a line. */
class DiagramsTest {
    private fun size(w: DiagramWords): Extent { var wide = 0f; var lines = 0
        for (l in w.text.split('\n')) { var at = 0f; lines++; for (word in l.split(' ')) { val n = word.length * 6.2f; if (at > 0 && at + 6.2f + n > w.most) { lines++; at = n } else at += (if (at > 0) 6.2f else 0f) + n; wide = maxOf(wide, at) } }
        return Extent(ceil(wide), lines * 17f) }
    private val still = { Watch({ 0 }) }
    private fun read(s: String, w: Watch = still()) = Diagrams.read(s, w)
    private fun draw(s: String, w: Watch = still()): Drawing? = read(s, w)?.let { d -> d.draw(d.words.associateWith(::size), w) }
    private fun Drawing.words() = figures.filterIsInstance<Figure.Written>()
    private fun Drawing.at(text: String) = words().first { it.words.text == text }
    private fun Drawing.says(text: String) = words().any { text in it.words.text }

    private class Rect(val l: Float, val t: Float, val r: Float, val b: Float, val name: String) { fun meets(o: Rect) = l < o.r - 1 && o.l < r - 1 && t < o.b - 1 && o.t < b - 1 }
    private fun rect(w: Figure.Written) = size(w.words).let { Rect(w.x, w.y, w.x + it.width, w.y + it.height, w.words.text) }
    private fun problems(name: String, d: Drawing): List<String> { val all = d.words().map(::rect); val bad = ArrayList<String>()
        for (i in all.indices) { val a = all[i]; if (a.l < 0 || a.t < 0 || a.r > d.width || a.b > d.height) bad += "$name: '${a.name}' is outside"
            for (j in 0 until i) if (a.meets(all[j])) bad += "$name: '${a.name}' lies on '${all[j].name}'" }
        return bad }

    @Test fun `one of each kind is drawn, no words on others and none outside`() {
        val bad = DiagramSamples.each.flatMap { (name, s) -> val d = draw(s); if (d == null) listOf("$name isn't drawn") else problems(name, d) }
        assertEquals(emptyList<String>(), bad)
    }

    @Test fun `a diagram of 200 boxes is drawn, with nothing on anything else`() {
        val d = draw(DiagramSamples.large)!!
        assertEquals(emptyList<String>(), problems("large", d))
        assertEquals(200, d.words().count { it.words.text.startsWith("Step ") })
    }

    @Test fun `the way it is asked for is the way it goes`() {
        for ((way, first) in mapOf("TD" to 0, "BT" to 1, "LR" to 2, "RL" to 3)) { val d = draw("graph $way\nA[one] --> B[two]")!!; val a = d.at("one"); val b = d.at("two")
            assertTrue(way, when (first) { 0 -> a.y < b.y; 1 -> a.y > b.y; 2 -> a.x < b.x; else -> a.x > b.x }) }
    }

    @Test fun `a frame stands round what is in it and nothing else`() {
        val d = draw(DiagramSamples.frames)!!
        val frames = d.figures.filterIsInstance<Figure.Outline>().filter { it.fill == Ink.Part && it.steps.size == 5 }.map { o -> val p = o.steps.filter { it !is Step.Close }.map { if (it is Step.To) it.x to it.y else (it as Step.Line).x to it.y }
            Rect(p.minOf { it.first }, p.minOf { it.second }, p.maxOf { it.first }, p.maxOf { it.second }, "") }
        assertEquals(3, frames.size)
        fun holding(title: String): Rect { val t = rect(d.at(title)); return frames.filter { it.l <= t.l && it.r >= t.r && it.t <= t.t && it.b >= t.b }.minBy { (it.r - it.l) * (it.b - it.t) } }
        fun inside(f: Rect, text: String) = rect(d.at(text)).let { it.l >= f.l && it.r <= f.r && it.t >= f.t && it.b <= f.b }
        val phone = holding("The phone"); val house = holding("At home"); val agents = holding("Agents")
        for (t in listOf("Chat page", "Copy on the phone")) { assertTrue(t, inside(phone, t)); assertFalse(t, inside(house, t)) }
        for (t in listOf("Way in", "Live line", "Project files", "Claude Code", "Codex", "Agents")) { assertTrue(t, inside(house, t)); assertFalse(t, inside(phone, t)) }
        for (t in listOf("Claude Code", "Codex")) assertTrue(t, inside(agents, t))
        assertFalse(inside(agents, "Live line"))
    }

    @Test fun `the words of a line from a frame stand outside it, wherever the line goes`() {
        for (s in listOf("graph TD\nr[rest]\nsubgraph w [Work]\na[one] --> b[two] --> c[three]\nend\nr -->|begins| w\nw -->|is done| r", "graph LR\nsubgraph w [Work]\na[one]\nb[two] --> c[three]\nend\nw -->|is done| r[rest]\nr -->|begins| b",
            "graph TD\nsubgraph v [Before]\nx[four] --> y[five]\nend\nsubgraph w [Work]\na[one] --> b[two]\nend\nv -->|is done| w\nw -->|begins| v")) {
            val d = draw(s)!!; val words = listOf("is done", "begins").map { rect(d.at(it)) }
            val f = d.figures.filterIsInstance<Figure.Outline>().filter { it.fill == Ink.Part }.map { o -> val p = o.steps.filter { it !is Step.Close }.map { if (it is Step.To) it.x to it.y else (it as Step.Line).x to it.y }
                Rect(p.minOf { it.first }, p.minOf { it.second }, p.maxOf { it.first }, p.maxOf { it.second }, "") }
            assertTrue(f.isNotEmpty())
            // Words of a line between a frame and what is in another stand in neither, unless the line leads into it.
            for (w in words.filter { it.name == "is done" || "begins| b" !in s }) for (one in f) assertFalse("$s: ${w.name}", w.meets(one))
        }
    }

    @Test fun `a frame no line leads into goes its own way`() {
        val d = draw("graph TD\nsubgraph s [Side by side]\ndirection LR\na[one] --> b[two]\nend\nc[three] --> s")!!
        assertTrue(d.at("one").x + 10 < d.at("two").x); assertEquals(d.at("one").y, d.at("two").y, 1f); assertTrue(d.at("three").y < d.at("one").y)
    }

    @Test fun `TS-125 a source that would run, load or open something is letters or nothing`() {
        for ((name, s) in DiagramSamples.tricks) { val d = draw(s); assertNotNull(name, d); assertFalse(name, d!!.says("https://tide.example/\"") || d.says("shout")) }
        assertTrue(draw(DiagramSamples.tricks.getValue("a script in a label"))!!.says("<script>fetch('https://tide.example/x')</script>"))
        assertTrue(draw(DiagramSamples.tricks.getValue("a picture by address"))!!.says("<img src="))
        val plain = draw("flowchart TD\n A --> B")!!.figures
        for (n in listOf("a loosened setting", "a loosened setting before it")) assertEquals(n, plain, draw(DiagramSamples.tricks.getValue(n))!!.figures)
        assertNull("10 MB", read("flowchart TD\n" + "A-->B\n".repeat(1_700_000)))
    }

    @Test fun `TS-125 nothing that reads or lays out a diagram knows a network, a file, a program or another app`() {
        val sources = File("src/commonMain/kotlin/nebrio/diagram").listFiles()!!.filter { it.extension == "kt" }
        assertTrue(sources.size > 10)
        val may = listOf("kotlin.math.", "nebrio.talk.Visible", "nebrio.model.asks.Ask", "nebrio.model.common.ShortText")
        for (f in sources) { val t = f.readText()
            for (i in Regex("^import (.+)$", RegexOption.MULTILINE).findAll(t)) assertTrue("${f.name}: ${i.value}", may.any { i.groupValues[1].startsWith(it) })
            for (w in listOf("java.net", "java.io", "okhttp", "Runtime.", "ProcessBuilder", "Class.forName", "openWeb", "javax")) assertFalse("${f.name}: $w", w in t) }
    }

    @Test fun `a letter given by its number that hides or turns the line round is shown by its number (VS-2)`() {
        val d = draw("flowchart TD\nA[\"pay #8238;txt.exe\"] --> B[\"#quot;so#quot; #35;1 &lt;b&gt;\"]")!!
        assertTrue(d.says("pay ⟨U+202E⟩txt.exe")); assertTrue(d.says("\"so\" #1 <b>"))
    }

    @Test fun `past 20,000 characters it is text`() {
        val room = DiagramBounds.CHARACTERS - "flowchart TD\nA --> B\n%%".length
        assertNotNull(read("flowchart TD\nA --> B\n%%" + "x".repeat(room))); assertNull(read("flowchart TD\nA --> B\n%%" + "x".repeat(room + 1)))
    }

    @Test fun `at two seconds it is given up, wherever it is by then, and so it is when nobody waits for it`() {
        // The clock is asked every 64 steps: each asking moves it here, so the end comes at a different place each time.
        for (asked in listOf(1, 2, 5, 20, 80)) { var n = 0L; val by = DiagramBounds.DRAWING / asked + 1
            assertNull("$asked", draw(DiagramSamples.large, Watch({ by * n++ }))) }
        assertNotNull(draw(DiagramSamples.flow, Watch({ 0 })))
        var there = true; val w = Watch({ 0 }, { there }); val d = read(DiagramSamples.large, w)!!; there = false
        assertNull(d.draw(d.words.associateWith(::size), w))
    }

    @Test fun `few letters that make very many lines are given up before they fill the memory`() {
        val many = (1..1500).joinToString("&") { "a$it" }
        assertNull(draw("graph TD\n$many --> $many"))
        assertNull(draw("graph TD\n" + (1..400).joinToString("\n") { "subgraph s$it" } + "\nx\n" + "end\n".repeat(400)))
    }

    @Test fun `what isn't understood in any line is text, and so is a kind the app doesn't draw`() {
        for (s in listOf("", "   ", "hello", "flowchart TD\nA -> B", "flowchart TD\nA[open --> B", "flowchart TD\nsubgraph x\nA", "flowchart TD\nend", "sequenceDiagram\nA->>B: hi\nend", "sequenceDiagram\nalt x\nA->>B: hi",
            "sequenceDiagram\nsomething else", "classDiagram\nclass A {\n+int x", "stateDiagram-v2\nstate A {\nB --> C", "erDiagram\nA ||--?{ B : x", "gantt\ndateFormat YYYY-MM-DD\nTask : 2026-02-31, 3d", "gantt\nTask : after nobody, 3d",
            "pie\n\"a\" : -3", "pie\n\"a\" : x", "xychart-beta\nbar [1, two]", "quadrantChart\nA: [2, 3]", "journey\nTask: 9: Me", "gitGraph\ncheckout nowhere", "mindmap",
            "sankey-beta\nA,B,3", "C4Context\nPerson(a, \"b\")", "block-beta\na b", "requirementDiagram\nrequirement a {\n}", "packet-beta\n0-15: \"a\"", "kanban\nTodo", "architecture-beta\nservice a(cloud)[A]"))
            assertNull(s, draw(s))
    }

    @Test fun `no beginning of a source, and none with a line gone, does anything but be drawn or be text`() {
        for ((name, s) in DiagramSamples.each + DiagramSamples.tricks) {
            for (n in 0..s.length) try { draw(s.take(n)) } catch (e: Throwable) { throw AssertionError("$name, the first $n: …${s.take(n).takeLast(40)}", e) }
            val lines = s.lines()
            for (i in lines.indices) for (t in listOf(lines.filterIndexed { k, _ -> k != i }, lines.take(i) + lines[i] + lines.drop(i))) try { draw(t.joinToString("\n")) } catch (e: Throwable) { throw AssertionError("$name, line $i", e) }
        }
    }

    @Test fun `the many ways a line is written`() {
        val d = draw("flowchart LR\nA --- B\nB---|x|C\nC-->D\nD<-->E\nE--oF\nF--xG\nG==>H\nH-. y .->I\nI-.->J\nJ ---->K\nK-- z ---L\nL e1@--> M\nM@{ shape: diam, label: \"Really\" }\nA:::late --> N; N --> O\nlink --> A")!!
        for (t in listOf("x", "y", "z", "Really", "A", "O", "link")) assertTrue(t, d.words().any { it.words.text == t })
        assertFalse(d.says("late")); assertFalse(d.says("e1"))
        // The longer line leaves more room.
        assertTrue(d.at("K").x - d.at("J").x > 1.5f * (d.at("J").x - d.at("I").x))
    }

    @Test fun `what is said of a line by its name is about its looks, and the drawing stays whole`() {
        assertEquals(draw("flowchart TD\nA --> B")!!.figures, draw("flowchart TD\nA e1@--> B\ne1@{ animate: true }")!!.figures)
        assertNull(draw("flowchart TD\nA --> B\nB e1@--> C --> e1"))
    }

    @Test fun `a box's words may hold what would end them, once they stand in quotes`() {
        assertTrue(draw("flowchart TD\nA@{ shape: rounded, label: \"{all} of it\" } --> B")!!.says("{all} of it"))
        assertTrue(draw("flowchart TD\nA[\"a#92;b #36;1 #hash;\"]")!!.says("a\\b ${'$'}1 #hash;"))
        assertFalse(draw("flowchart TD\nA[\" \"] --> B")!!.says("A"))
    }

    @Test fun `a plan's marks stand where a clock and a calendar are cut evenly, never closer than their words need`() {
        fun marks(from: String, to: String) = draw("gantt\ndateFormat YYYY-MM-DD HH:mm\nWork : $from, $to")!!.words().filter { it.ink == Ink.Quiet }.map { it.words.text }.filter { "Work" !in it && "–" !in it }
        assertEquals(listOf("08:00", "08:10", "08:20", "08:30", "08:40", "08:50"), marks("2026-03-02 08:00", "2026-03-02 08:55"))
        assertEquals(listOf("08:00", "10:00", "12:00", "14:00", "16:00"), marks("2026-03-02 07:30", "2026-03-02 17:30"))
        assertEquals(listOf("Jan 2026", "May 2026", "Sep 2026", "Jan 2027", "May 2027"), marks("2026-01-01 00:00", "2027-08-01 00:00"))
        assertEquals(listOf("Jan 2026", "Jan 2030", "Jan 2034", "Jan 2038"), marks("2026-01-01 00:00", "2041-08-01 00:00"))
    }

    @Test fun `a plan's days, its order and the days nobody works on`() {
        val d = draw(DiagramSamples.gantt)!!
        // From Wednesday the 4th four days of work, past a weekend: to Monday the 9th.
        assertTrue(d.words().map { it.words.text }.toString(), d.says("4 Mar – 9 Mar"))
        assertEquals(20514 * 86_400_000L, Dates.read("2026-03-02", "YYYY-MM-DD")); assertNull(Dates.read("2026-3-2x", "YYYY-MM-DD"))
        assertEquals(20514 * 86_400_000L + (13 * 60 + 5) * 60_000L, Dates.read("02.03.2026 13:05", "DD.MM.YYYY HH:mm"))
    }

    @Test fun `shares are said in hundredths and come to a whole`() {
        val d = draw(DiagramSamples.pie)!!; assertTrue(d.says("Reading: 42% (42)")); assertTrue(d.says("Waiting: 6.5% (6.5)"))
    }

    @Test fun `it is heard by its kind, its title and what leads where`() {
        assertEquals("Diagram, flow chart: The tide. Start leads to End: yes. End is joined to Start.", read("---\ntitle: The tide\n---\ngraph TD\na[Start] -->|yes| b[End]\nb --- a")!!.spoken)
        assertEquals("Diagram, sequence. Ann to Bob: hi. Bob to Ann.", read("sequenceDiagram\nparticipant A as Ann\nparticipant B as Bob\nA->>B: hi\nB-->>A:")!!.spoken)
        assertEquals("Diagram, classes. Gauge. Pier. Pier is a kind of Gauge.", read("classDiagram\nGauge <|-- Pier")!!.spoken)
        assertTrue(read(DiagramSamples.entities)!!.spoken, "HARBOUR (one), has a berth for, BOAT (any number)" in read(DiagramSamples.entities)!!.spoken)
        assertEquals("Diagram, flow chart: How a boat comes in. a leads to b.", read("graph TD\naccDescr: How a boat comes in\na --> b")!!.spoken)
        for ((n, s) in DiagramSamples.each) assertTrue(n, read(s)!!.spoken.length > 40)
    }

    @Test fun `a diagram still being written is no diagram yet`() {
        val open = "Look:\n\n```mermaid\nflowchart TD\nA --> B"
        assertEquals(Block.Diagram("flowchart TD\nA --> B", false), Md.parse(open, writing = true).last()); assertEquals(Block.Diagram("flowchart TD\nA --> B", true), Md.parse("$open\n```", writing = true).last())
    }

    @Test fun `a card and a notification say that there is a diagram`() {
        assertEquals("So it goes: a diagram\nAnd then?", WordsDiagram.named("So it goes: ```mermaid\nflowchart TD\nA-->B\n```\nAnd then?"))
        assertEquals("So it goes: a diagram", WordsDiagram.named("So it goes: ```mermaid flowchart TD A-->B"))
        assertEquals("the mermaid library", WordsDiagram.named("the mermaid library"))
        val t = ShortText("```mermaid\ngraph TD", true, false, false); assertEquals(ShortText("a diagram", true, false, false), WordsDiagram.named(t))
    }
}
