package nebrio.screens.manage

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import atlas.Atlas
import atlas.AtlasIcon
import atlas.ButtonKind
import atlas.LinkRow
import atlas.Note
import atlas.NoteKind
import atlas.Panel
import atlas.HowFarLine
import atlas.Section
import atlas.Text
import nebrio.screens.parts.Buttons
import nebrio.screens.parts.PressNote
import nebrio.screens.parts.Quiet
import nebrio.screens.parts.asLine
import nebrio.screens.talk.ListenerChoices
import nebrio.sealing.WordsSealing
import nebrio.speaking.ServerSpeechPicture
import nebrio.speaking.SpeechSettingsPicture
import nebrio.speaking.WordsSpeaking

object SpeechTags { fun attempt(key: String) = "speech-try-$key"; const val fetch = "speech-fetch"; fun hold(h: nebrio.model.device.HoldSend) = "speech-hold-${h.name}" }

/** Who listens on this device and where the sound goes for each; whether each paired server can; then trying each. */
@Composable
internal fun SpeakingPage(p: SpeechSettingsPicture, does: SpeakingSetDoes, host: ManageNav, place: Place) {
    PageFrame(p.title, onBack = host::leave, state = host.list(place)) {
        item("who") {
            Section(WordsSpeaking.ask, subtitle = WordsSpeaking.askSays) {
                ListenerChoices(p.choices) { does.choose(it) }
            }
        }
        item("hold") {
            Section(p.holdTitle, subtitle = p.holdSays) {
                atlas.ChoiceGroup { for (h in p.hold) atlas.OneOfRow(h.label, h.chosen, { does.chooseHold(h.does) }, Modifier.testTag(SpeechTags.hold(h.does)), subtitle = h.says) }
            }
        }
        if (p.servers.isNotEmpty()) item("servers") {
            Section(WordsSpeaking.whichListen) {
                p.servers.forEach { s -> LinkRow(s.serverName, { host.go(Place.ServerSpeech(s.server)) }, subtitle = s.says, icon = AtlasIcon.Computer, iconTint = if (s.can) Atlas.colors.go else Atlas.colors.quiet) }
            }
        }
        item("test") { Section(p.testTitle, subtitle = p.testSays) { Panel { Text(p.sentence, style = Atlas.type.title) } } }
        items(p.tests, key = { "t:" + it.key }) { t ->
            Panel {
                Text(t.label, style = Atlas.type.strong)
                OfferButton(if (t.listening) WordsSpeaking.stop else WordsSpeaking.speak, if (t.listening) nebrio.talk.Offer(true, null) else t.attempt, { does.tryOne(t) },
                    Modifier.fillMaxWidth().testTag(SpeechTags.attempt(t.key)), icon = if (t.listening) AtlasIcon.Stop else AtlasIcon.Mic)
                if (!t.listening) Whys(t.attempt)
                t.heard?.takeIf { it.isNotEmpty() }?.let { Text(it) }
                t.result?.let { Quiet(asLine(it)) }
            }
        }
    }
}

/** One server's recogniser: whether it listens, fetching its own, taking it away. */
@Composable
internal fun ServerSpeechPage(p: ServerSpeechPicture, does: ServerSpeechDoes, host: ManageNav, place: Place.ServerSpeech) {
    PageFrame(p.title, onBack = host::leave, state = host.list(place)) {
        p.state?.let { item("state") { Note(NoteKind.Warning, it) } }
        item("speech") {
            Panel {
                Text(p.says, color = if (p.listens) Atlas.colors.go else Atlas.colors.words)
                p.why?.let { Quiet(it) }
                p.progress?.let { HowFarLine(it.toDouble(), spoken = p.says) }
                Buttons {
                    OfferButton(p.fetchLabel, p.fetch, does::fetch, Modifier.testTag(SpeechTags.fetch), kind = ButtonKind.Main, icon = AtlasIcon.Download)
                    OfferButton(WordsSpeaking.stop, p.stop, does::stop, icon = AtlasIcon.Stop)
                    OfferButton(WordsSealing.lookOnceMore, p.check, does::check, busy = p.press.busy)
                    OfferButton(p.removeLabel, p.remove, does::remove, kind = ButtonKind.Danger, icon = AtlasIcon.Trash)
                }
                p.credit?.let { Quiet(it) }
                if (p.state == null) Whys(p.fetch, p.check, p.remove)
                PressNote(p.press)
            }
        }
    }
    YesDialog(p.question.takeIf { host.onTop(place) }, does::yes, does::no)
}
