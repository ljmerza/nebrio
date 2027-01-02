package atlas

import androidx.compose.runtime.Immutable
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.LineHeightStyle
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.sp

/** The text styles. Sizes in sp (the phone's own text size applies on top), line height after the slash. */
@Immutable
class AtlasType(val words: FontFamily, val mono: FontFamily, internal val noto: FontFamily? = null, private val choice: FontChoice? = null) {
    /** What [family] lacks and Noto Sans has ([Lacking]); null: nothing. */
    internal fun lacking(family: FontFamily?): IntArray? = when {
        noto == null || family == null -> null
        family == mono -> Lacking.Code
        family != words -> null
        choice == FontChoice.Jakarta -> Lacking.Jakarta
        choice == FontChoice.Atkinson -> Lacking.Atkinson
        else -> null
    }

    private fun s(family: FontFamily, size: TextUnit, line: TextUnit, bold: Boolean = false) = TextStyle(
        fontFamily = family,
        fontSize = size,
        lineHeight = line,
        fontWeight = if (bold) FontWeight.Bold else FontWeight.Normal,
        lineHeightStyle = LineHeightStyle(LineHeightStyle.Alignment.Center, LineHeightStyle.Trim.None),
        // Code reads from left to right in every language: turned round, a path would end with its start.
        textDirection = if (family == mono) TextDirection.Ltr else TextDirection.Unspecified,
    )

    /** Body 12/17. */
    val body = s(words, 12.sp, 17.sp)
    /** Strong 12/17 bold. */
    val strong = s(words, 12.sp, 17.sp, bold = true)
    /** A card's title 14/19 bold. */
    val title = s(words, 14.sp, 19.sp, bold = true)
    /** A heading 17/22 bold. */
    val heading = s(words, 17.sp, 22.sp, bold = true)
    /** A state's tag 11/14 bold. */
    val tag = s(words, 11.sp, 14.sp, bold = true)
    /** A button 13/18 bold. */
    val button = s(words, 13.sp, 18.sp, bold = true)
    /** An answer, on its key 15/20 bold. */
    val answer = s(words, 15.sp, 20.sp, bold = true)
    /** What a person types 13/19. */
    val input = s(words, 13.sp, 19.sp)

    // Mono is for code alone: commands, paths, source and output, numbers in a table, the terminal, ids
    // and keys. Every other word is in the person's font. A screen draws code with [Code], never with these.

    /** Code, commands and paths: always mono, at body size. */
    val code = s(mono, 12.sp, 17.sp)
    /** Code at the size of typed words (commands in a box, the terminal). */
    val codeInput = s(mono, 13.sp, 19.sp)
    /** Strong code. */
    val codeStrong = s(mono, 12.sp, 17.sp, bold = true)

    companion object {
        fun of(fonts: AtlasFonts, choice: FontChoice) = AtlasType(fonts.family(choice), fonts.mono, fonts.noto, choice)
    }
}
