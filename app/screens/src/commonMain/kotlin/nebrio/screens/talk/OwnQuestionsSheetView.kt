package nebrio.screens.talk

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import atlas.Atlas
import atlas.Button
import atlas.ButtonKind
import atlas.ChoiceGroup
import atlas.OneOfRow
import atlas.FootedColumn
import atlas.Note
import atlas.NoteKind
import atlas.QuoteBar
import atlas.Sheet
import atlas.Text
import nebrio.screens.parts.Answers
import nebrio.isolated.OwnQuestionCard
import nebrio.isolated.OwnQuestionsPicture
import nebrio.screens.parts.PressNote
import nebrio.screens.parts.SheetTitle

/** What the sheet of the agent's own questions can do (the core's OwnQuestionsSheet, by the same names). */
interface OwnQuestionsDoes {
    fun choose(id: String) {}
    /** The yes is for the words that stood on the screen, so the drawn card goes with it (TS-104). */
    fun yes(drawn: OwnQuestionCard) {}
    fun notNow() {}
    /** Nothing is left to answer. */
    fun close() {}
}

object OwnQuestionTags {
    const val words = "own-question-words"
    const val yes = "own-question-yes"
    const val notNow = "own-question-not-now"
    fun choice(id: String) = "own-question-choice-$id"
}

/**
 * What an agent asks before its first isolated session, one question after another (TS-103): the server's sentence, then
 * the agent's own words whole and drawn as somebody else's, with no answer chosen beforehand. Closing it is "Not now".
 */
@Composable
fun OwnQuestionsSheetView(p: OwnQuestionsPicture?, does: OwnQuestionsDoes) {
    val c = Atlas.colors
    val room = sheetRoom()
    Sheet(p != null && !p.closed, { does.notNow() }, title = p?.title, wide = true) {
        if (p == null) return@Sheet
        val q = p.card
        FootedColumn(room, body = {
            SheetTitle(p.title)
            Text(listOfNotNull(p.serverName, q?.place).joinToString(" · "), color = c.quiet)
            Text(p.says, color = c.second)
            p.note?.let { Note(NoteKind.Warning, it) }
            p.done?.let { Text(it, color = c.go) }
            if (q != null) {
                Text(q.says, Modifier.semantics { contentDescription = q.spoken }, style = Atlas.type.strong)
                QuoteBar { Text(q.words, Modifier.testTag(OwnQuestionTags.words)) }
                if (q.choices.isNotEmpty()) ChoiceGroup { for (x in q.choices) OneOfRow(x.label, x.chosen, { does.choose(x.id) }, Modifier.testTag(OwnQuestionTags.choice(x.id))) }
                q.cant?.let { Note(NoteKind.Info, it) }
            }
        }, foot = {
            if (q == null) Button(nebrio.home.WordsHomeFrame.iconClose, { does.close() }, Modifier.fillMaxWidth(), kind = ButtonKind.Main)
            else {
                PressNote(q.press)
                if (!q.press.busy) q.give.why?.let { Text(it, color = c.second) }
                Answers(no = { Button(q.notNow, { does.notNow() }, Modifier.fillMaxWidth().testTag(OwnQuestionTags.notNow)) },
                    yes = if (q.cant != null) null else ({ Button(q.yes, { does.yes(q) }, Modifier.fillMaxWidth().testTag(OwnQuestionTags.yes), kind = ButtonKind.Main, enabled = q.give.can, busy = q.press.busy) }))
            }
        })
    }
}
