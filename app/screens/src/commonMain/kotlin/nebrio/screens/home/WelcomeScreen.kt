package nebrio.screens.home

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.CodeKind
import atlas.Heading
import atlas.LinkRow
import atlas.Mark
import atlas.Metrics
import atlas.Note
import atlas.NoteKind
import atlas.Panel
import atlas.StateLine
import atlas.StateMark
import atlas.Text
import atlas.TextInput
import atlas.WorkState
import atlas.codeStyle
import nebrio.home.WayIn
import nebrio.home.WelcomePicture.Showing
import nebrio.home.WordsPairing
import nebrio.model.device.LastScreen
import nebrio.screens.Surroundings
import nebrio.screens.parts.BackHold
import nebrio.screens.parts.Sizes

/** Whether the welcome takes the screen now (anything but [Showing.Nothing]). */
fun welcomeShowing(s: Showing): Boolean = s !is Showing.Nothing

private fun go(h: HomeIn, where: Surroundings, w: WayIn, getServerAt: String?) {
    val welcome = h.does.welcome
    when (w.does) {
        WayIn.Does.Scan -> welcome.scan()
        WayIn.Does.Paste, WayIn.Does.Field -> welcome.paste()
        WayIn.Does.GetServer -> getServerAt?.let { where.openOutside(it) }
        WayIn.Does.Settings -> h.does.open(LastScreen.Screen.Settings)
    }
}

/**
 * First meeting and pairing: the steps, scanning, pasting, the outside link's question,
 * the pairing under way, its end and each way it fails. Back undoes what is up (leaves the scanner or the box,
 * declines the question, cancels the pairing, closes a failure).
 */
@Composable
fun WelcomeScreen(h: HomeIn, where: Surroundings, modifier: Modifier = Modifier) {
    val wp by h.pics.welcome.collectAsState()
    val s = wp.showing
    val welcome = h.does.welcome
    // A pairing code in front of the camera, or a link with one in the box, isn't for a screenshot.
    nebrio.screens.parts.KeptHidden(wp.secure)
    when (s) {
        is Showing.Scanning -> BackHold(true) { welcome.leave() }
        is Showing.PasteBox -> BackHold(s.cancel != null) { welcome.leave() }
        is Showing.Question -> BackHold(true) { welcome.decline() }
        is Showing.Pairing -> BackHold(true) { welcome.cancel() }
        is Showing.Failed -> BackHold(true) { welcome.close() }
        is Showing.Paired -> BackHold(true) { if (s.asks != null) welcome.notifications(false) else welcome.toSessions() }
        else -> Unit
    }
    Box(modifier.fillMaxSize().testTag("welcome"), contentAlignment = Alignment.TopCenter) {
        Column(
            Modifier.widthIn(max = Sizes.WideWords).fillMaxWidth().verticalScroll(rememberScrollState()).padding(Metrics.screenEdge),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            when (s) {
                is Showing.FirstMeeting -> FirstMeeting(h, where, s)
                is Showing.Scanning -> {
                    Heading(s.title)
                    Text(s.hint, color = Atlas.colors.second)
                    val cam = where.camera
                    if (cam != null) cam(Modifier.fillMaxWidth().aspectRatio(1f), { welcome.scanned(it) }, { welcome.cameraFailed() })
                    else LaunchedEffect(Unit) { welcome.cameraFailed() }
                    Button(s.cancel, { welcome.leave() }, Modifier.fillMaxWidth())
                }
                is Showing.PasteBox -> PasteBox(h, where, s)
                is Showing.Question -> Question(h, s)
                is Showing.Pairing -> {
                    Heading(s.serverName)
                    Box(Modifier.semantics(mergeDescendants = true) { contentDescription = s.spoken; liveRegion = LiveRegionMode.Polite }) {
                        StateLine(WorkState.Run, s.words)
                    }
                    Button(s.cancel, { welcome.cancel() }, Modifier.fillMaxWidth())
                }
                is Showing.Paired -> {
                    Row(
                        Modifier.semantics(mergeDescendants = true) { liveRegion = LiveRegionMode.Polite },
                        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        StateMark(Mark.Linked, size = 18.dp, label = "")
                        Text(s.words, style = Atlas.type.heading)
                    }
                    // Once, on the same page: whether it may call. Without that question one key leads on.
                    s.asks?.let { a ->
                        Panel {
                            Text(a.title, style = Atlas.type.title, heading = true)
                            Text(a.why, color = Atlas.colors.second)
                            nebrio.screens.parts.Answers(
                                no = { Button(a.notNow, { welcome.notifications(false) }, Modifier.fillMaxWidth()) },
                                yes = { Button(a.allow, { welcome.notifications(true) }, Modifier.fillMaxWidth(), ButtonKind.Main) })
                        }
                    }
                    s.on?.let { Button(it, { welcome.toSessions() }, Modifier.fillMaxWidth(), ButtonKind.Main) }
                }
                is Showing.Failed -> {
                    Note(NoteKind.Error, s.headline, body = s.next)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        s.retry?.let { Button(it, { welcome.retry() }, kind = ButtonKind.Main) }
                        s.again?.let { a -> Button(a.label, { go(h, where, a, null) }, kind = if (s.retry == null) ButtonKind.Main else ButtonKind.Outline) }
                        Button(s.close, { welcome.close() })
                    }
                }
                Showing.Nothing -> Unit
            }
        }
    }
}

@Composable
private fun FirstMeeting(h: HomeIn, where: Surroundings, s: Showing.FirstMeeting) {
    val c = Atlas.colors
    Heading(s.title)
    Panel {
        s.steps.forEachIndexed { i, step ->
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                // The numbers take the same width ("1." is narrower than "2."), so the steps' words start in one line.
                Text("${i + 1}.", Modifier.widthIn(min = 18.dp * LocalDensity.current.fontScale), style = Atlas.type.strong, color = c.go)
                Text(step, Modifier.weight(1f))
            }
        }
    }
    LinkRow(s.getServer.label, { go(h, where, s.getServer, s.getServerAt) }, subtitle = s.getServerAt, icon = AtlasIcon.External)
    s.remark?.let { Note(NoteKind.Info, it) }
    Button(s.primary.label, { go(h, where, s.primary, s.getServerAt) }, Modifier.fillMaxWidth(), ButtonKind.Main,
        icon = if (s.primary.does == WayIn.Does.Scan) AtlasIcon.Camera else AtlasIcon.Copy)
    for (o in s.others) Button(o.label, { go(h, where, o, s.getServerAt) }, Modifier.fillMaxWidth())
    LinkRow(s.settings.label, { go(h, where, s.settings, null) }, icon = AtlasIcon.Sliders)
    NotTheirs(s.notTheirs)
}

/** That this program isn't the agents' makers': on the first page itself, never behind a press (TS-96). */
@Composable
private fun NotTheirs(says: String) = Text(says, Modifier.testTag("not-theirs"), color = Atlas.colors.second)

@Composable
private fun PasteBox(h: HomeIn, where: Surroundings, s: Showing.PasteBox) {
    val welcome = h.does.welcome
    val field = remember { FocusRequester() }
    LaunchedEffect(Unit) { runCatching { field.requestFocus() } }
    Heading(s.title)
    Text(s.hint, color = Atlas.colors.second)
    TextInput(s.text, { welcome.type(it) },
        Modifier.focusRequester(field).testTag("pairing-link").onPreviewKeyEvent {
            if (it.type == KeyEventType.KeyDown && it.key == Key.Enter && s.canSubmit) { welcome.submit(); true } else false
        },
        label = s.title, code = true, imeAction = ImeAction.Go)
    s.remark?.let { Note(NoteKind.Warning, it) }
    Button(s.submit, { welcome.submit() }, Modifier.fillMaxWidth(), ButtonKind.Main, enabled = s.canSubmit)
    s.cancel?.let { Button(it, { welcome.leave() }, Modifier.fillMaxWidth()) }
    // While nothing is paired this is all there is to see, so the settings are reached from here (§1.1).
    val settings = s.settings ?: WayIn(WordsPairing.settings, WayIn.Does.Settings).takeIf { h.pics.home.value.nothingPaired }
    settings?.let { LinkRow(it.label, { go(h, where, it, null) }, icon = AtlasIcon.Sliders) }
    s.notTheirs?.let { NotTheirs(it) }
}

@Composable
private fun Question(h: HomeIn, s: Showing.Question) {
    val c = Atlas.colors
    val welcome = h.does.welcome
    Column(Modifier.semantics(mergeDescendants = true) { contentDescription = s.spoken }, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Heading(s.title)
        Text(s.claim, style = Atlas.type.title)
        Note(NoteKind.Warning, s.honesty)
        Text(s.where, style = Atlas.type.strong)
        Panel {
            for (a in s.addresses) Text(a, style = codeStyle(CodeKind.Id))
            s.more?.let { LinkRow(it, { welcome.showAllAddresses() }, Modifier.testTag("more-addresses"), chevron = false) }
        }
    }
    s.covered?.let { Note(NoteKind.Error, it) }
    nebrio.screens.parts.Answers(
        no = { Button(s.decline, { welcome.decline() }, Modifier.fillMaxWidth()) },
        yes = { Button(s.agree, { welcome.agree() }, Modifier.fillMaxWidth().testTag("agree"), ButtonKind.Main, enabled = s.canAgree) })
}
