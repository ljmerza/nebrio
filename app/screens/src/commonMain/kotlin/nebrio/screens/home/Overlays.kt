package nebrio.screens.home

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.ChoiceGroup
import atlas.OneOfRow
import atlas.Dialog
import atlas.LinkRow
import atlas.Metrics
import atlas.Note
import atlas.NoteBar
import atlas.NoteKind
import atlas.Sheet
import atlas.StateLine
import atlas.Text
import atlas.WorkState
import nebrio.home.PhoneNotification
import nebrio.home.Press
import nebrio.home.WordsArrivals
import nebrio.model.device.Arrival
import nebrio.screens.parts.Answers
import nebrio.screens.parts.BackHold
import nebrio.screens.parts.Said
import nebrio.screens.parts.SheetTitle
import nebrio.screens.parts.Sizes

/** The banner for news while the app is open: at the top, over the screen, not taking focus; heard once. */
@Composable
fun BannerLayer(h: HomeIn, modifier: Modifier = Modifier) {
    val c = Atlas.colors
    val b by h.pics.banner.collectAsState()
    val banner = b ?: return
    val n = banner.notification
    val color = when (n.kind) {
        PhoneNotification.Kind.Ask, PhoneNotification.Kind.YoursNow, PhoneNotification.Kind.WaitingForWords -> c.yoursNow
        PhoneNotification.Kind.Failed, PhoneNotification.Kind.Account -> c.stop
        // It ends in ten minutes, and only the person can give it more.
        PhoneNotification.Kind.Finished -> if (n.moreTime != null) c.yoursNow else c.go
        else -> c.go
    }
    val nothingToDo = n.buttons.isEmpty() && n.openButton == null && n.moreTime == null && n.state == null
    Box(modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge, vertical = 8.dp), contentAlignment = Alignment.TopCenter) {
        BannerBox(color, n.title, n.text, n.spoken, banner.close, onOpen = h.does.alerts::openBanner, onClose = h.does.alerts::dismissBanner,
            modifier = Modifier.widthIn(max = Sizes.WideWords).testTag("banner"), buttons = if (nothingToDo) null else ({ BannerButtons(h.does.alerts, n) }))
    }
}

/** What can be done about the news right here: a yes and a no as an ask has them, then the rest in the core's order, then opening the app (NS-14). */
@Composable
private fun BannerButtons(alerts: AlertsDoes, n: PhoneNotification) {
    fun press(p: Press): () -> Unit = { alerts.press(n.opens, p) }
    val yes = n.buttons.firstOrNull { it.press == Press.Allow || it.press == Press.Approve }
    val no = n.buttons.firstOrNull { it.press == Press.Refuse || it.press == Press.PlanOn }
    val both = yes != null && no != null
    if (yes != null && no != null) Answers(
        no = {
            if (no.press == Press.Refuse) Button(no.label, press(no.press), Modifier.fillMaxWidth(), ButtonKind.Danger, icon = AtlasIcon.Close)
            else Button(no.label, press(no.press), Modifier.fillMaxWidth(), ButtonKind.Outline)
        },
        yes = { Button(yes.label, press(yes.press), Modifier.fillMaxWidth(), ButtonKind.Main, icon = AtlasIcon.Check) })
    val rest = if (both) n.buttons.filter { it !== yes && it !== no } else n.buttons
    if (rest.isNotEmpty() || n.openButton != null) FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        // One of them is the main one: opening the app where that is offered.
        rest.forEachIndexed { i, x -> Button(x.label, press(x.press), kind = if (i == 0 && n.openButton == null) ButtonKind.Main else ButtonKind.Outline) }
        n.openButton?.let { Button(it, alerts::openBanner, kind = ButtonKind.Main) }
    }
    // An isolated session that ends soon: the time that can still be given, with one press (DESIGN §10.16).
    n.moreTime?.let { m -> Button(m.label, { alerts.moreTime(n.opens) }, Modifier.testTag("more-time"), ButtonKind.Main, icon = AtlasIcon.Timer) }
    n.state?.let { Said { Text(it, style = Atlas.type.strong, color = Atlas.colors.second) } }
}

/**
 * The passing note; the core says how long it stays. It lies over the end of the page, as far from the foot as from the sides: Home and most pages have
 * nothing there but the rest of what scrolls. Where a page keeps something at its foot, as a session its box, the caller lifts the note by that much.
 */
@Composable
fun NoteLayer(h: HomeIn, modifier: Modifier = Modifier) {
    val n by h.pics.note.collectAsState()
    val note = n ?: return
    key(note.id) {
        Box(modifier.fillMaxWidth().padding(start = Metrics.screenEdge, end = Metrics.screenEdge, bottom = Metrics.screenEdge), contentAlignment = Alignment.BottomCenter) {
            NoteBar(note.words, note.action, { h.does.noteAction() }, Modifier.testTag("passing-note"))
        }
    }
}

/** An arrival from outside waiting for its server or session, and where it ended if not at the session. */
@Composable
fun ArrivalLayer(h: HomeIn) {
    val a by h.pics.arrival.collectAsState()
    val p = a
    BackHold(p != null) { h.does.arrivals.cancel() }
    Dialog(p != null, { h.does.arrivals.cancel() }, title = p?.words) {
        if (p != null) {
            val waiting = p.stage == Arrival.Stage.WaitingForServer || p.stage == Arrival.Stage.WaitingForSession
            Said {
                if (waiting) StateLine(WorkState.Run, p.words) else Text(p.words, style = Atlas.type.title)
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) { Button(p.cancel, { h.does.arrivals.cancel() }) }
        }
    }
}

/** Content shared from another app: which server, then which session or which project; nothing is sent by itself. */
@Composable
fun ShareLayer(h: HomeIn) {
    val sh by h.pics.sharing.collectAsState()
    val s = sh
    BackHold(s != null) { h.does.arrivals.cancelShare() }
    Sheet(s != null, { h.does.arrivals.cancelShare() }, title = s?.title, wide = true) {
        if (s != null) {
            SheetTitle(s.title)
            Text(s.what)
            s.refused?.let { Note(NoteKind.Warning, it) }
            if (s.servers.size > 1) ChoiceGroup {
                for (v in s.servers) OneOfRow(v.name, v.server == s.server, { h.does.arrivals.shareServer(v.server) }, subtitle = v.why, enabled = v.can, icon = AtlasIcon.Computer)
            }
            for (x in s.sessions) LinkRow(x.name, { h.does.arrivals.shareToSession(x.sessionId) }, subtitle = x.project)
            for (f in s.projects) LinkRow(WordsArrivals.newIn(f.substringAfterLast('/')), { h.does.arrivals.shareToNew(f) }, subtitle = f, subtitlePath = true, icon = AtlasIcon.Folder)
            if (s.server != null) LinkRow(s.newSession, { h.does.arrivals.shareToNew(null) }, icon = AtlasIcon.Plus, iconTint = Atlas.colors.go)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) { Button(s.cancel, { h.does.arrivals.cancelShare() }) }
        }
    }
}
