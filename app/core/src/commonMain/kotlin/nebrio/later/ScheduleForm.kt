package nebrio.later

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import nebrio.manage.Acted
import nebrio.manage.Press
import nebrio.manage.ScreenMind
import nebrio.manage.ServerLink
import nebrio.manage.WordsCommon
import nebrio.manage.YesKeeper
import nebrio.manage.YesQuestion
import nebrio.manage.act
import nebrio.manage.local
import nebrio.manage.picture
import nebrio.manage.press
import nebrio.manage.viewOrNull
import nebrio.model.common.AgentKind
import nebrio.model.common.LocalAt
import nebrio.model.common.Refusal
import nebrio.model.common.ServerKey
import nebrio.model.connection.ServerView
import nebrio.model.schedules.Schedule
import nebrio.model.schedules.ScheduleWhat
import nebrio.model.schedules.ScheduleWhen
import nebrio.model.sessions.AttachmentRef
import nebrio.model.wire.PutSchedule
import nebrio.platform.Ticker
import nebrio.talk.Offer
import nebrio.talk.Visible
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId

enum class Occasion { Once, LimitLifts, Daily, Weekdays, ChosenDays }
@Immutable data class WhenChoice(val kind: Occasion, val label: String, val chosen: Boolean)
@Immutable data class DayChoice(val day: Int, val label: String, val chosen: Boolean)
/**
 * The form. [date] and [time] are as chosen; for [Occasion.Once] they are the phone's own, otherwise [time] is the server's
 * ([zoneNote] names its zone). [next]/[nextForYou]: when it would first go.
 */
@Immutable data class ScheduleFormPicture(val title: String, val serverName: String, val what: String, val where: String, val text: String, val textLabel: String, val files: List<String>,
    val kinds: List<WhenChoice>, val kind: Occasion, val date: LocalDate?, val time: String, val days: List<DayChoice>, val zoneNote: String?, val next: String?, val nextForYou: String?,
    val save: Offer, val saveLabel: String, val press: Press, val question: YesQuestion?, val takeNew: String?, val saved: Boolean, val spoken: String,
    /** What was chosen for a session that starts later, each in words ([StartChoices]); empty: a message. All of it is sent, and all of it is drawn. */ val choices: List<String> = emptyList(),
    /** What a refusal was about, and what helps; gone with the next change. */ val wrongAt: nebrio.isolated.FormField? = null, val wayOut: WayOut? = null)

/**
 * Sets something to go later, or changes it. Its [scheduleId] is made when the form opens, so a repeat after an
 * answer that never came is the same one (never two). The yeses the server asks for (an isolated start, its home network, each
 * write folder) come one after the other here, now, never at night; changing anything asks them again.
 */
class ScheduleForm internal constructor(private val link: ServerLink, val server: ServerKey, what: ScheduleWhat, existing: Schedule?, val scheduleId: String,
    private val ticker: Ticker, private val phone: ZoneId, parent: CoroutineScope, private val ways: OpensWayOut = OpensWayOut { _, _, _ -> }, private val saved: (Schedule) -> Unit = {}) : ScreenMind(parent) {
    private data class S(val what: ScheduleWhat, val kind: Occasion = Occasion.Once, val date: LocalDate? = null, val time: String = "", val days: Set<Int> = emptySet(),
        val basedOn: String? = null, val paused: Boolean? = null, val press: Press = Press.Ready, val stale: Boolean = false, val saved: Boolean = false, val edit: Long = 0, val wrongAt: nebrio.isolated.FormField? = null, val wayOut: WayOut? = null,
        /** Why it can't be set as it is, whatever is tried again: until something is changed. */ val never: String? = null,
        /** One that was set for an instant and left alone keeps it to the millisecond. */
        val instant: Long? = null)

    private val view = link.viewOrNull(server)
    private val yes = YesKeeper()
    private val st = MutableStateFlow(existing?.let(::from)?.copy(what = what) ?: S(what)) // [what] may be the changed one, from the sheet
    val picture: StateFlow<ScheduleFormPicture> = scope.picture(view, st, yes.question, ticker.now) { v, s, q, now -> draw(v, s, q, now) }

    private fun from(s: Schedule): S {
        val b = S(s.what, basedOn = s.revision, paused = s.paused)
        return when (val w = s.`when`) {
            is ScheduleWhen.AtTime -> java.time.Instant.ofEpochMilli(view.value?.local(w.at) ?: w.at).atZone(phone).let { z -> b.copy(kind = Occasion.Once, date = z.toLocalDate(), time = "%02d:%02d".format(java.util.Locale.ROOT, z.hour, z.minute), instant = w.at) }
            is ScheduleWhen.LimitLifts -> b.copy(kind = Occasion.LimitLifts)
            is ScheduleWhen.Daily -> b.copy(kind = Occasion.Daily, time = w.time)
            is ScheduleWhen.Weekdays -> b.copy(kind = Occasion.Weekdays, time = w.time)
            is ScheduleWhen.Days -> b.copy(kind = Occasion.ChosenDays, time = w.time, days = w.days.toSet())
            is ScheduleWhen.Unrecognised -> b
        }
    }

    private fun agent(s: S, v: ServerView?): AgentKind? = when (val w = s.what) { is ScheduleWhat.Start -> w.agent; is ScheduleWhat.Message -> v?.picture?.sessions?.get(w.sessionId)?.agent; else -> null }

    /** The moment(s) chosen, or why there is none yet. */
    private fun whenOf(s: S, v: ServerView?, now: LocalAt): Pair<ScheduleWhen?, String?> {
        val t = ServerTimes.timeOfDay(s.time)
        return when (s.kind) {
            Occasion.LimitLifts -> agent(s, v)?.let { ScheduleWhen.LimitLifts(it) to null } ?: (null to WordsLater.sessionUnknown)
            Occasion.Once -> {
                if (s.date == null || t == null) return null to WordsLater.noDate
                val local = ServerTimes.moment(s.date, LocalTime.parse(t), phone).toInstant().toEpochMilli()
                if (s.instant == null && local <= now) null to WordsLater.past else ScheduleWhen.AtTime(s.instant ?: (local + (v?.picture?.clock?.millis ?: 0L))) to null
            }
            Occasion.Daily -> if (t == null) null to WordsLater.noTime else ScheduleWhen.Daily(t) to null
            Occasion.Weekdays -> if (t == null) null to WordsLater.noTime else ScheduleWhen.Weekdays(t) to null
            Occasion.ChosenDays -> if (s.days.isEmpty()) null to WordsLater.noDays else if (t == null) null to WordsLater.noTime else ScheduleWhen.Days(s.days.sorted(), t) to null
        }
    }

    private fun text(w: ScheduleWhat) = when (w) { is ScheduleWhat.Message -> w.text; is ScheduleWhat.Start -> w.firstText; else -> "" }

    private fun blocked(s: S, v: ServerView?, now: LocalAt): String? {
        if (v == null) return WordsCommon.forgotten()
        if (!v.live) return WordsCommon.notConnected(v.name)
        val w = s.what
        if (w is ScheduleWhat.Unrecognised || (w as? ScheduleWhat.Start)?.sealed?.notAllKnown == true) return WordsLater.unknownKind
        if (w is ScheduleWhat.Message && w.text.isBlank() && w.attachments.isEmpty()) return WordsLater.noText
        if (w is ScheduleWhat.Start && w.caution == nebrio.model.accounts.Caution.SkipAsking && w.sealed == null) return WordsLater.neverAsks
        if (s.stale) return WordsLater.stale
        s.never?.let { return it }
        return whenOf(s, v, now).second
    }

    private fun draw(v: ServerView?, s: S, q: YesQuestion?, now: LocalAt): ScheduleFormPicture {
        val zoneName = v?.picture?.facts?.timeZone; val zone = ServerTimes.zone(zoneName)
        val w = s.what
        val (whenNow, _) = whenOf(s, v, now)
        val serverNow = now + (v?.picture?.clock?.millis ?: 0L)
        val (next, forYou) = whenNow?.let { ServerTimes.next(it, serverNow, zone) }?.let { at -> ServerTimes.words(v?.local(at) ?: at, now, zone, zoneName, phone) } ?: (null to null)
        val repeats = s.kind == Occasion.Daily || s.kind == Occasion.Weekdays || s.kind == Occasion.ChosenDays
        val block = blocked(s, v, now)
        val title = if (s.basedOn != null) WordsLater.changeTitle else if (w is ScheduleWhat.Start) WordsLater.startTitle else WordsLater.setTitle
        val files = when (w) { is ScheduleWhat.Message -> w.attachments; is ScheduleWhat.Start -> w.firstAttachments; else -> emptyList() }
            .map { a -> Visible.line(when (a) { is AttachmentRef.Upload -> a.name; is AttachmentRef.ServerFile -> a.name; is AttachmentRef.Unrecognised -> WordsLater.unknownWhat }) }
        val where = when (w) {
            is ScheduleWhat.Message -> v?.picture?.sessions?.get(w.sessionId)?.let { WordsLater.inSession(it.name.text) } ?: WordsLater.sessionUnknown
            is ScheduleWhat.Start -> WordsLater.startsIn(Visible.line(w.folder), WordsCommon.agent(w.agent)); else -> ""
        }
        val choices = (w as? ScheduleWhat.Start)?.let { StartChoices.words(it, v?.picture) }.orEmpty()
        return ScheduleFormPicture(title, v?.name ?: WordsCommon.theServer, when (w) { is ScheduleWhat.Message -> WordsLater.message; is ScheduleWhat.Start -> WordsLater.start; else -> WordsLater.unknownWhat }, where,
            text(w), WordsLater.textLabel, files, Occasion.entries.map { WhenChoice(it, label(it), it == s.kind) }, s.kind, s.date, s.time, (1..7).map { DayChoice(it, WordsLater.day(it), it in s.days) },
            if (!repeats) null else if (zone == null) WordsLater.zoneUnknown else WordsLater.zone(zoneName!!), next, forYou,
            if (s.press.busy) Offer(false, null) else if (block != null) Offer.no(block) else Offer.Yes, WordsLater.save, s.press, q, if (s.stale) WordsLater.takeNew else null, s.saved,
            WordsCommon.sentences(title, where, whenNow?.let { WordsLater.often(it, next) }, forYou, *choices.toTypedArray()), choices, s.wrongAt, s.wayOut)
    }

    private fun label(k: Occasion) = when (k) { Occasion.Once -> WordsLater.once; Occasion.LimitLifts -> WordsLater.limitLifts; Occasion.Daily -> WordsLater.daily; Occasion.Weekdays -> WordsLater.weekdays; Occasion.ChosenDays -> WordsLater.chosenDays }

    /** Anything changed: an open question was about something else now, so it goes. */
    private fun edit(f: (S) -> S) { st.update { f(it).copy(edit = it.edit + 1, press = if (it.press.busy) it.press else Press.Ready, wrongAt = null, wayOut = null, never = null) }; yes.no() }
    fun type(text: String) = edit { s -> s.copy(what = when (val w = s.what) { is ScheduleWhat.Message -> w.copy(text = text); is ScheduleWhat.Start -> w.copy(firstText = text); else -> w }) }
    fun removeFile(index: Int) = edit { s -> s.copy(what = when (val w = s.what) { is ScheduleWhat.Message -> w.copy(attachments = w.attachments.filterIndexed { i, _ -> i != index })
        is ScheduleWhat.Start -> w.copy(firstAttachments = w.firstAttachments.filterIndexed { i, _ -> i != index }); else -> w }) }
    fun kind(k: Occasion) = edit { it.copy(kind = k, instant = null) }
    fun date(d: LocalDate) = edit { it.copy(date = d, instant = null) }
    fun time(t: String) = edit { it.copy(time = t, instant = null) }
    fun day(d: Int, on: Boolean) { if (d in 1..7) edit { it.copy(days = if (on) it.days + d else it.days - d) } }

    /** What helps against the last refusal: the agent's providers, or its own questions. */
    fun wayOut() { val a = (st.value.what as? ScheduleWhat.Start)?.agent ?: return; st.value.wayOut?.let { ways.open(it, server, a) } }
    fun save() = put(emptyList())
    fun yes() { scope.launch { yes.yes() } }
    fun no() = yes.no()

    private fun put(confirmed: List<String>) {
        val v = view.value; val now = ticker.now.value
        var go: S? = null
        st.update { s -> if (s.press.busy || blocked(s, v, now) != null) { go = null; s } else { go = s; s.copy(press = Press.OnItsWay, wrongAt = null, wayOut = null) } }
        val s = go ?: return
        val w = whenOf(s, v, now).first ?: return
        scope.launch {
            val a = link.act(server, confirmed, untilKnown = true) { id, c -> PutSchedule(id, scheduleId, s.what, w, s.basedOn, s.paused, c) }
            val name = view.value?.name ?: WordsCommon.theServer
            // Changed while the answer came: the question or the "Set." would be about something no longer on the form.
            val same = st.value.edit == s.edit
            when (a) {
                is Acted.Ok -> { st.update { it.copy(basedOn = a.value.schedule.revision, paused = a.value.schedule.paused, press = if (same) Press.Done(WordsLater.wasSet) else Press.Ready, saved = same) }; if (same) saved(a.value.schedule) }
                is Acted.NeedsYes -> { st.update { it.copy(press = Press.Ready) }; if (same) yes.ask(a.confirmation, WordsLater.question, WordsLater.yes) { more -> put(confirmed + more) } }
                is Acted.Refused -> st.update { it.copy(press = Press.Refused(WordsLater.refusal(a.refusal, name), a.refusal.offersRetry), stale = a.refusal.cause == Refusal.Cause.Stale,
                    wrongAt = nebrio.isolated.FormField.of(a.refusal.field).takeIf { same }, wayOut = WayOut.of(a.refusal).takeIf { same }, never = if (same && a.refusal.cause == Refusal.Cause.MachineCannot) WordsLater.refusal(a.refusal, name) else null) }
                else -> st.update { it.copy(press = a.press(name, WordsLater.wasSet)) }
            }
        }
    }

    /** After "changed elsewhere": the form as the server has it now; what was typed here goes. */
    fun takeNew() { val now = view.value?.picture?.schedules?.firstOrNull { it.id == scheduleId } ?: return; edit { from(now).copy(edit = it.edit) } }
}
