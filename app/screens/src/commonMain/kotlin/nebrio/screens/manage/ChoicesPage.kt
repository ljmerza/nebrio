package nebrio.screens.manage

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import atlas.Atlas
import atlas.Button
import atlas.ChoiceGroup
import atlas.OneOfRow
import atlas.Code
import atlas.CodeKind
import atlas.Metrics
import atlas.MovableRow
import atlas.Section
import atlas.Segments
import atlas.SwitchRow
import atlas.Text
import nebrio.manage.ChoicesPicture
import nebrio.manage.WordsChoices
import nebrio.screens.parts.Quiet

/**
 * The person's own choices (the core's ChoicesScreen), each taking effect at once on every screen: the size of text,
 * the font of words (code keeps its own), what Enter does, what the line at the top of a session shows and in which
 * order (each shown part moved by dragging it, by Alt with Up or Down, or by its arrows), and on a desktop, everything
 * larger or smaller with the keys that do the same.
 */
@Composable
internal fun ChoicesPage(p: ChoicesPicture, mind: ChoicesDoes, host: ManageNav, scaling: nebrio.manage.DesktopChoices? = null) {
    PageFrame(p.title, Modifier.semantics { contentDescription = p.spoken }, onBack = host::leave, state = host.list(Place.Choices)) {
        // What each group is for stands above it, in the core's words.
        item("size") {
            Section(WordsChoices.headingTextSize) {
                Segments(p.textSizes.map { it.label }, p.textSizes.indexOfFirst { it.chosen }.takeIf { it >= 0 },
                    { mind.textSize(p.textSizes[it].value) }, Modifier.testTag("choices:size"))
            }
        }
        item("font") {
            Section(WordsChoices.headingFont) {
                Segments(p.fonts.map { it.label }, p.fonts.indexOfFirst { it.chosen }.takeIf { it >= 0 },
                    { mind.font(p.fonts[it].value) }, Modifier.testTag("choices:font"))
                Quiet(p.codeNote)
            }
        }
        item("enter") {
            Section(WordsChoices.headingEnter) {
                ChoiceGroup(Modifier.testTag("choices:enter")) { p.enter.forEach { o -> OneOfRow(o.label, o.chosen, { mind.enter(o.value) }) } }
                Quiet(p.enterNote)
            }
        }
        item("band") {
            Section(WordsChoices.headingBand, Modifier.testTag("choices:band"), subtitle = p.bandNote) {
                Column {
                    // The shown ones in their order can be moved; the rest are only switched on (they go last).
                    p.band.forEach { b ->
                        key(b.part) {
                            if (b.shown) MovableRow(b.canEarlier, b.canLater, { earlier -> mind.moveInBand(b.part, earlier) }, Modifier.testTag("band:" + b.part.name)) {
                                SwitchRow(b.label, true, { on -> mind.showInBand(b.part, on) }, Modifier.weight(1f).semantics { contentDescription = b.spoken })
                            }
                            else SwitchRow(b.label, false, { on -> mind.showInBand(b.part, on) },
                                Modifier.testTag("band:" + b.part.name).padding(start = Atlas.target).semantics { contentDescription = b.spoken })
                        }
                    }
                }
                Button(WordsChoices.bandDefault, mind::resetBand)
            }
        }
        scaling?.let { d ->
            item("desktop") {
                Section(WordsChoices.headingDesktop, Modifier.testTag("choices:desktop")) {
                    // The three presses, each with the keys that do the same beside it (the first three of the core's
                    // shortcuts, in its order); the number keys follow, said once each.
                    Text(d.scale, style = Atlas.type.heading, modifier = Modifier.testTag("choices:scale"))
                    val presses = listOf(WordsChoices.larger to (mind::larger to d.larger), WordsChoices.smaller to (mind::smaller to d.smaller), WordsChoices.ownSize to (mind::actualSize to d.actualSize))
                    presses.forEachIndexed { i, (label, press) -> d.shortcuts.getOrNull(i)?.let { sc ->
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(Metrics.factGap)) {
                            Button(label, press.first, enabled = press.second)
                            Code(sc.keys, CodeKind.Keys, color = Atlas.colors.second)
                        }
                    } }
                    d.shortcuts.drop(3).forEach { sc ->
                        Row(Modifier.fillMaxWidth().semantics(mergeDescendants = true) { }, horizontalArrangement = Arrangement.spacedBy(Metrics.factGap)) {
                            Code(sc.keys, CodeKind.Keys, color = Atlas.colors.second)
                            Text(sc.does, Modifier.weight(1f))
                        }
                    }
                }
            }
        }
    }
}
