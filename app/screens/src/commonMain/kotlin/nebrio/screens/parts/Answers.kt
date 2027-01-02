package nebrio.screens.parts

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import atlas.AnswerRow
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.Metrics

/**
 * The answers to what an agent asks, everywhere in one order, so that the hand knows it: [no] at the start and [yes] at the end of one
 * row, with clear room between them ([AnswerRow]); between the two [further], the yes that asks first how far it is to reach; [more],
 * anything else, in rows of its own under them. Where there is only one of them it has the row.
 */
@Composable
fun Answers(modifier: Modifier = Modifier, no: (@Composable () -> Unit)? = null, yes: (@Composable () -> Unit)? = null, further: (@Composable () -> Unit)? = null, more: (@Composable () -> Unit)? = null) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
        if (no != null && yes != null) AnswerRow(no = no, further = further, yes = yes) else { yes?.invoke(); further?.invoke(); no?.invoke() }
        more?.invoke()
    }
}

/** [Answers] with one word for each: on a card and in a banner. */
@Composable
fun YesNo(yes: String, no: String, onYes: () -> Unit, onNo: () -> Unit, modifier: Modifier = Modifier) = Answers(modifier,
    no = { Button(no, onNo, Modifier.fillMaxWidth(), ButtonKind.Danger, icon = AtlasIcon.Close, answer = true) },
    yes = { Button(yes, onYes, Modifier.fillMaxWidth(), ButtonKind.Main, icon = AtlasIcon.Check, answer = true) })
