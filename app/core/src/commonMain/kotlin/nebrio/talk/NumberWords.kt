package nebrio.talk

/** A number as it is written out in a sentence or heard; from a hundred on, its digits. */
object WrittenNumbers {
    private val ones = listOf("zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen",
        "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen")
    private val tens = listOf("twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety")

    fun of(n: Int): String = when {
        n in 0..19 -> ones[n]
        n in 20..99 -> tens[n / 10 - 2] + if (n % 10 == 0) "" else "-" + ones[n % 10]
        else -> n.toString()
    }
}
