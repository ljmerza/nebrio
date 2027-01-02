package nebrio.screens.talk

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.isCtrlPressed
import androidx.compose.ui.input.key.isMetaPressed
import androidx.compose.ui.input.key.isShiftPressed
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.ChoiceGroup
import atlas.OneOfRow
import atlas.FillFlow
import atlas.HapticKind
import atlas.IconKey
import atlas.InputKind
import atlas.Mark
import atlas.Panel
import atlas.Sheet
import atlas.StateMark
import atlas.Text
import atlas.TextInput
import nebrio.model.speech.SpeechChoice
import nebrio.model.speech.Take
import nebrio.screens.parts.Said
import nebrio.screens.parts.SheetTitle
import nebrio.speaking.FieldPicture
import nebrio.speaking.ListenerChoice
import nebrio.speaking.SpeakingBox
import nebrio.speaking.TextPlace
import nebrio.speaking.WordsSpeaking

object SpeakTags {
    const val panel = "speak-panel"
    const val who = "speak-who"
    const val mic = "speak-mic"
    const val says = "speak-says"
    const val stop = "speak-stop"
    const val drop = "speak-drop"
    const val phone = "speak-language-phone"
    const val goOn = "speak-language-go-on"
    fun way(c: SpeechChoice) = "speak-way-${c.stored}"
}

/** What can be done about speaking, whichever box is spoken to (the core's Speaking, by the same names). */
interface SpeakingDoes {
    fun stop() {}
    fun drop() {}
    fun choose(c: SpeechChoice) {}
    fun choices(): List<ListenerChoice> = emptyList()
    fun closeQuestions() {}
    fun languagePhone() {}
    fun languageGoOn() {}
}

/** A box that is typed in and spoken into (the core's boxes, by the same names). */
interface WordsDoes {
    fun type(text: String) {}
    /** The box got the cursor: a computer that is to listen makes itself ready. */
    fun writing() {}
    fun cursor(place: TextPlace) {}
    /** The key that sends was held. */
    fun hold() {}
    /** A microphone key beside it was pressed. */
    fun speak() {}
    /** It was pressed, and nothing is written. */
    fun pressedEmpty() {}
    /** The box is gone from the screen: whoever speaks to it is heard to the end, and no further. */
    fun leave() {}
}

/** What a box shows: its own words, or while somebody speaks to it those the core puts in their place. */
internal fun SpeakingBox?.over(typed: String): String = this?.shown ?: typed

/** Whether holding the key that sends would be listened to now. */
internal val SpeakingBox?.canHold: Boolean get() = this != null && !speaking && mic.can

/** The grey words of an empty box: its own [words] and, where somebody could listen, that holding [key] speaks. That takes no room, and it is read before anything is pressed. */
internal fun SpeakingBox?.grey(words: String?, key: String): String? = if (canHold && this?.holdSpeaks == true) WordsSpeaking.orSpeak(words, key) else words

/** Where the cursor belongs in the words the core put into the box. */
internal val SpeakingBox?.placed: TextRange? get() = this?.cursor?.let { TextRange(it.start, it.end) }
internal fun WordsDoes.cursor(r: TextRange) = cursor(TextPlace(r.start, r.end))

/** Holding the key that sends, from a keyboard: Ctrl+Shift+Space, on a Mac ⌘⇧Space. */
internal fun Modifier.holdsByKey(hold: () -> Unit): Modifier = onPreviewKeyEvent { e ->
    val it = e.key == Key.Spacebar && e.isShiftPressed && (e.isCtrlPressed || e.isMetaPressed)
    if (it && e.type == KeyEventType.KeyDown) hold()
    it
}

/** Felt once when listening has begun after the key that sends was held: from then on the finger may go. */
@Composable
internal fun Knock(b: SpeakingBox?) {
    val haptics = Atlas.platform.haptics
    var felt by remember { mutableStateOf(b?.knock) }
    LaunchedEffect(b?.knock) { val k = b?.knock; if (k != null && k != felt) haptics.perform(HapticKind.LongPress); felt = k }
}

/**
 * A small box with everything speaking needs: its words, and over it who listens. [sends] is the name of the key under it that is held to speak,
 * and the empty box says so in its grey words; null: nothing is held there, a [MicKey] stands under it.
 */
@Composable
internal fun SpokenInput(f: FieldPicture, does: WordsDoes, speaking: SpeakingDoes, sends: String?, modifier: Modifier = Modifier, label: String? = null, placeholder: String? = null,
                         lines: InputKind.Lines = InputKind.Lines(), enabled: Boolean = true) {
    val typed = remember { Typed() }
    val b = f.speaking
    LaunchedEffect(f.text) { typed.core(f.text) }
    LaunchedEffect(b.speaking) { if (!b.speaking) { typed.outside(); typed.core(f.text) } }
    DisposableEffect(does) { onDispose { does.leave() } }
    Knock(b)
    SpeakPanel(b, speaking)
    val shown = b.over(typed.text)
    TextInput(shown, { typed.typed(it); does.type(it) }, modifier.onFocusChanged { if (it.hasFocus) does.writing() }.tabLeaves().holdsByKey { typed.outside(); if (sends == null) does.speak() else does.hold() },
        label = label, placeholder = if (enabled && sends != null) b.grey(placeholder, sends) else placeholder, kind = lines, enabled = enabled, guessed = b.guessed, cursor = b.placed, onCursor = { does.cursor(it) })
}

/** Whether a [MicKey] is there: where nobody could listen it isn't. */
internal val SpeakingBox.hasKey: Boolean get() = speaking || beginning || mic.can

/** The microphone beside a box: a press listens, and it is filled meanwhile; the next press ends it. The words go into the box, and nothing is sent. */
@Composable
internal fun MicKey(b: SpeakingBox, does: WordsDoes, speaking: SpeakingDoes) = IconKey(AtlasIcon.Mic, { if (b.speaking) speaking.stop() else does.speak() }, Modifier.testTag(SpeakTags.mic),
    label = if (b.speaking) WordsSpeaking.stop else WordsSpeaking.speak, lit = b.speaking, enabled = b.take?.state != Take.State.Finishing, fills = true)

/** Over the box while somebody speaks into it: who listens and how it stands, and the two ends there are; afterwards, what went otherwise. Nothing is ever sent from here. */
@Composable
internal fun SpeakPanel(b: SpeakingBox?, does: SpeakingDoes, modifier: Modifier = Modifier) {
    if (b == null) return
    val c = Atlas.colors
    var who by remember { mutableStateOf(false) }
    val take = b.take
    if (b.speaking) Panel(modifier.testTag(SpeakTags.panel)) {
        val finishing = take?.state == Take.State.Finishing
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            StateMark(if (finishing) Mark.Resting else Mark.Working, size = 16.dp, color = c.go, label = "")
            Column(Modifier.weight(1f).semantics(mergeDescendants = true) { contentDescription = b.spoken }, verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Said { Text(when (take?.state) { Take.State.Starting -> WordsSpeaking.starting; Take.State.Finishing -> WordsSpeaking.finishing; else -> WordsSpeaking.listening }, style = Atlas.type.strong, color = c.go) }
                b.listens?.let { Text(it, color = c.second) }
            }
            IconKey(AtlasIcon.Info, { who = true }, Modifier.testTag(SpeakTags.who), label = WordsSpeaking.ask, small = true, bare = true)
        }
        b.says?.let { SaidOfSpeaking(it) }
        FillFlow(Modifier.fillMaxWidth()) {
            Button(WordsSpeaking.drop, { does.drop() }, Modifier.testTag(SpeakTags.drop), kind = ButtonKind.Quiet)
            Button(b.label, { does.stop() }, Modifier.testTag(SpeakTags.stop), kind = ButtonKind.Main, enabled = !finishing)
        }
    } else b.says?.let { Row(modifier.fillMaxWidth()) { SaidOfSpeaking(it) } }
    val q = b.question
    Sheet(q != null, { does.closeQuestions() }, title = q?.title ?: WordsSpeaking.ask) {
        if (q == null) return@Sheet
        SheetTitle(q.title)
        Text(q.says, color = c.second)
        ListenerChoices(q.choices) { does.choose(it) }
    }
    // Looked at while it listens, or changed: from the next time on.
    Sheet(who, { who = false }, title = WordsSpeaking.ask) {
        SheetTitle(WordsSpeaking.ask)
        ListenerChoices(does.choices()) { does.choose(it); who = false }
    }
    val l = b.language
    Sheet(l != null, { does.closeQuestions() }, title = l?.says) {
        if (l == null) return@Sheet
        Text(l.says, style = Atlas.type.strong)
        if (l.phone.can) Button(l.phoneLabel, { does.languagePhone() }, Modifier.fillMaxWidth().testTag(SpeakTags.phone), kind = ButtonKind.Main)
        Button(l.goOnLabel, { does.languageGoOn() }, Modifier.fillMaxWidth().testTag(SpeakTags.goOn))
        Button(nebrio.home.WordsPairing.cancel, { does.closeQuestions() }, Modifier.fillMaxWidth(), kind = ButtonKind.Quiet)
    }
}

@Composable
private fun SaidOfSpeaking(says: String) = Said(Modifier.testTag(SpeakTags.says)) { Text(says, color = Atlas.colors.yoursNow) }

/** Every listener with where the sound goes; one that can't be had says why. The settings draw it too. */
@Composable
fun ListenerChoices(choices: List<ListenerChoice>, onChoose: (SpeechChoice) -> Unit) = ChoiceGroup {
    for (w in choices) OneOfRow(w.label, w.chosen, { onChoose(w.choice) }, Modifier.testTag(SpeakTags.way(w.choice)), enabled = w.offer.can, subtitle = listOfNotNull(w.goes, w.offer.why).joinToString(" "))
}
