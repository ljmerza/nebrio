package nebrio.screens.parts

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Icon
import atlas.Text
import atlas.tip
import nebrio.model.accounts.Caution
import nebrio.talk.WordsFreedom

/** A permission mode's own sign, the same wherever it stands. */
fun modeIcon(c: Caution): AtlasIcon = when (c) {
    Caution.ReadOnly -> AtlasIcon.ModeEye
    Caution.PlanFirst -> AtlasIcon.ModePlan
    Caution.Ask -> AtlasIcon.ModeHand
    Caution.RefuseUnasked -> AtlasIcon.ModePadlock
    Caution.AcceptEdits -> AtlasIcon.ModePencil
    Caution.OwnJudgement -> AtlasIcon.ModeBolt
    Caution.SkipAsking -> AtlasIcon.ModeShieldOff
    Caution.Unknown -> AtlasIcon.ModeUnknown
}

/** Red where nothing is asked, amber where the agent judges for itself, grey for every other. */
@Composable
fun modeTint(c: Caution): Color = when (c) {
    Caution.SkipAsking -> Atlas.colors.stop
    Caution.OwnJudgement -> Atlas.colors.yoursNow
    else -> Atlas.colors.second
}

/**
 * A mode's sign by itself, on a card and in a box: the mouse over it, or a finger that holds it, brings its name. [onTap] is what a tap on
 * the card it lies on does. It is silent, for the card's own words say the mode.
 */
@Composable
fun ModeSign(c: Caution, onTap: (() -> Unit)?, modifier: Modifier = Modifier, size: Dp = ModeSize) {
    // What can be held reaches past the sign, into the card's own margin.
    Icon(modeIcon(c), modifier.tip(WordsFreedom.name(c), onTap = onTap).padding(4.dp), tint = modeTint(c), size = size)
}

/** The sign with its name beside it: where the mode is chosen, in the band and in the details, so that one learns it. */
@Composable
fun ModeNamed(c: Caution, name: String, modifier: Modifier = Modifier) = Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
    Icon(modeIcon(c), tint = modeTint(c), size = 18.dp)
    Text(name, style = Atlas.type.input, color = if (c == Caution.SkipAsking) Atlas.colors.stop else Atlas.colors.words)
}

private val ModeSize = 18.dp
