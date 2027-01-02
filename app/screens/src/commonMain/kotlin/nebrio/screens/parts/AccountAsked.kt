package nebrio.screens.parts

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
import atlas.Dialog
import atlas.Text
import nebrio.talk.AccountQuestion

/** Which account a session goes on with (PROTOCOL §11.5), asked before it is started afresh or picked up: from Home's card and from the session itself. */
@Composable
fun AccountAsked(q: AccountQuestion?, onChoose: (String) -> Unit, onYes: (AccountQuestion) -> Unit, onNo: () -> Unit) {
    BackHold(q != null, onNo)
    Dialog(q != null, onNo, title = q?.title) {
        if (q == null) return@Dialog
        Text(q.title, style = Atlas.type.title, heading = true)
        if (q.says.isNotBlank()) Text(q.says)
        ChoiceGroup {
            for (a in q.choices) OneOfRow(a.name, a.chosen, { onChoose(a.accountId) }, Modifier.semantics { contentDescription = a.spoken },
                subtitle = listOfNotNull(a.whose, nebrio.talk.WordsSessionAccounts.own.takeIf { a.own }, a.offer.why).joinToString(" · ").ifEmpty { null }, enabled = a.offer.can)
        }
        q.go.why?.let { Text(it, color = Atlas.colors.second) }
        Answers(
            no = { Button(q.no, onNo, Modifier.fillMaxWidth()) },
            yes = { Button(q.yes, { onYes(q) }, Modifier.fillMaxWidth().testTag("account-yes"), kind = ButtonKind.Main, enabled = q.go.can) },
        )
    }
}
