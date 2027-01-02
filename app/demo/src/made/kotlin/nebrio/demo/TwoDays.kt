package nebrio.demo

import java.time.LocalDate

/** Two takings of the same pictures on two days: the same but for the times. */
object TwoDays {
    private val Day = Regex("\\b(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day\\b|\\b(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\\b")
    private val Date = Regex("\\b\\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*( \\d{4})?\\b|\\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \\d{1,2}(, \\d{4})?\\b")
    private val Hour = Regex("\\b\\d{1,2}:\\d{2}\\b")

    /** [text] with each time in it replaced by the word for its kind. */
    fun timeless(text: String): String = text.replace(Date, "<date>").replace(Day, "<day>").replace(Hour, "<hour>")

    /** Another day than [today], a leap day, and never the same day of the week. */
    fun other(today: LocalDate = LocalDate.now()): LocalDate = listOf(2028, 2032).map { LocalDate.of(it, 2, 29) }.first { it.dayOfWeek != today.dayOfWeek }

    /** What differs between [a] and [b] beside times; empty when nothing does. */
    fun beside(a: Taken, b: Taken): List<String> {
        if (a.width != b.width || a.height != b.height) return listOf("${a.name}: another size")
        val wordsA = a.words.map { timeless(it.text) }; val wordsB = b.words.map { timeless(it.text) }
        if (wordsA != wordsB) return listOf("${a.name}: other words: ${(wordsA - wordsB.toSet()).take(3)} and ${(wordsB - wordsA.toSet()).take(3)}")
        // Where letters tell a time that isn't the same: there, and nowhere else, the points may differ.
        val rooms = a.words.zip(b.words).filter { (x, y) -> x.drawn && x.text != y.text }.flatMap { it.toList() }
        val astray = a.argb.indices.filter { a.argb[it] != b.argb[it] }.filter { at -> val x = at % a.width; val y = at / a.width; rooms.none { x in it.left until it.right && y in it.top until it.bottom } }
        return if (astray.isEmpty()) emptyList() else listOf("${a.name}: ${astray.size} points differ where no time stands, the first at ${astray[0] % a.width}, ${astray[0] / a.width}")
    }

    fun times(a: List<Taken>, b: List<Taken>): Int = a.zip(b).sumOf { (x, y) -> x.words.zip(y.words).count { (p, q) -> p.text != q.text } }
}
