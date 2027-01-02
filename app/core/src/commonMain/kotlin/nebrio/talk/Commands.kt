package nebrio.talk

import nebrio.model.sending.CommandMemory
import nebrio.model.sessions.CommandOffer

/**
 * The one place where a `/` command is put together or taken apart: in the message box, in a new session's
 * first message, in a kept prompt, and in the words about a command.
 *
 * The contract's names carry their slash (`commands.list`: `"/review"`); an agent may give one without it. Both are the
 * same command: written with exactly one slash, compared without it. Words that begin with two slashes are no command.
 */
internal object SlashCommands {
    /** The name without its slash: `"/review"` and `"review"` are both `"review"`. */
    fun nameOnly(name: String): String = name.trim().removePrefix("/")

    /** The command as the agent takes it and a person reads it: `"/review"`. */
    fun written(name: String): String = "/" + nameOnly(name)

    /** What a command chosen from the `/` list puts in a box: its name and a space for what follows. */
    fun typedOut(name: String): String = written(name) + " "

    /** Words that begin with a command: its name as typed (no slash) and what follows it, trimmed. */
    data class NameAndRest(val name: String, val rest: String)

    /** Takes [text] apart; null when it doesn't begin with one `/` and a name. */
    fun nameAndRest(text: String): NameAndRest? {
        val t = text.trim()
        if (!t.startsWith("/")) return null
        val name = t.drop(1).takeWhile { !it.isWhitespace() }
        if (name.isEmpty() || name.startsWith("/")) return null
        return NameAndRest(name, t.drop(1 + name.length).trim())
    }

    /** True when [text] begins as a command does: whether it is one depends on the list. */
    fun looksLikeOne(text: String): Boolean = nameAndRest(text) != null

    /** A command of [list] that [text] begins with, and the words after it. */
    data class Found(val offer: CommandOffer, val rest: String) {
        val written: String get() = written(offer.name)
        /** It needs words after its name and has none: it waits for them. */
        val wantsWords: Boolean get() = offer.wordsExpected && rest.isEmpty()
        /** It takes no words, and words follow it: two messages, the command first. */
        val thenWords: Boolean get() = !offer.wordsExpected && offer.takes == null && rest.isNotEmpty()
    }

    /**
     * The commands SAFETY names by name, known before any list is read: `/logout` signs out of
     * every session on the computer, so it is asked about first (AS-15). Nothing else is held back.
     */
    val knownAnyway: List<CommandOffer> = listOf(CommandOffer("/logout", null, null, false, "agent", false, false, true))

    /** What a command is judged by: the list read now; else the last one kept from the computer; else [knownAnyway]. */
    fun judgedBy(read: List<CommandOffer>?, kept: List<CommandOffer>?): List<CommandOffer> = read ?: kept ?: knownAnyway

    fun find(text: String, list: List<CommandOffer>?): Found? {
        val t = nameAndRest(text) ?: return null
        val offer = list?.firstOrNull { nameOnly(it.name) == t.name } ?: return null
        return Found(offer, t.rest)
    }

    /** `/` alone lists every command, and each letter after it leaves fewer. A blank ends the name and so the list: null, as for words that are no command. */
    fun query(text: String): String? = if (!text.startsWith("/") || text.any { it.isWhitespace() }) null else text.drop(1).lowercase()

    /** Whether [offer] is shown for [query] (names with or without their slash). */
    fun matches(offer: CommandOffer, query: String): Boolean = nameOnly(offer.name).lowercase().contains(query.removePrefix("/"))

    /**
     * The `/` list under a box while a command's name is typed: those the person keeps first, then those used lately, the last one
     * first, then by name. [mine] is what is remembered of both for this computer and agent; [notAsked] stands there until a list was asked for.
     */
    fun picture(text: String, read: BoxPart.KnownCommands, mine: CommandMemory?, notAsked: String?): CommandsPicture? {
        val typed = query(text) ?: return null
        fun only(says: String?) = CommandsPicture(emptyList(), says)
        return when (read) {
            BoxPart.KnownCommands.Unfetched -> only(notAsked)
            BoxPart.KnownCommands.Asking -> only(Words.loading())
            is BoxPart.KnownCommands.Failed -> only(read.says)
            is BoxPart.KnownCommands.Got -> {
                if (!read.supported) return only(Words.noCommandsHere())
                val kept = mine?.kept.orEmpty().toSet(); val lately = mine?.recent.orEmpty()
                fun place(name: String): Int = if (name in kept) -1 else lately.indexOf(name).let { if (it < 0) lately.size else it }
                val fitting = read.list.filter { matches(it, typed) }.sortedWith(compareBy({ place(it.name) }, { it.name }))
                if (fitting.isEmpty()) only(Words.noCommandMatches())
                else CommandsPicture(fitting.map { CommandLine(it.name, it.description, BoxPart.takesForm(it.takes), it.name in kept, it.terminalOnly, it.sweeping || it.signsOutAll, Words.commandFrom(it.from)) }, null)
            }
        }
    }

    /** What a command that is refused or asked about here says, in a person's words. */
    fun refusal(f: Found): String? = when {
        f.offer.terminalOnly -> Words.commandAtTerminal(f.offer.name)
        f.wantsWords -> Words.commandNeedsWords(f.offer.name, BoxPart.takesForm(f.offer.takes))
        else -> null
    }
}
