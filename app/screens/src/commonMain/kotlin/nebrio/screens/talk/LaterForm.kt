package nebrio.screens.talk

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.Chips
import atlas.FootedColumn
import atlas.InputKind
import atlas.PickButton
import atlas.PickPairs
import atlas.Segments
import atlas.Sheet
import atlas.Text
import atlas.TextInput
import java.time.LocalDate
import nebrio.isolated.FormField
import nebrio.later.ScheduleFormPicture
import nebrio.later.Occasion
import nebrio.later.WordsLater
import nebrio.manage.Press
import nebrio.screens.parts.LabelValue
import nebrio.screens.parts.PressNote
import nebrio.screens.parts.Question
import nebrio.screens.parts.Said
import nebrio.screens.parts.SheetTitle
import nebrio.talk.WordsTalkFrame
import nebrio.words.WordsScreens

/** What the form for later can do (the core's ScheduleForm, by the same names); the days are said by the joint's clock. */
interface LaterFormDoes {
    fun close() {}
    fun type(text: String) {}
    fun removeFile(index: Int) {}
    fun kind(k: Occasion) {}
    fun date(d: LocalDate) {}
    fun time(t: String) {}
    fun day(d: Int, on: Boolean) {}
    fun save() {}
    fun yes() {}
    fun no() {}
    fun takeNew() {}
    /** What helps after a refusal: the agent's providers or its own questions. */
    fun wayOut() {}
    fun today(): LocalDate = LocalDate.EPOCH
    fun dayLabel(d: LocalDate): String = d.toString()
}

object LaterTags {
    const val text = "later-text"
    const val date = "later-date"
    const val time = "later-time"
    const val dates = "later-dates"
    const val hours = "later-hours"
    const val minutes = "later-minutes"
    const val save = "later-save"
    const val takeNew = "later-take-new"
    const val kinds = "later-kinds"
    const val wayOut = "later-way-out"
    const val wrong = "later-wrong"
}

private enum class LaterSub { Date, Time }

/**
 * A message or a start set for later: what goes, when (once, when the limit lifts, every day, on weekdays, on
 * chosen days), the server's times and the person's own beside each other, and setting it. Whatever the start would ask
 * is asked now, one question after another; no sets nothing. The words stay when anything fails.
 */
@Composable
fun LaterFormSheet(p: ScheduleFormPicture?, does: LaterFormDoes) {
    val c = Atlas.colors
    val t = Atlas.type
    val typed = remember { Typed() }
    var sub by remember { mutableStateOf<LaterSub?>(null) }
    LaunchedEffect(p?.text) { p?.let { typed.core(it.text) } }
    LaunchedEffect(p == null) { if (p == null) sub = null }
    val room = sheetRoom()
    Sheet(p != null, { does.close() }, title = p?.title, wide = true) {
        if (p == null) return@Sheet
        FootedColumn(room, body = {
            Column(Modifier.semantics(mergeDescendants = true) { contentDescription = p.spoken }) {
                SheetTitle(p.title)
                // A refusal about the folder marks the line that names it.
                Text(listOf(p.what, p.where).filter { it.isNotBlank() }.joinToString(" · "), style = t.strong, color = if (p.wrongAt == FormField.Folder) c.stop else c.words)
                Text(p.serverName, color = c.second)
            }
            if (p.choices.isNotEmpty()) Column(verticalArrangement = Arrangement.spacedBy(2.dp)) { for (x in p.choices) Text(x, color = c.second) }
            // Any other field a refusal was about is one of the form behind this one, so it is named here.
            p.wrongAt?.takeIf { it != FormField.Folder }?.let(WordsScreens.Isolated::field)?.let { Text(it, Modifier.testTag(LaterTags.wrong), style = t.strong, color = c.stop) }
            TextInput(typed.text, { typed.typed(it); does.type(it) }, Modifier.testTag(LaterTags.text).tabLeaves(), label = p.textLabel, kind = InputKind.Lines(2, 6))
            p.files.forEachIndexed { i, f -> RemovableRow(f, path = false) { does.removeFile(i) } }
            Text(WordsLater.when_, style = t.strong, heading = true)
            Segments(p.kinds.map { it.label }, p.kinds.indexOfFirst { it.chosen }.takeIf { it >= 0 }, { does.kind(p.kinds[it].kind) }, Modifier.testTag(LaterTags.kinds))
            if (p.kind == Occasion.ChosenDays) Chips(p.days.map { it.label }, p.days.indices.filter { p.days[it].chosen }.toSet(), { does.day(p.days[it].day, !p.days[it].chosen) }, least = atlas.Metrics.dayLeast)
            if (p.kind != Occasion.LimitLifts) PickPairs {
                if (p.kind == Occasion.Once) PickButton(p.date?.let(does::dayLabel) ?: WordsLater.dayLabel, { sub = LaterSub.Date }, Modifier.testTag(LaterTags.date), icon = AtlasIcon.Calendar,
                    spoken = p.date?.let { WordsTalkFrame.pickSpoken(WordsLater.dayLabel, does.dayLabel(it)) } ?: WordsLater.dayLabel)
                PickButton(p.time.ifBlank { WordsLater.timeLabel }, { sub = LaterSub.Time }, Modifier.testTag(LaterTags.time), icon = AtlasIcon.Clock, spoken = if (p.time.isBlank()) WordsLater.timeLabel else WordsTalkFrame.pickSpoken(WordsLater.timeLabel, p.time))
            }
            p.zoneNote?.let { Text(it, color = c.quiet) }
            if (p.next != null) Said {
                Column {
                    LabelValue(WordsLater.next, p.next!!, valueColor = c.go)
                    p.nextForYou?.let { Text(WordsLater.yourTime(it), color = c.second) }
                }
            }
        }, foot = {
            if (p.takeNew != null) Button(p.takeNew!!, { typed.outside(); does.takeNew() }, Modifier.fillMaxWidth().testTag(LaterTags.takeNew), icon = AtlasIcon.Restart)
            // A press that was refused says why; a form that can't be set yet says that, never both of the same.
            PressNote(p.press, onRetry = if (p.save.can) ({ does.save() }) else null)
            p.wayOut?.let { Button(WordsLater.wayOut(it), { does.wayOut() }, Modifier.fillMaxWidth().testTag(LaterTags.wayOut)) }
            p.save.why?.takeIf { atlas.notAgain(it, (p.press as? Press.Refused)?.says) != null }?.let { Text(it, color = c.second) }
            Button(p.saveLabel, { does.save() }, Modifier.fillMaxWidth().testTag(LaterTags.save), kind = ButtonKind.Main, enabled = p.save.can, busy = p.press == Press.OnItsWay)
        })
    }
    DateSheet(p, does, sub == LaterSub.Date) { sub = null }
    HourSheet(p, does, sub == LaterSub.Time) { sub = null }
    val q = p?.question
    Question(q != null, q?.title ?: "", q?.yes ?: "", q?.no ?: "", { does.yes() }, { does.no() }, body = q?.says, command = q?.command, warning = q?.warning)
}

/** Days ahead of today, and the one set before when it lies further. */
@Composable
private fun DateSheet(p: ScheduleFormPicture?, does: LaterFormDoes, visible: Boolean, onDone: () -> Unit) {
    Sheet(visible && p != null, onDone, title = WordsLater.dayLabel) {
        if (p == null) return@Sheet
        SheetTitle(WordsLater.dayLabel)
        val first = does.today()
        val days = remember(first, p.date) { ((0L until AheadDays).map(first::plusDays) + listOfNotNull(p.date)).distinct().sorted() }
        PickList(days.map(does::dayLabel), days.indexOf(p.date), Modifier.fillMaxWidth().testTag(LaterTags.dates)) { does.date(days[it]); onDone() }
    }
}

/** The hour and the minute side by side, as the box's own later sheet has them. */
@Composable
private fun HourSheet(p: ScheduleFormPicture?, does: LaterFormDoes, visible: Boolean, onDone: () -> Unit) {
    Sheet(visible && p != null, onDone, title = WordsLater.timeLabel) {
        if (p == null) return@Sheet
        SheetTitle(WordsLater.timeLabel)
        val hour = p.time.substringBefore(':', "").toIntOrNull()
        val minute = p.time.substringAfter(':', "").toIntOrNull()
        val minutes = remember(minute) { ((0 until 60 step MinuteStep).toList() + listOfNotNull(minute)).distinct().sorted() }
        fun two(n: Int) = n.toString().padStart(2, '0')
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            PickList((0..23).map(::two), hour ?: -1, Modifier.weight(1f).testTag(LaterTags.hours), at = hour ?: Morning) { does.time("${two(it)}:${two(minute ?: 0)}") }
            PickList(minutes.map(::two), minutes.indexOf(minute), Modifier.weight(1f).testTag(LaterTags.minutes)) { does.time("${two(hour ?: Morning)}:${two(minutes[it])}") }
        }
        Button(nebrio.home.WordsHomeFrame.iconClose, onDone, Modifier.fillMaxWidth(), kind = ButtonKind.Main, enabled = hour != null)
    }
}

/** A year, a leap one too: the same day next year can still be chosen. */
private const val AheadDays = 366L

/** Every fifth minute, as far apart as a clock's face marks them; a time set to the minute elsewhere stands among them. */
private const val MinuteStep = 5

/** Where the hours open while none is chosen, and the hour of a minute chosen first: what is put off is mostly put off to the next morning. */
private const val Morning = 9
