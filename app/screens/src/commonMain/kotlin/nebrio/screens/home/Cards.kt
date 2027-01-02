package nebrio.screens.home

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.testTag
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.Card
import atlas.CardFirstLine
import atlas.CodeKind
import atlas.Icon
import atlas.LinkRow
import atlas.MarkedText
import atlas.StateTag
import atlas.Swipeable
import atlas.Text
import atlas.Metrics
import atlas.TreeRow
import atlas.WorkState
import atlas.asksMenu
import atlas.codeStyle
import nebrio.home.EndedItem
import nebrio.home.Found
import nebrio.home.NoticeAction
import nebrio.home.NoticeCard
import nebrio.home.HomeCard
import nebrio.home.Shown
import nebrio.home.WordsHanging
import nebrio.home.WordsHome
import nebrio.model.accounts.Caution
import nebrio.model.device.SwipeAction
import nebrio.model.sessions.Group
import nebrio.screens.parts.Answers
import nebrio.screens.parts.ModeSign
import nebrio.screens.parts.YesNo

/**
 * How much of a card is drawn while its computer isn't connected. It stays there to be read, so its quietest words keep 3 : 1 against what lies behind them,
 * the least WCAG 2 has for anything that has to be made out. Undimmed the quiet words have 5.5 : 1 on a dark card and 5.3 : 1 on a light one. Laid over the
 * page in part, they come to 3 : 1 at 0.66 on the dark page and at 0.72 on the light one; the larger, and one hundredth for rounding.
 * `FadedTest` reckons it from the palette.
 */
const val FADED = 0.73f

/** The marks of a shortened line or a hidden secret: small icons standing beside the line, each named. */
@Composable
private fun CutMarks(cut: Boolean, covered: Boolean, modifier: Modifier = Modifier) {
    if (!cut && !covered) return
    val c = Atlas.colors
    Row(modifier.clearAndSetSemantics { testTag = "card-marks" }, horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
        if (cut) Icon(AtlasIcon.More, tint = c.second, size = 14.dp)
        if (covered) Icon(AtlasIcon.EyeOff, tint = c.second, size = 14.dp)
    }
}

/** A line of what was shown, cut to [lines] with its end told ("…"), its marks beside it. [command]: it is asked to be run, so it stands in the font of code on the command's own ground. */
@Composable
internal fun ShownLine(s: Shown, color: Color, lines: Int = 2, /** Said behind it, dimmed. */ more: String? = null, command: Boolean = false) {
    val t = Atlas.type
    val ground = Atlas.colors.commandBox
    // The ground reaches a little past the words, so they stand in one line with those above and below.
    Row(if (command) Modifier.drawBehind { drawRect(ground, Offset(-4.dp.toPx(), 0f), Size(size.width + 8.dp.toPx(), size.height)) }.semantics { testTag = "card-command" } else Modifier,
        horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.Top) {
        Text(s.text, Modifier.weight(1f, fill = false).clearAndSetSemantics { testTag = "card-now" }, style = if (command) codeStyle(CodeKind.Command) else t.body, color = color, maxLines = lines)
        CutMarks(s.cut, s.covered, Modifier.padding(top = 2.dp))
        if (more != null) Text(more, Modifier.weight(1f, fill = false).clearAndSetSemantics { testTag = "card-now-more" }, style = t.body, color = Atlas.colors.quiet, maxLines = lines)
    }
}

/**
 * One session's card on Home, as low as it can be, so that several are in sight: its name (the computer at the end, quiet, when all
 * are shown together), what it asks or does in two lines at most (the second taken by what has to be known besides), an ask's Deny and
 * Approve side by side, and the last line: model and effort at the start, what it set going, and at the end how long ago and the
 * permission mode's sign. Tap opens, hold opens its choices, swipes do what the core resolved (on the
 * desktop nothing is swiped: the secondary button and the Menu key open the choices, which hold all of it); a screen reader hears [HomeCard.spoken] and gets the swipes as actions.
 */
@Composable
fun SessionCardView(h: HomeIn, item: Same<HomeCard>, modifier: Modifier = Modifier) {
    val card = item.v
    SideEffect { cardDraws.incrementAndGet() }
    val c = Atlas.colors
    val t = Atlas.type
    val home = h.does.home
    val k = card.server; val id = card.sessionId
    fun swipes(does: SwipeAction, left: Boolean): (() -> Unit)? = if (card.faded || does == SwipeAction.Nothing || does == SwipeAction.Natural) null else ({ home.swipe(k, id, left) })
    val left = swipes(card.swipeLeft, true)
    val right = swipes(card.swipeRight, false)
    val actions = buildList {
        if (left != null) add(CustomAccessibilityAction(WordsHome.swipe(card.swipeLeft)) { left(); true })
        if (right != null && card.swipeRight != card.swipeLeft) add(CustomAccessibilityAction(WordsHome.swipe(card.swipeRight)) { right(); true })
        if (card.unread && card.swipeLeft != SwipeAction.MarkRead && card.swipeRight != SwipeAction.MarkRead) add(CustomAccessibilityAction(WordsHome.markRead) { home.markRead(k, id); true })
        card.hanging?.takeIf { it.shown }?.let { under -> add(CustomAccessibilityAction(WordsHanging.foldAct(under.folded)) { home.foldHanging(k, id, !under.folded); true }) }
    }
    val ask = card.ask
    val now = if (ask != null) ask.short else card.now
    // What else has to be known takes the second line, one line only: what stops it first, then being out of reach, then what an isolated
    // session may reach and what went wrong. All the rest is in the details.
    val iso = card.isolated
    val rest = card.stop?.let { it to c.yoursNow }
        ?: card.outOfReach?.takeIf { it != now?.text }?.let { it to c.quiet }
        ?: card.also.takeIf { it.isNotEmpty() }?.let { it.joinToString(" · ") to c.quiet }
    // What the line above says isn't said again under it: only the parts it hasn't said are kept.
    val extra = rest?.let { (words, color) -> atlas.notAgain(words, now?.text)?.let { it to color } }
    CardBody(h, card, card.spoken, left, right, actions, now, extra, modifier, iso?.reach)
}

@Composable
private fun CardBody(h: HomeIn, card: HomeCard, spoken: String, left: (() -> Unit)?, right: (() -> Unit)?, actions: List<CustomAccessibilityAction>,
    now: Shown?, extra: Pair<String, Color>?, modifier: Modifier, /** Of an isolated session: what it may reach. */ reaches: String?) {
    val c = Atlas.colors
    val t = Atlas.type
    val home = h.does.home
    val k = card.server; val id = card.sessionId
    val ask = card.ask
    Swipeable(!card.faded, left, right, modifier) {
        Card(
            Modifier.alpha(if (card.faded || card.dimmed) FADED else 1f).semantics { contentDescription = spoken; if (actions.isNotEmpty()) customActions = actions }
                .asksMenu { at -> h.ui.menuAt = at; home.longPress(k, id) },
            onClick = { home.open(k, id) },
            onLongClick = { home.longPress(k, id) },
            outline = when (card.group) { Group.Waiting -> c.yoursNow; Group.PullRequestsWaiting -> c.go; else -> null },
        ) {
          // The card's own spacing, tighter than the look's between its parts, so several are in sight at once.
          Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            CardTitleLine(card)
            reaches?.let { IsolatedLine(it, Modifier.clearAndSetSemantics { testTag = "card-reaches" }) }
            // What works changes its words all the time: one line of them, so that the list doesn't jump.
            Column(Modifier.fillMaxWidth()) {
                if (now != null) ShownLine(now, when {
                    ask != null || card.group == Group.Waiting -> c.yoursNow
                    else -> c.second
                }, lines = if (extra == null && card.group != Group.Working) 2 else 1, more = card.nowMore, command = ask?.kind == nebrio.home.AskButtons.Kind.Tool)
                if (extra != null) Text(extra.first, Modifier.clearAndSetSemantics { testTag = "card-extra" }, style = t.body, color = extra.second, maxLines = 1)
            }
            // Who wants it, where that isn't the session itself.
            card.whose?.let { Text(it, Modifier.clearAndSetSemantics { testTag = "card-whose" }, style = t.body, color = c.second, maxLines = 2) }
            card.moreAsks?.let { Button(it, { home.openAsks(k, id) }, Modifier.testTag("card-more-asks"), ButtonKind.Quiet) }
            if (ask != null) {
                val allow = ask.allow; val refuse = ask.refuse
                // The tree's sign on the last line is pressed a little over its edge: none of that reaches a key.
                val room = Modifier.padding(top = 4.dp, bottom = if (card.hanging?.shown == true) 8.dp else 4.dp)
                when {
                    allow != null && refuse != null -> YesNo(allow, refuse, { home.answer(k, ask.askId, true) }, { home.answer(k, ask.askId, false) }, room)
                    // Opening stands where the yes would: beside the text there is more of.
                    refuse != null -> Answers(room,
                        no = { Button(refuse, { home.answer(k, ask.askId, false) }, Modifier.fillMaxWidth(), ButtonKind.Danger, icon = AtlasIcon.Close, answer = true) },
                        yes = { Button(ask.open, { home.open(k, id) }, Modifier.fillMaxWidth(), ButtonKind.Outline, answer = true) })
                    allow != null -> Button(allow, { home.answer(k, ask.askId, true) }, Modifier.fillMaxWidth(), ButtonKind.Main, icon = AtlasIcon.Check, answer = true)
                    else -> Unit
                }
                // Why there is no Allow here, in the core's words, and where it can be.
                ask.allowWhy?.let { Text(it, Modifier.semantics { testTag = "card-allow-why" }, style = t.body, color = c.second) }
                val state = ask.state
                if (state != null) {
                    // With no buttons (on its way, or settled) it stands where they were, at their end.
                    val alone = allow == null && refuse == null
                    Box(
                        Modifier.fillMaxWidth().then(if (alone) Modifier.heightIn(min = Atlas.target) else Modifier),
                        contentAlignment = if (alone) Alignment.CenterEnd else Alignment.CenterStart,
                    ) {
                        Text(state, Modifier.semantics { liveRegion = LiveRegionMode.Polite }, style = t.strong,
                            color = if (ask.pressing) c.go else c.yoursNow, align = if (alone) TextAlign.End else null)
                    }
                }
            }
            CardLastLine(h, card)
          }
        }
    }
}

/** A card's heading: the session's name, and in quiet letters the computer when several are shown together, and the project where another card has the same name or the list goes by it. Those are always whole. They stand at the end of the name's line where the whole name leaves them room; a name that doesn't gets its line to itself, for it is what the card is known by, and they the one below. */
@Composable
private fun CardTitleLine(card: HomeCard) {
    val c = Atlas.colors
    val t = Atlas.type
    val aside = listOfNotNull(card.project.takeIf { card.showsProject && it.isNotBlank() }, card.shortId, card.computer).joinToString(" · ")
    Layout(
        modifier = Modifier.fillMaxWidth().clearAndSetSemantics { testTag = "card-title" },
        content = {
            Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                if (card.unread) Box(Modifier.padding(top = 7.dp).size(7.dp).background(c.go))
                Text(card.title.text, Modifier.weight(1f, fill = false).clearAndSetSemantics { }, style = t.title, color = c.words, maxLines = 1)
                CutMarks(card.title.cut, card.title.covered, Modifier.padding(top = 3.dp))
            }
            if (aside.isNotEmpty()) Text(aside, Modifier.padding(top = 1.dp).clearAndSetSemantics { }, style = t.body, color = c.quiet)
        },
    ) { ms, cons ->
        val w = cons.maxWidth
        val gap = 8.dp.roundToPx()
        val asks = ms.getOrNull(1)?.maxIntrinsicWidth(Constraints.Infinity) ?: 0
        val beside = ms[0].maxIntrinsicWidth(Constraints.Infinity) + gap + asks <= w
        val end = ms.getOrNull(1)?.measure(Constraints(maxWidth = w))
        val name = ms[0].measure(Constraints(maxWidth = if (end == null || !beside) w else (w - end.width - gap).coerceAtLeast(0)))
        if (beside) layout(w, maxOf(name.height, end?.height ?: 0)) { name.placeRelative(0, 0); end?.placeRelative(w - end.width, 0) }
        else layout(w, name.height + (end?.height ?: 0)) { name.placeRelative(0, 0); end?.placeRelative(0, name.height) }
    }
}

/**
 * The last line of a card and of a session's box: model and effort at the start, then what it set going; at the end how long ago, and the
 * permission mode's sign, with the isolated session's own beside it. With large letters the second half goes below, and neither is cut.
 */
@Composable
internal fun LastLine(model: String?, effort: String?, ago: String?, mode: Caution?, onTap: () -> Unit, modifier: Modifier = Modifier, isolated: Boolean = false, beside: (@Composable () -> Unit)? = null) {
    val c = Atlas.colors
    val t = Atlas.type
    FlowRow(modifier.fillMaxWidth().clearAndSetSemantics { testTag = "card-foot" }, horizontalArrangement = Arrangement.SpaceBetween, itemVerticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.padding(end = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            val words = listOfNotNull(model, effort).joinToString(" / ")
            if (words.isNotEmpty()) Text(words, Modifier.weight(1f, fill = false).clearAndSetSemantics { testTag = "card-model" }, style = t.body, color = c.second)
            beside?.invoke()
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
            ago?.let { Text(it, Modifier.padding(end = 2.dp).clearAndSetSemantics { testTag = "card-ago" }, style = t.body, color = c.quiet, maxLines = 1) }
            if (isolated) Icon(AtlasIcon.Isolated, tint = c.second, size = 16.dp)
            if (mode != null) ModeSign(mode, onTap, Modifier.testTag("card-freedom"))
        }
    }
}

@Composable
private fun CardLastLine(h: HomeIn, card: HomeCard) {
    val t = Atlas.type
    val c = Atlas.colors
    LastLine(card.model, card.effort, card.lastActive, card.freedomMark, { h.does.home.open(card.server, card.sessionId) }, isolated = card.isolated != null) {
        listOfNotNull(card.pulls, card.shells).forEach { Text(it, Modifier.clearAndSetSemantics { testTag = "card-set-going" }, style = t.body, color = c.quiet, maxLines = 1) }
        card.hanging?.takeIf { it.shown }?.let { under -> TreeKey(under) { h.does.home.foldHanging(card.server, card.sessionId, !under.folded) } }
    }
}

/** "isolated", and what it may reach. */
@Composable
internal fun IsolatedLine(reach: String, modifier: Modifier = Modifier) = Text(nebrio.isolated.WordsIsolated.isolatedSmall + " · " + reach, modifier, style = Atlas.type.body, color = Atlas.colors.second)

/** Ended sessions, each under the one that started it, joined to it by the drawn line. */
@Composable
fun EndedTree(h: HomeIn, items: List<EndedItem>, at: Int) {
    val item = items[at]
    if (item.depth == 0) EndedItemView(h, Same(item))
    else TreeRow((1..item.depth).map { d -> items.drop(at + 1).takeWhile { it.depth >= d }.any { it.depth == d } }, gapAbove = Metrics.rowGap) { EndedItemView(h, Same(item)) }
}

/** An ended session, on the ended side; dimmed where it stands only for one under it. */
@Composable
fun EndedItemView(h: HomeIn, ended: Same<EndedItem>, modifier: Modifier = Modifier) {
    val item = ended.v
    val c = Atlas.colors
    val t = Atlas.type
    val spoken = nebrio.manage.WordsCommon.sentences(item.title.text, item.under?.let(WordsHanging::beneath), item.project, item.computer, item.line, item.last?.text, if (item.dimmed) WordsHanging.notFound else null)
    Card(modifier.alpha(if (item.dimmed) FADED else 1f).semantics { contentDescription = spoken }, onClick = { h.does.home.open(item.server, item.sessionId) }) {
        Column(Modifier.clearAndSetSemantics { }, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(verticalAlignment = Alignment.Top, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                item.how?.let { StateTag(nebrio.screens.talk.bandState(it), Modifier.padding(top = 2.dp)) }
                CardFirstLine(item.title.text, Modifier.weight(1f), place = item.computer)
            }
            // Each line says only what those above it haven't.
            val (project, line, last) = atlas.saidOnce(listOf(item.title.text, item.computer, item.project, if (item.how == null) item.line else item.says, item.last?.text)).drop(2)
            project?.let { Text(it, style = t.body, color = c.quiet) }
            line?.let { Text(it, style = t.body, color = c.second) }
            if (last != null) item.last?.let { ShownLine(it, c.second) }
        }
    }
}

/** A match found inside a conversation: the sentence around it with the words marked, who said it, and the day. */
@Composable
fun FoundView(h: HomeIn, found: Same<Found>, modifier: Modifier = Modifier) {
    val f = found.v
    val c = Atlas.colors
    val t = Atlas.type
    val spoken = nebrio.manage.WordsCommon.sentences(f.title.text, f.under.lastOrNull()?.let(WordsHanging::beneath), f.project, f.computer, f.who, f.extract, f.day)
    // Whom it stands under is no find itself: a dimmed name each, one step further in.
    Column(modifier) {
      f.under.forEachIndexed { d, name -> UnderName(d) { Text(name, Modifier.alpha(FADED).clearAndSetSemantics { testTag = "found-under" }, style = t.body, color = c.second, maxLines = 1) } }
      UnderName(f.under.size) { Card(Modifier.semantics { contentDescription = spoken }, onClick = { h.does.home.open(f.server, f.sessionId) }) {
        Column(Modifier.clearAndSetSemantics { }, verticalArrangement = Arrangement.spacedBy(6.dp)) {
            CardFirstLine(f.title.text, place = f.computer, age = f.day)
            atlas.notAgain(f.project, f.title.text, f.computer)?.let { Text(it, style = t.body, color = c.quiet) }
            Text(f.who, style = t.strong, color = c.second)
            MarkedText(f.extract, f.marks)
        }
      } }
    }
}

/** [content] [depth] steps under something, at the end of its line. */
@Composable
private fun UnderName(depth: Int, content: @Composable () -> Unit) =
    if (depth == 0) content() else TreeRow(List(depth) { false }, gapAbove = 0.dp, content = content)

/** A notice above the list (Home's own, or an account's trouble, drawn by Home). */
@Composable
fun NoticeView(h: HomeIn, item: Same<NoticeCard>, modifier: Modifier = Modifier, onServerPage: Boolean = false) {
    val n = item.v
    // On the server's own page a way to that page would lead nowhere.
    val actions = if (onServerPage) n.actions.filterNot { it.does == NoticeAction.Does.OpenServerPage || it.trouble?.does == nebrio.manage.TroubleAction.Does.OpenServerPage } else n.actions
    val closer = n.closer
    var near by remember(n.key) { mutableStateOf(false) }
    val open = closer?.takeIf { near }
    val alarm = n.kind == NoticeCard.Kind.VersionsApart || n.kind == NoticeCard.Kind.Unpaired
    NoticeBox(
        n.title, n.lines + open?.lines.orEmpty(), n.countdown ?: open?.countdown, n.urgent, alarm, nebrio.manage.WordsCommon.sentences(listOf(n.spoken) + open?.lines.orEmpty()),
        (actions + open?.actions.orEmpty()).map { a -> a.label to { actOnNotice(h, n, a) } } + listOfNotNull(closer?.takeIf { !near }?.let { it.label to { near = true } }),
        modifier,
        putAwayLabel = if (n.canPutAway) WordsHome.putAwaySpoken(n.title) else null,
        onPutAway = if (n.canPutAway) ({ h.does.home.putAway(n.key) }) else null,
        theirs = n.kind == NoticeCard.Kind.ServerSays,
    )
}

/** A notice the person has read, at the foot of the list: its title, and a press has it whole again above the list. */
@Composable
fun ReadLine(h: HomeIn, notice: NoticeCard, modifier: Modifier = Modifier) =
    LinkRow(notice.title, { h.does.home.bringBack(notice.key) }, modifier.testTag("read-notice").semantics { onClick(WordsHome.bringBack, null) }, icon = AtlasIcon.Info)
