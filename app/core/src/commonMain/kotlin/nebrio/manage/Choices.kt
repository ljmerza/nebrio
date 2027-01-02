package nebrio.manage

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import nebrio.connection.Persist.int
import nebrio.connection.Persist.strOrNull
import nebrio.connection.Persist.strings
import nebrio.connection.Persist.longOrNull
import nebrio.model.common.LocalAt
import nebrio.platform.FileStore

/**
 * The person's own choices: one page in the app's settings, each taking effect at once and
 * everywhere, kept on this device with its other choices of how things look (STORAGE.md §4.3, "the device's own", until
 * changed) in `manage-choices.json`, never in backups (CS-36).
 */

/** The size of the words. [System] follows the system's own text size; the others are this app's three. */
enum class TextSize { System, Small, Medium, Large }

/**
 * The font of words, one of the look's three. Code, commands, paths, numbers in a table and the terminal stay in their own (mono).
 * A kept word this version doesn't know reads as [Jakarta] (T-14.1); the file is written over with the next choice only.
 */
enum class WordsFont(val word: nebrio.model.device.WordFont) {
    Jakarta(nebrio.model.device.WordFont.PlusJakartaSans), Atkinson(nebrio.model.device.WordFont.AtkinsonHyperlegibleNext), Noto(nebrio.model.device.WordFont.NotoSans)
}

/** What Enter does in a message's box. The other way is then a held Shift (or Ctrl/⌘ on the desktop), or the send key. */
enum class EnterKey { Sends, NewLine }

/** What the line at the top of a session can show. The person chooses: what one judges by, another never looks at. */
enum class BandPart { State, Model, Effort, Freedom, Provider, Agent, Project, Folder, Computer, Sealed, Memory, Tokens, Cost }

data class PersonalChoices(
    val textSize: TextSize,
    val font: WordsFont,
    val enter: EnterKey,
    /** What the line at the top shows, in this order; what isn't known for a session is left out there. */
    val band: List<BandPart>,
    /** The desktop: everything this much larger or smaller, in percent. 100 on a phone. */
    val desktopScale: Int,
    /** The width the person dragged the list to, in dp; null = the screen's own. Kept even when it no longer fits a window: the screen narrows it. */
    val listWidth: Int? = null,
    /** The same for the details beside it. */
    val detailsWidth: Int? = null,
) {
    /**
     * How much larger the words are than the medium size; null = the system's own size. Small is the least at which the look's smallest words can
     * still be read; larger goes as far as rows keep their shape. Who needs more has the system's size.
     */
    val textScale: Float? get() = when (textSize) { TextSize.System -> null; TextSize.Small -> 0.85f; TextSize.Medium -> 1.0f; TextSize.Large -> 1.2f }
    /** The desktop's scale as a factor. */
    val scale: Float get() = desktopScale / 100f

    companion object {
        val defaultBand = listOf(BandPart.State, BandPart.Model, BandPart.Effort, BandPart.Freedom, BandPart.Memory)
        /** The desktop's steps, as browsers and editors have them. */
        val scales = listOf(50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200)
        /** Enter sends on a desktop's keyboard; on a phone's it makes a new line and the send key sends. */
        fun defaults(desktop: Boolean) = PersonalChoices(TextSize.System, WordsFont.Jakarta, if (desktop) EnterKey.Sends else EnterKey.NewLine, defaultBand, 100)
    }
}

/** A key pressed on the desktop with Ctrl (⌘ on a Mac) held, or not; [key] is what the key types ("=", "-", "0", "1"). */
data class DesktopKey(val command: Boolean, val key: String,
    /** Alt (⌥ on a Mac) held: Alt 1, 2, 3 are Home's sides. */
    val alt: Boolean = false)

/** Where the person's own choices are kept; every screen reads [now]. */
class PersonalChoicesStore internal constructor(files: FileStore, now: () -> LocalAt, private val desktop: Boolean) {
    private val kept = Kept(files, "manage-choices.json", now)
    private val defaults = PersonalChoices.defaults(desktop)
    private val flow = MutableStateFlow(kept.load(::read) ?: defaults)
    private val lock = Any()
    val now: StateFlow<PersonalChoices> get() = flow

    private fun read(o: nebrio.model.wire.JsonObject): PersonalChoices = PersonalChoices(
        textSize = o.strOrNull("textSize")?.let { n -> TextSize.entries.firstOrNull { it.name == n } } ?: defaults.textSize,
        font = o.strOrNull("font")?.let { n -> WordsFont.entries.firstOrNull { it.name == n } } ?: defaults.font,
        enter = o.strOrNull("enter")?.let { n -> EnterKey.entries.firstOrNull { it.name == n } } ?: defaults.enter,
        band = if (o.members.containsKey("band")) o.strings("band").mapNotNull { n -> BandPart.entries.firstOrNull { it.name == n } }.distinct() else defaults.band,
        desktopScale = if (o.members.containsKey("desktopScale")) o.int("desktopScale").coerceIn(PersonalChoices.scales.first(), PersonalChoices.scales.last()) else 100,
        listWidth = o.longOrNull("listWidth")?.takeIf { it in 1..Int.MAX_VALUE.toLong() }?.toInt(),
        detailsWidth = o.longOrNull("detailsWidth")?.takeIf { it in 1..Int.MAX_VALUE.toLong() }?.toInt(),
    )

    /** The widths the person dragged the list and the details to, in dp; null = the screen's own. */
    fun widths(list: Int?, details: Int?) = set { it.copy(listWidth = list?.takeIf { w -> w > 0 }, detailsWidth = details?.takeIf { w -> w > 0 }) }

    /** Changes the choices; written before every screen sees them (one writer at a time). */
    fun set(change: (PersonalChoices) -> PersonalChoices) = synchronized(lock) {
        val n = change(flow.value).let { it.copy(band = it.band.distinct(), desktopScale = it.desktopScale.coerceIn(PersonalChoices.scales.first(), PersonalChoices.scales.last())) }
        if (n == flow.value) return@synchronized
        kept.write("textSize" to n.textSize.name, "font" to n.font.name, "enter" to n.enter.name, "band" to n.band.map { it.name }, "desktopScale" to n.desktopScale.toLong(),
            "listWidth" to n.listWidth?.toLong(), "detailsWidth" to n.detailsWidth?.toLong())
        flow.value = n
    }

    /** The desktop: one step larger (+1), smaller (-1), or back to its own size (0). Nothing on a phone. */
    fun zoom(step: Int): Boolean {
        if (!desktop) return false
        set { c ->
            val steps = PersonalChoices.scales
            val i = steps.indexOfFirst { it >= c.desktopScale }.let { if (it < 0) steps.size - 1 else it }
            c.copy(desktopScale = when {
                step == 0 -> 100
                step > 0 -> steps.firstOrNull { it > c.desktopScale } ?: steps.last()
                else -> steps.lastOrNull { it < c.desktopScale } ?: steps[maxOf(0, i)]
            })
        }
        return true
    }
}

data class ChoiceOption<T>(val value: T, val label: String, val chosen: Boolean)

/** One thing the line at the top can show: shown or not, and where it can move. */
data class BandChoice(val part: BandPart, val label: String, val shown: Boolean, val canEarlier: Boolean, val canLater: Boolean, val spoken: String)

/** A shortcut of the desktop's keyboard: the keys, as written, and what they do. */
data class DesktopShortcut(val keys: String, val does: String)

/** The desktop's part of the page: how large everything is, and its shortcuts. */
data class DesktopChoices(val scale: String, val larger: Boolean, val smaller: Boolean, val actualSize: Boolean, val shortcuts: List<DesktopShortcut>)

data class ChoicesPicture(
    val title: String,
    val textSizes: List<ChoiceOption<TextSize>>,
    val fonts: List<ChoiceOption<WordsFont>>,
    /** "Code, commands and the terminal keep their own font." */
    val codeNote: String,
    val enter: List<ChoiceOption<EnterKey>>,
    /** What the other way is, with the choice made now. */
    val enterNote: String,
    /** Everything the line at the top can show: the shown ones first, in their order, then the rest. */
    val band: List<BandChoice>,
    val bandNote: String,
    /** Only on the desktop. */
    val desktop: DesktopChoices?,
    val spoken: String,
    /** A line of words to draw beside each of [fonts], in that font. */
    val fontSample: String = WordsChoices.fontSample,
)

/** The page of the person's own choices, in the app's settings. Every change takes effect at once, everywhere. */
class ChoicesScreen internal constructor(private val store: PersonalChoicesStore, private val desktop: Boolean, parent: CoroutineScope) : ScreenMind(parent) {
    val picture: StateFlow<ChoicesPicture> = scope.picture(store.now, ::draw)

    private fun draw(c: PersonalChoices): ChoicesPicture {
        val shown = c.band
        val band = shown.mapIndexed { i, p -> BandChoice(p, nebrio.talk.WordsTalkFrame.band(p), true, i > 0, i < shown.size - 1, WordsChoices.bandSpoken(p, i + 1)) } +
            BandPart.entries.filter { it !in shown }.map { BandChoice(it, nebrio.talk.WordsTalkFrame.band(it), false, false, false, WordsChoices.bandSpoken(it, null)) }
        val d = if (desktop) DesktopChoices("${c.desktopScale}%", c.desktopScale < PersonalChoices.scales.last(), c.desktopScale > PersonalChoices.scales.first(),
            c.desktopScale != 100, WordsChoices.shortcuts(true)) else null
        return ChoicesPicture(
            title = WordsChoices.title,
            textSizes = TextSize.entries.map { ChoiceOption(it, WordsChoices.textSize(it), it == c.textSize) },
            fonts = WordsFont.entries.map { ChoiceOption(it, WordsChoices.font(it), it == c.font) },
            codeNote = WordsChoices.codeStays,
            enter = EnterKey.entries.map { ChoiceOption(it, WordsChoices.enterDoes(it), it == c.enter) },
            enterNote = WordsChoices.otherWay(c.enter, desktop),
            band = band, bandNote = WordsChoices.bandNote,
            desktop = d,
            spoken = WordsChoices.spoken(c, desktop),
        )
    }

    fun textSize(t: TextSize) = store.set { it.copy(textSize = t) }
    fun font(f: WordsFont) = store.set { it.copy(font = f) }
    fun enter(e: EnterKey) = store.set { it.copy(enter = e) }
    /** Shows [part] in the line at the top (at its end) or takes it away. */
    fun showInBand(part: BandPart, on: Boolean) = store.set { c -> c.copy(band = if (on) (if (part in c.band) c.band else c.band + part) else c.band - part) }
    /** Moves a shown [part] one place earlier or later. */
    fun moveInBand(part: BandPart, earlier: Boolean) = store.set { c ->
        val i = c.band.indexOf(part)
        val j = if (earlier) i - 1 else i + 1
        if (i < 0 || j < 0 || j >= c.band.size) c else c.copy(band = c.band.toMutableList().also { l -> l[i] = l[j]; l[j] = part })
    }
    /** Back to what the line shows at first. */
    fun resetBand() = store.set { it.copy(band = PersonalChoices.defaultBand) }
    fun larger() { store.zoom(+1) }
    fun smaller() { store.zoom(-1) }
    fun actualSize() { store.zoom(0) }
}
