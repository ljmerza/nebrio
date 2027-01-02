package nebrio.screens.manage

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import atlas.Atlas
import atlas.AtlasIcon
import atlas.ButtonKind
import atlas.Metrics
import atlas.Note
import atlas.NoteKind
import atlas.Panel
import atlas.QuoteBar
import atlas.Section
import atlas.Text
import nebrio.isolated.OwnAnswersOfAgent
import nebrio.isolated.OwnAnswersPicture
import nebrio.isolated.WordsOwnQuestions
import nebrio.screens.parts.PressNote
import nebrio.screens.parts.Quiet

object OwnAnswerTags { const val answer = "own-answers-answer"; const val again = "own-answers-again"; const val allFolders = "own-answers-all-folders" }

/** What agents asked before isolated sessions: what isn't answered yet first, then each answer with who gave it, and asking again. */
@Composable
internal fun OwnAnswersPage(p: OwnAnswersPicture, does: OwnAnswersDoes, host: ManageNav, place: Place.OwnAnswers) {
    PageFrame(p.title, subtitle = p.serverName, onBack = host::leave, state = host.list(place)) {
        p.note?.let { item("note") { Note(NoteKind.Warning, it) } }
        item("says") { Quiet(p.says) }
        items(p.agents.sortedBy { !it.answer.can }, key = { it.name }) { a -> OfAgent(a, does, saidAbove = p.note != null) }
    }
}

@Composable
private fun OfAgent(a: OwnAnswersOfAgent, does: OwnAnswersDoes, saidAbove: Boolean) = Section(a.name) {
    a.none?.let { Quiet(it) }
    OfferButton(a.answerLabel, a.answer, { does.answer(a.agent) }, Modifier.fillMaxWidth().testTag(OwnAnswerTags.answer), kind = ButtonKind.Main)
    for (x in a.answers) Panel {
        Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = x.spoken }, verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
            Text(x.title, style = Atlas.type.strong)
            Text(x.says)
            QuoteBar { Text(x.words, color = Atlas.colors.second) }
            Text(x.answer, color = if (x.who == null) Atlas.colors.yoursNow else Atlas.colors.go)
            x.who?.let { Quiet(it) }
        }
        OfferButton(x.askAgainLabel, x.askAnew, { does.askAnew(a.agent, x.question) }, Modifier.testTag(OwnAnswerTags.again), icon = AtlasIcon.Restart, busy = x.press.busy)
        if (!saidAbove) Whys(x.askAnew)
        PressNote(x.press)
    }
    a.foldersTitle?.let { Text(it, style = Atlas.type.strong) }
    for (f in a.folders) Panel {
        Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = f.spoken }) { Written(f.shown); Quiet(f.who) }
        OfferButton(WordsOwnQuestions.askAnew, f.askAnew, { does.askAgainFor(a.agent, f.folder) }, icon = AtlasIcon.Restart, busy = f.press.busy)
        PressNote(f.press)
    }
    a.more?.let { Quiet(it) }
    OfferButton(a.allFoldersLabel, a.allFolders, { does.askAgainForAll(a.agent) }, Modifier.testTag(OwnAnswerTags.allFolders), icon = AtlasIcon.Restart, busy = a.allPress.busy)
    PressNote(a.allPress)
}
