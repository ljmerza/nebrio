package nebrio.screens.home

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.EmptyState
import atlas.GroupHeading
import atlas.Heading
import atlas.Icon
import atlas.IconKey
import atlas.InputKind
import atlas.LinkRow
import atlas.Metrics
import atlas.Note
import atlas.NoteKind
import atlas.Section
import atlas.StateLine
import atlas.Text
import atlas.TextInput
import atlas.HeadKey
import atlas.HeadWord
import atlas.PageHead
import atlas.PageKeys
import atlas.fadesOut
import nebrio.screens.parts.takesTheFoot
import androidx.compose.ui.semantics.paneTitle
import atlas.WorkState
import atlas.pressable
import atlas.rememberPress
import atlas.scrollbar
import nebrio.home.FindWord
import nebrio.home.HomePicture
import nebrio.home.HomeCard
import nebrio.home.WholeScreen
import nebrio.home.WordsHanging
import nebrio.home.WordsHome
import nebrio.home.WordsHomeFrame
import nebrio.manage.WordsCommon
import nebrio.model.device.HomeArrangement
import nebrio.model.sessions.Group
import nebrio.screens.Surroundings

/**
 * The three pages one starts from: the sessions, the ended ones and the settings, with the keys between them at the foot, which stay while the
 * page scrolls. Over a list is its head, one row of keys; nothing else stands between it and the first group.
 */
@Composable
fun HomePage(h: HomeIn, where: Surroundings, modifier: Modifier = Modifier) {
    val p by h.pics.home.collectAsState()
    val ui = h.ui
    Column(modifier.fillMaxSize()) {
        if (p.whole == null && p.side != HomeArrangement.Side.Settings && ui.searching.value) FindField(h, p) else HomeHead(h, p, ui)
        TopLines(p)
        Box(Modifier.weight(1f).fillMaxWidth()) {
            val whole = p.whole
            when {
                whole != null -> WholeScreenView(h, whole)
                p.side == HomeArrangement.Side.Ended -> EndedList(h, p)
                p.side == HomeArrangement.Side.Settings -> SettingsSide(h, where)
                else -> LiveList(h, p)
            }
        }
        val sides = HomeArrangement.Side.entries
        PageKeys(sides.map(WordsHome::side), sides.indexOf(p.side), { h.does.home.side(sides[it]) }, Modifier.testTag(HomeTags.pages).takesTheFoot())
    }
    HomeSheets(h, p, ui)
}

/** The keys over a list. The ended ones have no order of their own to choose and nothing to start; the settings need none of them. */
@Composable
private fun HomeHead(h: HomeIn, p: HomePicture, ui: HomeUi) {
    val c = Atlas.colors
    val frame = p.frame
    val top = p.top
    val a = p.arranging
    val live = p.side == HomeArrangement.Side.Live
    val lists = p.side != HomeArrangement.Side.Settings
    PageHead(Modifier.semantics { paneTitle = WordsHome.side(p.side) }, keys = {
        HeadKey(AtlasIcon.Gauge, { ui.sheet.value = HomeUi.Sheet.Usage }, WordsHomeFrame.whatIsLeft, Modifier.testTag(HomeTags.usage))
        if (lists) HeadKey(AtlasIcon.Filter, { ui.sheet.value = HomeUi.Sheet.Filter }, WordsHomeFrame.filterTitle, Modifier.testTag(HomeTags.filter), changed = a.filtered, changedSays = WordsHomeFrame.changed)
        if (live) HeadKey(AtlasIcon.Sort, { ui.sheet.value = HomeUi.Sheet.Sort }, WordsHomeFrame.iconOrder, Modifier.testTag(HomeTags.sort), changed = a.sorted, changedSays = WordsHomeFrame.changed)
        if (lists) HeadKey(AtlasIcon.Search, { ui.searching.value = true; ui.findAsked.value = true }, WordsHomeFrame.iconSearch, Modifier.testTag(HomeTags.search), changed = a.searched, changedSays = WordsHomeFrame.changed, shortcut = WordsHomeFrame.keySearch)
        if (live) HeadKey(AtlasIcon.Plus, { h.does.home.newSession() }, p.start.label, Modifier.testTag(HomeTags.start), tint = if (p.start.can) c.go else c.quiet, shortcut = WordsHomeFrame.keyNewSession)
    }, end = if (top == null || !lists) null else ({
        // The worst of those on screen: one not reached marks the name.
        val shown = frame.servers.filter { it.onScreen }
        val worst = shown.firstOrNull { !it.live } ?: shown.firstOrNull()
        HeadWord(top.name, markOf(worst), { ui.sheet.value = HomeUi.Sheet.Servers }, WordsCommon.sentences(WordsHomeFrame.computerKey, top.spoken), Modifier.testTag(HomeTags.computer),
            onLongClick = if (frame.servers.size > 1) ({ h.does.servers.stepToNext() }) else null)
    }))
}

/**
 * Under the bar, only when there is something to say: how old what is shown is, that a server isn't connected, and
 * what waits elsewhere. Never how the server is reached, nor its address: that is on its page.
 */
@Composable
private fun TopLines(p: HomePicture) {
    val c = Atlas.colors
    val t = Atlas.type
    val top = p.top ?: return
    val lines = listOfNotNull(top.old?.let { it to c.yoursNow }, top.notConnected?.let { it to c.yoursNow }, top.waitingElsewhere?.let { it to c.second })
    if (lines.isEmpty()) return
    Column(Modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge, vertical = 2.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        for ((l, col) in lines) Text(l, style = t.body, color = col)
    }
}

/**
 * The field that finds and narrows, in place of the head while it is open. The whole words it holds stand in it, each with its cross; while
 * something is typed, what is called so is offered under it as whole words. Closing it leaves what it holds: the key that opened it says so.
 */
@Composable
private fun FindField(h: HomeIn, p: HomePicture) {
    val f = p.finding
    val c = Atlas.colors
    val home = h.does.home
    val close = { home.keep(); h.ui.searching.value = false }
    nebrio.screens.parts.BackHold(true) { close() }
    LaunchedEffect(h.ui.findAsked.value) { if (h.ui.findAsked.value) { runCatching { h.ui.find.requestFocus() }; h.ui.findAsked.value = false } }
    Column(Modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge, vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
            TextInput(f.typed, { home.find(it) }, Modifier.weight(1f).focusRequester(h.ui.find).onFocusChanged { h.ui.finding = it.hasFocus }.testTag(HomeTags.find), placeholder = f.hint, kind = InputKind.Search,
                held = if (f.words.isEmpty()) null else ({
                    FlowRow(Modifier.padding(top = 6.dp), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        for (w in f.words) HeldWord(w) { home.takeOut(w) }
                    }
                }),
                onEmpty = if (f.empty) null else ({ home.widen() }), onEnter = { home.keep() })
            IconKey(AtlasIcon.Close, close, Modifier.testTag("home-find-close"), label = WordsHomeFrame.closeSearch)
        }
        if (f.offers.isNotEmpty()) FlowRow(Modifier.testTag(HomeTags.offers), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp), itemVerticalAlignment = Alignment.CenterVertically) {
            Text(WordsHome.offers, color = c.second)
            for (w in f.offers) Button(w.label, { home.take(w) }, Modifier.semantics { contentDescription = w.spoken }, icon = findIcon(w.kind))
        }
    }
}

private fun findIcon(k: FindWord.Kind): AtlasIcon? = when (k) {
    FindWord.Kind.Project -> AtlasIcon.Folder
    FindWord.Kind.Computer -> AtlasIcon.Computer
    FindWord.Kind.Agent -> AtlasIcon.Terminal
    FindWord.Kind.Words -> null
}

/** A word the field holds: a press takes it out. One that names nothing here any more is greyed, and narrows nothing. */
@Composable
private fun HeldWord(w: FindWord, onTakeOut: () -> Unit) {
    val c = Atlas.colors
    val (source, press) = rememberPress()
    val ink = if (w.gone) c.quiet else c.words
    Row(Modifier.heightIn(min = Atlas.target).pressable(source, press, onClickLabel = w.takeOut, onClick = onTakeOut).semantics(mergeDescendants = true) { contentDescription = w.spoken },
        verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.border(Metrics.hairline, if (w.gone) c.outline else c.outlineStrong).padding(horizontal = 8.dp, vertical = 5.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            findIcon(w.kind)?.let { Icon(it, tint = if (w.gone) c.quiet else c.second, size = 14.dp) }
            Text(w.label, Modifier.weight(1f, fill = false), color = ink, maxLines = 1)
            Icon(AtlasIcon.Close, tint = c.second, size = 14.dp)
        }
    }
}

/** Under the last card: how many the field leaves out; a press empties it. */
private fun LazyListScope.others(h: HomeIn, words: String?) {
    if (words != null) item(key = "others") {
        Button(words, { h.does.home.widen() }, Modifier.fillMaxWidth().testTag(HomeTags.others).semantics { contentDescription = words + ". " + WordsHome.emptyField }, kind = ButtonKind.Quiet)
    }
}

/** Tells the core while a finger is on the list, so that no card slips from under it. */
private fun Modifier.tellsTouch(h: HomeIn): Modifier = pointerInput(h) {
    awaitPointerEventScope {
        var down = false
        while (true) {
            val now = awaitPointerEvent(PointerEventPass.Initial).changes.any { it.pressed }
            if (now != down) { down = now; h.does.home.touched(down) }
        }
    }
}

/** A list runs out under the head and over the keys at the foot, wherever it goes on there. */
internal fun Modifier.runsOut(list: LazyListState): Modifier = fadesOut({ list.canScrollBackward }, { list.canScrollForward })

/** Session cards, each with what hangs under it. */
private fun LazyListScope.cards(h: HomeIn, cards: List<HomeCard>) {
    for (card in cards) {
        val id = card.server.value + "|" + card.sessionId.value
        item(key = "s:$id") { SessionCardView(h, Same(card)) }
        card.hanging?.takeIf { it.shown && !it.folded }?.let { under -> item(key = "u:$id") { HangingView(h, card.server, card.sessionId, under, faded = card.faded) } }
    }
}

/**
 * Back to the list's beginning each time the core calls there ([HomePicture.toTop] counts the calls), but not for a call from before it was drawn.
 */
@Composable
private fun FollowsTop(ui: HomeUi, p: HomePicture, list: LazyListState) = LaunchedEffect(p.toTop) {
    if (ui.topSeen != null && p.toTop != ui.topSeen) list.requestScrollToItem(0)
    ui.topSeen = p.toTop
}

private val listPadding = PaddingValues(start = Metrics.screenEdge, end = Metrics.screenEdge, top = 8.dp, bottom = 16.dp)

@Composable
private fun LiveList(h: HomeIn, p: HomePicture) {
    val c = Atlas.colors
    val ui = h.ui
    FollowsTop(ui, p, ui.liveList)
    LazyColumn(Modifier.fillMaxSize().runsOut(ui.liveList).testTag("home-list").tellsTouch(h).scrollbar(ui.liveList), state = ui.liveList, contentPadding = listPadding, verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
        // Urgent notices are whole; the others take one line together until opened, so the sessions come first.
        val (read, unread) = p.notices.partition { it.away }
        val (calm, loud) = unread.partition { it.folds }
        items(loud, key = { "n:" + it.key }) { n -> NoticeView(h, Same(n)) }
        if (calm.isNotEmpty()) {
            if (!ui.noticesOpen.value) item(key = "notices-folded") {
                NoticesLine(calm.map { it.title }, if (calm.size == 1) calm.single().spoken else WordsCommon.sentences(listOf(WordsHomeFrame.notices(calm.size)) + calm.map { it.spoken }), { ui.noticesOpen.value = true })
            } else {
                items(calm, key = { "n:" + it.key }) { n -> NoticeView(h, Same(n)) }
                item(key = "notices-fold") {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                        Button(WordsHomeFrame.fold, { ui.noticesOpen.value = false }, kind = ButtonKind.Quiet, icon = AtlasIcon.CaretDown)
                    }
                }
            }
        }
        for (g in p.groups) {
            item(key = "g:" + g.group.name) {
                Column {
                    GroupHeading(g.title, g.folded, { h.does.home.fold(g.group, !g.folded) }, Modifier.semantics { contentDescription = g.spoken },
                        count = g.count.toString(), color = if (g.group == Group.Waiting) c.yoursNow else c.words)
                    if (g.waitsUnder > 0 && g.group != Group.Waiting) Text(WordsHanging.under(g.waitsUnder), Modifier.testTag("waits-under"), style = Atlas.type.body, color = c.yoursNow)
                }
            }
            if (!g.folded) cards(h, g.cards)
        }
        // The person's turn, though the field asks for others: under those that match, each saying where it belongs.
        if (p.elsewhere.isNotEmpty()) {
            item(key = "elsewhere") { Heading(WordsHome.elsewhereTitle, Modifier.padding(top = 8.dp), color = c.yoursNow, count = p.elsewhere.size.toString()) }
            cards(h, p.elsewhere)
        }
        others(h, p.finding.others)
        // What waits for a place and hangs under no session on the list; its page has the whole line.
        for (l in p.line) item(key = "line:" + l.server.value) {
            Column(Modifier.testTag("home-line")) {
                LinkRow(l.title, { h.does.openWaiting(l.server) }, Modifier.testTag(HomeTags.waiting).semantics { contentDescription = l.spoken },
                    subtitle = listOfNotNull(l.computer, l.places).joinToString(" · "), icon = AtlasIcon.Clock)
                HangingRows(h, l.rows)
            }
        }
        p.empty?.let { e ->
            item(key = "empty") {
                EmptyState(e, icon = null, action = if (p.start.can) p.start.label else null, onAction = { h.does.home.newSession() })
            }
        }
        // What the person has read is out of the way and yet not gone: a line each, below everything that is still to be looked at.
        if (read.isNotEmpty()) {
            item(key = "read") { Heading(WordsHome.putAwayDone, Modifier.padding(top = 8.dp), color = c.second) }
            items(read, key = { "read:" + it.key }) { n -> ReadLine(h, n) }
        }
    }
}

/** The ended sessions: by when they ended, and under them what was said inside, as the computers find it. */
@Composable
private fun EndedList(h: HomeIn, p: HomePicture) {
    val e = p.ended
    val c = Atlas.colors
    FollowsTop(h.ui, p, h.ui.endedList)
    LazyColumn(Modifier.fillMaxSize().runsOut(h.ui.endedList).testTag("ended-list").scrollbar(h.ui.endedList), state = h.ui.endedList, contentPadding = listPadding, verticalArrangement = Arrangement.spacedBy(Metrics.rowGap)) {
        if (e == null) return@LazyColumn
        items(e.notes, key = { "note:$it" }) { Text(it, color = c.second) }
        for (d in e.parts) {
            item(key = "d:" + d.title) { Section(d.title) { } }
            itemsIndexed(d.items, key = { _, it -> "e:" + d.title + "|" + it.server.value + "|" + it.sessionId.value }) { n, _ -> EndedTree(h, d.items, n) }
            // More ended then than came: how many, and how they are found.
            d.more?.let { m -> item(key = "dm:" + d.title) { Text(m, Modifier.testTag("ended-more-then"), color = c.second) } }
        }
        e.loading?.let { l -> item(key = "loading") { StateLine(WorkState.Run, l, Modifier.semantics { liveRegion = LiveRegionMode.Polite }) } }
        e.more?.let { m -> item(key = "more") { Button(m, { h.does.home.moreEnded() }, Modifier.fillMaxWidth()) } }
        e.empty?.let { m -> item(key = "empty") { EmptyState(m, icon = AtlasIcon.Clock) } }
        e.said?.let { s ->
            item(key = "said") { Section(s.title) { } }
            items(s.found, key = { "f:" + it.server.value + "|" + it.sessionId.value + "|" + it.extract.hashCode() }) { FoundView(h, Same(it)) }
            s.searching?.let { w -> item(key = "searching") { StateLine(WorkState.Run, w, Modifier.semantics { liveRegion = LiveRegionMode.Polite }) } }
            items(s.notes, key = { "said-note:$it" }) { Text(it, color = c.second) }
            s.nothing?.let { n -> item(key = "nothing") { Text(n, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, color = c.second) } }
        }
    }
}

/** A server that no longer knows this phone: the whole screen says so and offers to pair again. */
@Composable
private fun WholeScreenView(h: HomeIn, w: WholeScreen) {
    Column(Modifier.fillMaxSize().padding(Metrics.screenEdge), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Note(NoteKind.Error, w.title, body = w.next)
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            w.actions.forEachIndexed { i, a ->
                Button(a.label, { actOnPage(h, w.server, a) }, kind = if (i == 0) ButtonKind.Main else ButtonKind.Danger)
            }
        }
    }
}
