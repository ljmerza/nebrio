package nebrio.screens.manage

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.ChoiceGroup
import atlas.OneOfRow
import atlas.IconKey
import atlas.LinkRow
import atlas.Metrics
import atlas.Note
import atlas.NoteKind
import atlas.Panel
import atlas.HowFarLine
import atlas.Section
import atlas.StopSlider
import atlas.SwitchRow
import atlas.Text
import nebrio.home.WordsHomeFrame
import nebrio.isolated.FormSwitch
import nebrio.isolated.IsolatedSettingsPicture
import nebrio.isolated.SettingOf
import nebrio.isolated.WordsIsolated
import nebrio.isolated.WordsIsolatedSettings
import nebrio.isolated.WordsOwnQuestions
import nebrio.manage.NewestModelPicture
import nebrio.manage.WordsCommon
import nebrio.manage.WordsManageFrame
import nebrio.model.common.AgentKind
import nebrio.news.WhatsNewPicture
import nebrio.news.WordsNews
import nebrio.screens.parts.Blocks
import nebrio.screens.parts.Buttons
import nebrio.screens.parts.MdActions
import nebrio.screens.parts.PressNote
import nebrio.screens.parts.Quiet
import nebrio.screens.parts.SaidNote
import nebrio.screens.parts.drawn
import nebrio.sealing.NeedLine
import nebrio.sealing.SealedPicture
import nebrio.speaking.WordsSpeaking
import nebrio.talk.Offer
import nebrio.talk.WordsTalkFrame
import nebrio.talk.WordsTalkPages

// ---- one server's settings: the newest model, isolated sessions, what's new

/** What a server's page of settings leads to; each row only where the server announces it. */
internal data class OnServerPicture(val name: String, val old: Boolean, val sealed: Boolean, val sealedState: String?, val speech: Boolean, val whatsNew: Offer, val newest: NewestModelPicture?)

@Composable
internal fun OnServerPage(p: OnServerPicture, setNewest: (Boolean) -> Unit, host: ManageNav, place: Place.OnServer) {
    PageFrame(p.name, subtitle = WordsHomeFrame.iconSettings, onBack = host::leave, state = host.list(place)) {
        lastKnown(p.old, p.name)
        if (!p.sealed && !p.speech && p.newest == null && !p.whatsNew.drawn) { if (!p.old) item("none") { Note(NoteKind.Info, WordsManageFrame.nothingHere) }; return@PageFrame }
        if (p.sealed || p.speech || p.whatsNew.drawn) item("links") {
            ChoiceGroup {
                if (p.sealed) LinkRow(WordsIsolatedSettings.title, { host.go(Place.Sealed(place.server)) }, subtitle = p.sealedState, icon = AtlasIcon.Shield)
                if (p.speech) LinkRow(WordsSpeaking.speaking, { host.go(Place.ServerSpeech(place.server)) }, icon = AtlasIcon.Mic)
                if (p.whatsNew.drawn) LinkRow(WordsNews.title(false), { host.go(Place.WhatsNew(place.server, false)) }, icon = AtlasIcon.Info, enabled = p.whatsNew.can)
            }
        }
        p.newest?.let { n -> item("newest") { OnOff(n.switch, n.press, setNewest, saidAbove = p.old) } }
    }
}

/** A switch of a server's, with what came of pressing it. */
@Composable
internal fun OnOff(l: FormSwitch, press: nebrio.manage.Press, set: (Boolean) -> Unit, saidAbove: Boolean, modifier: Modifier = Modifier) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
        SwitchRow(l.label, l.on, set, subtitle = l.says, enabled = l.offer.can)
        if (!saidAbove) Whys(l.offer)
        PressNote(press)
    }
}

/** A setting with a few places on a line: its title, what it stands at in words, and what is true of it. */
@Composable
internal fun <T> SettingView(l: SettingOf<T>, set: (T) -> Unit, saidAbove: Boolean, modifier: Modifier = Modifier) {
    Panel(modifier) {
        val at = l.choices.indexOfFirst { it.chosen }.takeIf { it >= 0 }
        Text(l.title, style = Atlas.type.strong)
        Text(l.now, color = if (at == null) Atlas.colors.yoursNow else Atlas.colors.go)
        StopSlider(l.title, l.choices.map { it.label }, at, { set(l.choices[it].value) }, nowhere = l.now, enabled = l.offer.can)
        if (l.says.isNotEmpty()) Quiet(l.says)
        if (!saidAbove) Whys(l.offer)
        PressNote(l.press)
    }
}

/**
 * A server's isolated sessions: the switches (each on after the server's own yes), how many at once, what new sessions
 * are told, what they need to start, and the way to presets, lists and old copies. [more]: what the server's settings
 * hold since they got a line and presets; [kept]: it can say what copies it keeps.
 */
@Composable
internal fun SealedPage(p: SealedPicture, more: IsolatedSettingsPicture, does: SealedDoes, moreDoes: IsolatedSetDoes, old: Boolean, kept: Boolean, host: ManageNav, place: Place.Sealed,
    /** It says what its agents asked before isolated sessions. */ answers: Boolean = false, named: (nebrio.model.common.SessionId) -> String = { it.value }) {
    PageFrame(p.title, subtitle = p.serverName, onBack = host::leave, state = host.list(place)) {
        p.note?.let { item("note") { Note(if (old) NoteKind.Warning else NoteKind.Info, it) } }
        if (p.switches.isNotEmpty()) item("switches") {
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
                p.switches.forEach { s ->
                    val on = s.on
                    // Not said how it is set: never drawn as off, but dead with why.
                    if (on == null) Panel { Text(s.label, style = Atlas.type.strong); Quiet(s.says); s.offer.why?.let { Text(it, color = Atlas.colors.yoursNow) } }
                    else OnOff(FormSwitch(s.label, s.says, on, s.offer), s.press, { does.switch(s.which, it) }, saidAbove = old)
                }
            }
        }
        // Turned off, and some still have it: each opens, and one press ends them all, or they are let run.
        p.stillOut?.let { s ->
            item("still-out") {
                Panel(Modifier.testTag(ServerTags.stillOut), outline = Atlas.colors.yoursNow) {
                    Text(s.says)
                    s.sessions.forEach { id -> LinkRow(named(id), { moreDoes.openSession(id) }) }
                    Buttons {
                        OfferButton(s.endLabel, s.end, does::endThem, kind = ButtonKind.Danger, busy = s.press.busy)
                        Button(s.letLabel, does::letThem)
                    }
                    PressNote(s.press)
                }
            }
        }
        if (p.statusTitle != null) item("needs") {
            Section(p.statusTitle.orEmpty()) {
                p.ready?.let { Text(it, color = if (p.canStart) Atlas.colors.go else Atlas.colors.yoursNow) }
                if (p.needs.isNotEmpty()) Panel {
                    p.needs.forEach { n -> Column(Modifier.fillMaxWidth()) { NeedWords(n) } }
                    p.checked?.let { Quiet(it) }
                }
                // The two images, each made by itself.
                p.images.forEach { i ->
                    Panel {
                        NeedWords(i.need)
                        Quiet(i.says)
                        OfferButton(i.buildLabel, i.build, { does.build(i.image) }, Modifier.testTag(ServerTags.build + i.image.wire), busy = i.press.busy)
                        if (!old) Whys(i.build)
                        PressNote(i.press)
                    }
                }
                Buttons {
                    // The agent signs in for them by itself, on its page of accounts.
                    OfferButton(p.signInKey, p.signIn, { host.accounts(place.server, AgentKind.ClaudeCode) }, icon = AtlasIcon.Folder)
                    OfferButton(nebrio.sealing.WordsSealing.lookOnceMore, p.lookOnceMore, does::lookOnceMore, busy = p.lookPress.busy)
                }
                if (!old) Whys(p.lookOnceMore)
                PressNote(p.lookPress)
            }
        }
        more.limit?.let { l -> item("limit") { SettingView(l, moreDoes::limit, old, Modifier.testTag(ServerTags.limit)) } }
        more.sizes?.let { z ->
            item("sizes") {
                Section(z.title, Modifier.testTag(ServerTags.sizes)) {
                    listOfNotNull(z.free, z.memory, z.ownMachine).forEach { Quiet(it) }
                    z.says?.let { Text(it, color = if (z.enough) Atlas.colors.second else Atlas.colors.yoursNow) }
                    Chosen(z.disk, old, moreDoes::disk)
                    Chosen(z.memorySize, old, moreDoes::memory)
                }
            }
        }
        more.agentsNoInternet?.let { l -> item("less") { OnOff(l, more.noInternetPress, moreDoes::agentsNoInternet, old) } }
        more.note?.let { n -> item("told") { Chosen(n, old, moreDoes::note) } }
        // What "always" can't do stands for as long as it is on (TS-137), and what workflows do is chosen right there.
        more.always?.let { a ->
            item("always") {
                Column(Modifier.fillMaxWidth().testTag(ServerTags.always), verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
                    Note(NoteKind.Warning, a.cantCatch)
                    Quiet(a.codex)
                    a.workflows?.let { w -> Chosen(w, old, moreDoes::workflows) }
                }
            }
        }
        if (more.presets != null || kept || answers) item("links") {
            Section(WordsHomeFrame.iconMore) {
                if (more.presets != null) LinkRow(WordsIsolatedSettings.presets, { host.go(Place.Presets(place.server)) }, subtitle = WordsIsolatedSettings.lists, icon = AtlasIcon.ListBullets)
                if (answers) LinkRow(WordsOwnQuestions.pageTitle, { host.go(Place.OwnAnswers(place.server)) }, icon = AtlasIcon.ListBullets)
                if (kept) LinkRow(WordsIsolated.keptTitle, { host.go(Place.Kept(place.server)) }, icon = AtlasIcon.Folder)
            }
        }
    }
    val top = host.onTop(place)
    YesDialog(p.question.takeIf { top }, does::yes, does::no)
    YesDialog(more.question.takeIf { top && p.question == null }, moreDoes::yes, moreDoes::no)
}

/** One thing isolated sessions need to start: what it is, how it stands, how far it has come, and what to know of it. */
@Composable
private fun NeedWords(n: NeedLine) {
    Text(n.title, style = Atlas.type.strong)
    Text(n.state, color = if (n.good) Atlas.colors.go else Atlas.colors.yoursNow)
    n.progress?.let { HowFarLine(it.toDouble(), spoken = n.spoken) }
    n.says?.let { Quiet(it) }
}

/** A setting whose choices each say what they do, one under another. */
@Composable
private fun <T> Chosen(s: SettingOf<T>, old: Boolean, set: (T) -> Unit) = Section(s.title, subtitle = s.says) {
    if (s.choices.none { it.chosen }) Text(s.now, color = Atlas.colors.yoursNow)
    ChoiceGroup { s.choices.forEach { c -> OneOfRow(c.label, c.chosen, { set(c.value) }, subtitle = c.says.ifBlank { null }, enabled = s.offer.can && c.can) } }
    if (!old) Whys(s.offer)
    PressNote(s.press)
}

object ServerTags { const val stillOut = "sealed:still-out"; const val sizes = "sealed:sizes"; const val always = "sealed:always"; const val limit = "sealed:limit"; const val build = "sealed:build:" }

/** What's new in the versions after the one here, read before updating. A pressed link shows its whole address first. */
@Composable
internal fun WhatsNewPage(p: WhatsNewPicture, serverName: String, old: Boolean, does: WhatsNewDoes, host: ManageNav, place: Place.WhatsNew) {
    PageFrame(p.title, subtitle = serverName, onBack = host::leave, state = host.list(place),
        keys = { IconKey(AtlasIcon.Restart, does::read, label = WordsTalkPages.readAgain, enabled = p.again.can) }) {
        lastKnown(old, serverName)
        p.state?.takeIf { !old || it != WordsCommon.notConnected(serverName) }?.let { item("state") { SaidNote(NoteKind.Info, it) } }
        if (p.notes.isNotEmpty()) item("whose") { Quiet(p.whose) }
        items(p.notes, key = { it.version }) { n ->
            Section(n.version, trailing = n.at) {
                Blocks(n.blocks, remember(does) { MdActions({ u -> does.pressLink(u, u) }, null, does::copyText) })
                n.cut?.let { Quiet(it) }
            }
        }
    }
    val l = p.link
    nebrio.screens.parts.BackHold(l != null) { does.closeLink() }
    atlas.Dialog(l != null, does::closeLink, title = WordsTalkFrame.linkTitle) {
        if (l != null) {
            Text(WordsTalkFrame.linkTitle, style = Atlas.type.title, heading = true)
            if (l.opens) Text(l.site, style = Atlas.type.strong)
            Written(l.address)
            Buttons {
                Button(WordsManageFrame.keepHere, does::closeLink)
                if (l.opens) Button(WordsHomeFrame.iconExternal, does::openLink, kind = ButtonKind.Main, icon = AtlasIcon.External)
            }
        }
    }
}
