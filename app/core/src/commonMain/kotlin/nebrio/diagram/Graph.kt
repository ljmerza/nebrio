package nebrio.diagram

/** Which way a graph is read. */
internal enum class Way { Down, Up, Right, Left; val across: Boolean get() = this == Right || this == Left }

internal fun wayOf(word: String): Way? = when (word.uppercase()) { "TB", "TD", "V" -> Way.Down; "BT", "^" -> Way.Up; "LR", ">" -> Way.Right; "RL", "<" -> Way.Left; else -> null }

/** The outline of a box. */
internal enum class Form { Box, Round, Pill, Inside, Barrel, Circle, DoubleCircle, Flag, Diamond, Hexagon, LeanRight, LeanLeft, Trapeze, TrapezeDown, Page, Bare, Start, End, Bar, Parts }

/** What stands at an end of a line. */
internal enum class Tip { None, Arrow, Hollow, Diamond, FullDiamond, Circle, Cross, Ring, OneOnly, NoneOrOne, OneOrMore, NoneOrMore, /** Two strokes, for what isn't waited for. */ Open }

internal class Box(val id: String) {
    var form = Form.Box
    var label: DiagramWords? = null
    /** Whether the source gave it words, or only its name stands there. */
    var said = false
    /** Under the label, for [Form.Parts]: blocks of lines of cells, each block under a line of its own. */
    var parts: List<List<List<DiagramWords>>> = emptyList()
    var kind: DiagramWords? = null
    var group: Group? = null
}

internal class Tie(val from: String, val to: String) {
    var start = Tip.None; var end = Tip.None
    var stroke = Stroke.Solid; var wide = 1.2f
    var label: DiagramWords? = null
    var startLabel: DiagramWords? = null; var endLabel: DiagramWords? = null
    /** How many rows it goes down at least. */
    var long = 1
    var hidden = false
}

internal class Group(val id: String, var parent: Group?) {
    var title: DiagramWords? = null
    var way: Way? = null
    var stroke = Stroke.Solid
    val deep: Int get() { var n = 0; var p: Group? = this; while (p != null) { n++; p = p.parent }; return n }
    fun within(g: Group): Boolean { var p: Group? = this; while (p != null) { if (p === g) return true; p = p.parent }; return false }
}

/** Boxes, the lines between them, and the frames round some of them. */
internal class Graph(private val watch: Watch) {
    var way = Way.Down
    val boxes = LinkedHashMap<String, Box>()
    val ties = ArrayList<Tie>()
    val groups = LinkedHashMap<String, Group>()

    fun box(id: String): Box = boxes.getOrPut(id) { watch.thing(); Box(id) }
    fun tie(from: String, to: String): Tie { watch.thing(); return Tie(from, to).also { ties += it } }
    fun group(id: String, parent: Group?): Group {
        watch.thing()
        if (id in groups) throw NotUnderstood()
        return Group(id, parent).also { if (it.deep > DiagramBounds.DEEP) throw NotDrawn("deep"); groups[id] = it }
    }

    /** What it says, line by line: each box, then who leads to whom. */
    fun spoken(name: (String) -> String): List<String> {
        val tied = HashSet<String>()
        val lines = ties.filter { !it.hidden }.map { t -> watch.step(); tied += t.from; tied += t.to; WordsDiagram.leads(name(t.from), name(t.to), t.label?.text?.replace('\n', ' '), t.start != Tip.None && t.end == Tip.None, t.end != Tip.None || t.start != Tip.None) }
        return boxes.values.filter { it.id !in tied && it.form !in setOf(Form.Start, Form.End, Form.Bar) }.map { name(it.id) } + lines
    }
}
