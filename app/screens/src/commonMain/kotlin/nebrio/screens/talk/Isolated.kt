package nebrio.screens.talk

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.Code
import atlas.CodeKind
import atlas.Meter
import atlas.Note
import atlas.NoteKind
import atlas.QuoteBar
import atlas.Section
import atlas.Text
import nebrio.screens.parts.Answers
import nebrio.isolated.AnsweredLine
import nebrio.isolated.AsHelperPicture
import nebrio.isolated.IsolatedPicture
import nebrio.isolated.LeftPicture
import nebrio.isolated.PlaceLine
import nebrio.isolated.PlacesPicture
import nebrio.isolated.SessionRoom
import nebrio.isolated.WordsIsolated
import nebrio.screens.parts.PressNote
import nebrio.screens.parts.asLine
import nebrio.screens.parts.drawn
import nebrio.talk.Offer
import nebrio.talk.WordsTalkFrame

object IsolatedTags {
    const val reach = "isolated-reach"
    const val reached = "isolated-reached"
    const val moreTime = "isolated-more-time"
    const val ends = "isolated-ends"
    const val patch = "isolated-patch"
    const val left = "isolated-left"
    const val alone = "isolated-alone"
    const val asHelper = "isolated-in-place"
    const val keep = "isolated-keep"
    const val stop = "isolated-stop"
    const val failure = "isolated-failure"
    const val pickUpSaid = "isolated-pick-up-said"
    const val room = "isolated-room"
    fun moreRoom(label: String) = "isolated-more-room-$label"
}

/**
 * What an isolated session has to say of itself now: whose sub-agent it stands for, why it broke off and resuming it, how it ends and more time for it, and what it left. [pickUp]: going on with one that has ended ([onPickUp]), and what became of the press. Every name of a place is the session's own word: plain text, never a link (TS-49).
 */
@Composable
internal fun IsolatedNow(p: IsolatedPicture, does: IsolatedDoes, pickUp: Offer, pickUpPress: nebrio.talk.Press, onPickUp: () -> Unit) {
    if (p.words == null) return
    p.asHelper?.let { InPlacePart(it, does) }
    p.failure?.let { FailurePart(it, pickUp, pickUpPress, onPickUp) }
    EndPart(p, does)
    p.left?.let { LeftPart(it, does) }
}

/** What it takes of the computer: with the session itself. */
@Composable
internal fun IsolatedRoom(p: IsolatedPicture, does: IsolatedDoes, ui: PaneState) { if (p.words != null) p.room?.let { RoomPart(it, does, ui) } }

/** What it may reach, reached and tried, and what was answered without anybody: with what it may do. */
@Composable
internal fun IsolatedReach(p: IsolatedPicture, ui: PaneState) {
    if (p.words == null) return
    ReachPart(p, ui)
    listOfNotNull(p.reached, p.tried.takeIf { p.reached == null }).forEach { PlacesPart(it, ui) }
    if (p.answeredAlone.isNotEmpty()) Section(WordsIsolated.aloneTitle, Modifier.testTag(IsolatedTags.alone)) { for (a in p.answeredAlone) AloneRow(a) }
}

/**
 * Whose helper it stands for: who asked for what (the agent's own words, drawn as its), for whom it runs, and what was
 * handed back. While nobody waits any more, keeping it and stopping it stand right under the words that say when it ends.
 */
@Composable
private fun InPlacePart(i: AsHelperPicture, does: IsolatedDoes) {
    val c = Atlas.colors
    Section(i.title, Modifier.testTag(IsolatedTags.asHelper)) {
        Text(i.asker)
        QuoteBar { Text(WordsTalkFrame.shown(i.askedAs), style = Atlas.type.strong) }
        i.helperType?.let { Text(it, color = c.second) }
        i.runsFor?.let { Text(it, color = if (i.keep.drawn || i.stop.drawn) c.yoursNow else c.words) }
        Answers(no = if (!i.stop.drawn && !i.stopPress.busy) null else ({ Button(i.stopLabel, { does.stop() }, Modifier.fillMaxWidth().testTag(IsolatedTags.stop), kind = ButtonKind.Danger, enabled = i.stop.can, busy = i.stopPress.busy) }),
            yes = if (!i.keep.drawn && !i.keepPress.busy) null else ({ Button(i.keepLabel, { does.keepRunning() }, Modifier.fillMaxWidth().testTag(IsolatedTags.keep), kind = ButtonKind.Main, enabled = i.keep.can, busy = i.keepPress.busy) }))
        listOfNotNull(i.keep.why, i.stop.why).distinct().forEach { Text(it, color = c.second) }
        PressNote(i.keepPress)
        PressNote(i.stopPress)
        // Only what came to its end by itself looks done (TS-127).
        i.given?.let { Text(it, color = if (i.done) c.go else c.yoursNow) }
        i.givenAt?.let { Text(it, color = c.quiet) }
        i.beside?.let { Text(it, color = c.yoursNow) }
    }
}

/** Why it broke off, in the words that came with it, and going on with it; what became of that press stands right under it. */
@Composable
private fun FailurePart(says: nebrio.model.common.ShortText, pickUp: Offer, press: nebrio.talk.Press, onPickUp: () -> Unit) {
    Note(NoteKind.Error, WordsTalkFrame.shown(says), Modifier.testTag(IsolatedTags.failure), action = if (pickUp.can) WordsTalkFrame.pickUp else null, onAction = onPickUp)
    PressNote(press, Modifier.testTag(IsolatedTags.pickUpSaid))
}

/** The end that is coming, or why it ended; and more time while there is any left to give. */
@Composable
private fun EndPart(p: IsolatedPicture, does: IsolatedDoes) {
    val c = Atlas.colors
    val w = p.words ?: return
    Column(Modifier.fillMaxWidth().testTag(IsolatedTags.ends), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        p.cameToEnd?.let { Text(it) }
        // One that has ended isn't about to: its last end, passed by now, would read "Ends now" for good.
        if (p.cameToEnd == null) listOfNotNull(w.finishes, w.ends.takeIf { p.asHelper?.nobodyWaits != true }).forEach { Text(asLine(it), color = c.yoursNow) }
        if (p.cameToEnd == null && w.finishes == null) p.finish?.let { Text(asLine(it), color = c.second) }
        if (p.more.can || p.morePress.busy) Button(p.moreLabel, { does.moreTime() }, Modifier.fillMaxWidth().testTag(IsolatedTags.moreTime), icon = AtlasIcon.Clock, enabled = p.more.can, busy = p.morePress.busy)
        p.more.why?.let { Text(it, color = c.second) }
        PressNote(p.morePress)
    }
}

/** What it takes of the disk and the memory, and more of the disk once that runs short: it starts nothing by itself, picking it up comes next. */
@Composable
private fun RoomPart(r: SessionRoom, does: IsolatedDoes, ui: PaneState) {
    val c = Atlas.colors
    Section(WordsIsolated.sessionRoomTitle, Modifier.testTag(IsolatedTags.room)) {
        r.part?.let { Meter(nebrio.isolated.WordsIsolatedForm.disk, it, figure = r.used) } ?: Text("${nebrio.isolated.WordsIsolatedForm.disk}: ${r.used}")
        Text(r.memory, color = c.second)
        r.memoryStops?.let { Text(it, color = c.yoursNow) }
        if (r.most.isNotEmpty()) {
            Text(r.mostTitle, style = Atlas.type.strong)
            Few(r.most, "room-most", ui) { m -> Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) { Code(WordsTalkFrame.shown(m.where), CodeKind.Path, Modifier.weight(1f), color = c.words); Text(m.size, color = c.second) } }
        }
        if (r.sizes.isNotEmpty() && r.press !is nebrio.manage.Press.Done) {
            Text(r.moreTitle, style = Atlas.type.strong)
            Text(r.moreSays, color = c.second)
            for (s in r.sizes) Button(s.label, { s.size?.let(does::moreRoom) }, Modifier.fillMaxWidth().testTag(IsolatedTags.moreRoom(s.label)), kind = ButtonKind.Outline, enabled = s.offer.can)
            r.sizes.firstNotNullOfOrNull { it.offer.why }?.let { Text(it, color = c.second) }
        }
        PressNote(r.press)
    }
}

/** What it hadn't committed when it ended; not kept and not known never look like nothing left. */
@Composable
private fun LeftPart(l: LeftPicture, does: IsolatedDoes) {
    val c = Atlas.colors
    Column(Modifier.fillMaxWidth().testTag(IsolatedTags.left), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(l.words, style = Atlas.type.strong)
        listOfNotNull(l.says, l.keptUntil).forEach { Text(it, color = c.second) }
        if (l.patch.can || l.press.busy) Button(l.patchLabel, { does.patch() }, Modifier.fillMaxWidth().testTag(IsolatedTags.patch), icon = AtlasIcon.Download, enabled = l.patch.can, busy = l.press.busy)
        l.patch.why?.let { Text(it, color = c.second) }
        PressNote(l.press, onRetry = { does.patch() })
    }
}

/** What it may reach, said whole; that it can send there; and whether it can use a sign-in, always (TS-88). */
@Composable
private fun ReachPart(p: IsolatedPicture, ui: PaneState) {
    val c = Atlas.colors
    Section(WordsIsolated.reachTitle, Modifier.testTag(IsolatedTags.reach)) {
        p.words?.reaches?.takeIf { it.isNotEmpty() }?.let { Text(asLine(it.joinToString(" · ")), style = Atlas.type.strong) }
        Few(p.mayReach.orEmpty(), "reach-names", ui) { Code(it, CodeKind.Path, color = c.words) }
        Text(p.sends, color = c.second)
        p.makerUnread?.let { Text(it, color = c.yoursNow) }
        p.signIn?.let { Text(it, color = c.yoursNow) }
        listOfNotNull(p.image, p.heldOff).forEach { Text(it, color = c.second) }
    }
}

/** The first ten; the rest behind a press that names how many there are. */
@Composable
private fun <T> Few(all: List<T>, key: String, ui: PaneState, row: @Composable (T) -> Unit) {
    val open = key in ui.unfolded
    for (x in if (open) all else all.take(FewNames)) row(x)
    if (all.size > FewNames && !open) Button(nebrio.changes.WordsChanges.partShown(FewNames, all.size), { ui.unfolded = ui.unfolded + key }, kind = ButtonKind.Quiet)
}
/** As many lines as leave the rest of the page in sight on a phone. */
private const val FewNames = 10

/** What it reached, or where that isn't known the count of what it tried and couldn't. The unusual stands first as the core sorted it, and is never folded away. */
@Composable
private fun PlacesPart(r: PlacesPicture, ui: PaneState) {
    val c = Atlas.colors
    val (odd, plain) = r.lines.partition { it.unusual.isNotEmpty() }
    val key = IsolatedTags.reached
    Text(r.words, Modifier.testTag(IsolatedTags.reached + "-sum"))
    if (r.lines.isNotEmpty()) Section(r.title, Modifier.testTag(key), trailing = r.lines.size.toString(), folded = if (odd.isEmpty()) key !in ui.unfolded else null,
        onFold = if (odd.isEmpty()) ({ f -> ui.unfolded = if (f) ui.unfolded - key else ui.unfolded + key }) else null) {
        for (x in odd) PlaceRow(x)
        Few(plain, "reached-names", ui) { PlaceRow(it) }
        r.more?.let { Text(it, color = c.quiet) }
        r.asOf?.let { Text(it, color = c.quiet) }
    }
}

@Composable
private fun PlaceRow(x: PlaceLine) {
    val c = Atlas.colors
    Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = x.spoken }, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Code(WordsTalkFrame.shown(x.name), CodeKind.Path, big = true, color = c.words)
        Text(listOfNotNull(x.kind, x.times, x.sent, x.refused).joinToString(" · "), color = c.second)
        for (u in x.unusual) Text(asLine(u), color = c.yoursNow)
    }
}

/** A question of the agent program itself that was answered with the choice that changes nothing. */
@Composable
private fun AloneRow(a: AnsweredLine) = Column(Modifier.fillMaxWidth().semantics(mergeDescendants = true) { contentDescription = a.spoken }, verticalArrangement = Arrangement.spacedBy(2.dp)) {
    Text(WordsTalkFrame.shown(a.question), style = Atlas.type.strong)
    Text(WordsTalkFrame.shown(a.choice))
    Text("${a.how} · ${a.at}", color = Atlas.colors.quiet)
}
