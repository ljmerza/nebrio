package nebrio.screens.manage

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.CodeKind
import atlas.Metrics
import atlas.QuoteBar
import atlas.Text
import atlas.codeStyle
import nebrio.model.common.ShortText
import nebrio.screens.parts.Quiet
import nebrio.screens.parts.drawn
import nebrio.talk.Offer

// Small pieces of the settings' and accounts' pages.

/** A button for [offer]: none where there is nothing to offer, dead where [Whys] says why. */
@Composable
internal fun OfferButton(text: String, offer: Offer, onClick: () -> Unit, modifier: Modifier = Modifier, kind: ButtonKind = ButtonKind.Outline, icon: AtlasIcon? = null, busy: Boolean = false) {
    if (offer.drawn || busy) Button(text, onClick, modifier, kind = kind, icon = icon, enabled = offer.can && !busy, busy = busy)
}

/** Why the buttons beside it are dead, each reason once; what the page already says at its top ([said]) isn't said again. */
@Composable
internal fun Whys(vararg offers: Offer, said: String? = null) {
    offers.filter { !it.can }.mapNotNull { it.why }.distinct().filter { it != said }.forEach { Quiet(it) }
}

/** Somebody else's words (an MCP server's, a session's): behind the quote's bar and quieter, never as the app's own (NS-5). */
@Composable
internal fun Theirs(words: ShortText?) {
    if (words == null || words.text.isBlank()) return
    QuoteBar { Text(words.text + if (words.cut && !words.text.endsWith("…")) " …" else "", color = Atlas.colors.second) }
}

/** An address, a name or an id as it is written, whole. */
@Composable
internal fun Written(text: String, modifier: Modifier = Modifier) = Text(text, modifier, style = codeStyle(CodeKind.Id), color = Atlas.colors.second)

/**
 * What is seldom used, folded behind a word: inside a card, where a section's heading would stand too far from it, and in
 * a form (a section's folding heading is lower than a finger's target when text is small).
 */
@Composable
internal fun CardFold(label: String, open: Boolean, set: (Boolean) -> Unit, content: @Composable () -> Unit) {
    val s = Atlas.strings
    Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
        Button(label, { set(!open) }, Modifier.semantics { stateDescription = if (open) s.unfolded else s.folded }, kind = ButtonKind.Quiet, icon = if (open) AtlasIcon.CaretDown else AtlasIcon.CaretEnd)
        if (open) content()
    }
}
