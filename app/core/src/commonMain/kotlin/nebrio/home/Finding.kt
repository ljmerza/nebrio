package nebrio.home

import androidx.compose.runtime.Immutable
import nebrio.model.common.AgentKind
import nebrio.model.common.ServerKey
import nebrio.model.device.Narrowing

/**
 * One whole word: offered while typing, or standing in the field. [key]: the folder's name, the agent's word or the computer's key it stands for.
 * [gone]: nothing here is called that any more; it stays, greyed, and narrows nothing.
 */
@Immutable
data class FindWord(val kind: Kind, val key: String, val label: String, val gone: Boolean = false) {
    enum class Kind { Agent, Computer, Project, Words }
    val spoken: String get() = WordsHome.findWordSpoken(kind, label, gone)
    val takeOut: String get() = WordsHome.takeWordOut(label)
}

/** The field above the list (DESIGN §10.35): the one place where what narrows it is read and undone. */
@Immutable
data class Finding(val typed: String, val hint: String, val words: List<FindWord>, val offers: List<FindWord>,
    /** Under the last card: "31 others aren't shown"; a press empties the field. null: all are shown. */
    val others: String?) {
    val empty: Boolean get() = typed.isEmpty() && words.isEmpty()
    companion object { val None = Finding("", WordsHome.findHint, emptyList(), emptyList(), null) }
}

/** What of a session is looked through: the names a person knows it by. */
internal data class Names(val session: String, val project: String, val server: ServerKey, val computer: String, val agent: AgentKind?)

/** Narrowing as a rule of its own, the same for the live and the ended ones. Pure. */
internal object Finder {
    /** So many whole words are offered at once: more would push the list itself out of sight. */
    private const val OFFERED = 6

    /** [projects], [computers], [agents]: those there are here. In the view of one computer a computer's word says nothing and isn't shown. */
    class There(val projects: Set<String>, val computers: Map<ServerKey, String>, val agents: Set<AgentKind>)

    fun words(n: Narrowing, there: There): List<FindWord> =
        n.agents.map { FindWord(FindWord.Kind.Agent, it.wire, WordsHome.agent(it), it !in there.agents) } +
            (if (there.computers.size < 2) emptyList() else n.computers.mapNotNull { k -> there.computers[k]?.let { FindWord(FindWord.Kind.Computer, k.value, it) } }) +
            n.projects.map { FindWord(FindWord.Kind.Project, it, it, it !in there.projects) } +
            n.words.map { FindWord(FindWord.Kind.Words, it, it) }

    /** What the filter's sheet offers: those there are, and those chosen though they have gone. */
    fun parts(n: Narrowing, there: There): List<FilterPart> {
        fun part(title: String, all: List<FindWord>, on: (FindWord) -> Boolean) = FilterPart(title, all.distinct().sortedBy { it.label.lowercase() }.map { FilterOption(it, on(it)) }).takeIf { p -> p.options.size > 1 || p.options.any { it.on } }
        return listOfNotNull(
            part(WordsHomeFrame.filterProject, (there.projects + n.projects).map { FindWord(FindWord.Kind.Project, it, it, it !in there.projects) }) { it.key in n.projects },
            part(WordsHomeFrame.filterAgent, (there.agents + n.agents).map { FindWord(FindWord.Kind.Agent, it.wire, WordsHome.agent(it), it !in there.agents) }) { w -> n.agents.any { it.wire == w.key } },
            part(WordsHomeFrame.filterComputer, if (there.computers.size < 2) emptyList() else there.computers.map { (k, name) -> FindWord(FindWord.Kind.Computer, k.value, name) }) { w -> n.computers.any { it.value == w.key } },
        )
    }

    /** Whether [x] is called all that stands in the field, and what is being [typed]. */
    fun matches(x: Names, n: Narrowing, typed: String, there: There): Boolean {
        val agents = n.agents.filter { it in there.agents }
        val projects = n.projects.filter { it in there.projects }
        val computers = if (there.computers.size < 2) emptyList() else n.computers.filter { it in there.computers }
        if (agents.isNotEmpty() && x.agent !in agents || projects.isNotEmpty() && x.project !in projects || computers.isNotEmpty() && x.server !in computers) return false
        val names = listOfNotNull(x.session, x.project, x.computer, x.agent?.let(WordsHome::agent)).map { it.lowercase() }
        return (n.words + typed).flatMap(::pieces).all { p -> names.any { p in it } }
    }

    fun narrows(n: Narrowing, typed: String): Boolean = typed.isNotBlank() || n != Narrowing()

    /** What is being typed, as a whole word: those that are called so, a beginning before a middle. */
    fun offers(n: Narrowing, typed: String, there: There): List<FindWord> {
        val last = pieces(typed).lastOrNull() ?: return emptyList()
        val all = there.projects.map { FindWord(FindWord.Kind.Project, it, it) } +
            (if (there.computers.size < 2) emptyList() else there.computers.map { (k, name) -> FindWord(FindWord.Kind.Computer, k.value, name) }) +
            (if (there.agents.size < 2) emptyList() else there.agents.map { FindWord(FindWord.Kind.Agent, it.wire, WordsHome.agent(it)) })
        val taken = words(n, there).toSet()
        return all.filter { last in it.label.lowercase() && it !in taken }
            .sortedWith(compareBy({ !it.label.lowercase().startsWith(last) }, { it.label.lowercase() }, { it.kind.name })).take(OFFERED)
    }

    /** A second word of a kind takes the first one's place: no session lies in two projects, and "all of them have to match" would show nothing. */
    fun with(n: Narrowing, w: FindWord): Narrowing = when (w.kind) {
        FindWord.Kind.Agent -> AgentKind.entries.firstOrNull { it.wire == w.key && it != AgentKind.Unknown }?.let { n.copy(agents = setOf(it)) } ?: n
        FindWord.Kind.Computer -> n.copy(computers = setOf(ServerKey(w.key)))
        FindWord.Kind.Project -> n.copy(projects = setOf(w.key))
        FindWord.Kind.Words -> if (w.key.isBlank() || w.key in n.words) n else n.copy(words = n.words + w.key)
    }

    fun without(n: Narrowing, w: FindWord): Narrowing = when (w.kind) {
        FindWord.Kind.Agent -> n.copy(agents = n.agents.filter { it.wire != w.key }.toSet())
        FindWord.Kind.Computer -> n.copy(computers = n.computers.filter { it.value != w.key }.toSet())
        FindWord.Kind.Project -> n.copy(projects = n.projects - w.key)
        FindWord.Kind.Words -> n.copy(words = n.words - w.key)
    }

    /** What is left of [typed] once its last piece has become a whole word. */
    fun rest(typed: String): String = pieces(typed).dropLast(1).joinToString(" ")

    private fun pieces(s: String): List<String> = s.lowercase().split(' ', '\t', '\n').filter { it.isNotEmpty() }
}
