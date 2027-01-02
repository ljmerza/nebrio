package nebrio.screens.talk
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.boundsInWindow
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import atlas.Atlas
import atlas.AtlasIcon
import atlas.Button
import atlas.ButtonKind
import atlas.ChoiceGroup
import atlas.CodeBlock
import atlas.CodeKind
import atlas.CommandBox
import atlas.ChangedLines
import atlas.Icon
import atlas.IconKey
import atlas.InputKind
import atlas.Metrics
import atlas.Note
import atlas.NoteKind
import atlas.Panel
import atlas.OneOf
import atlas.Segments
import atlas.Sheet
import atlas.Text
import atlas.TextInput
import atlas.TickRow
import atlas.codeStyle
import kotlinx.coroutines.launch
import nebrio.home.WordsAlerts
import nebrio.home.WordsHomeFrame
import nebrio.home.WordsPairing
import nebrio.manage.WordsCommon
import nebrio.model.asks.AnswerKind
import nebrio.model.asks.MenuPress
import nebrio.model.asks.RuleScope
import nebrio.model.common.AskId
import nebrio.screens.parts.Answers
import nebrio.screens.parts.Blocks
import nebrio.screens.parts.MdActions
import nebrio.screens.parts.PressNote
import nebrio.screens.parts.Question
import nebrio.screens.parts.SheetTitle
import nebrio.screens.parts.rows
import nebrio.speaking.FieldPicture
import nebrio.talk.AskButton
import nebrio.talk.AskPicture
import nebrio.talk.Undertaking
import nebrio.talk.MenuPicture
import nebrio.talk.Press
import nebrio.talk.QuestionPicture
import nebrio.talk.ViewedPicture
import nebrio.talk.WordsTalkFrame

/** The asks at the end of the chat: the most urgent whole, the rest counted, all of them a tap away; allowing several. */
@Composable
internal fun AskStack(p: ViewedPicture, does: SessionDoes, ui: PaneState) {
    val a = p.asks
    // An ask shown whole with a secret in it isn't for a screenshot.
    nebrio.screens.parts.KeptHidden(a.secure)
    Column(Modifier.fillMaxWidth().padding(horizontal = Metrics.screenEdge), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        a.cards.firstOrNull()?.let { AskCardView(it, does, ui, p.header.connection != null) }
        for (b in a.below) BelowView(b, does)
        // How many more wait and the press that shows them: side by side while both fit whole, else one under the other.
        if (a.cards.size > 1) atlas.FillFlow(Modifier.fillMaxWidth()) {
            Box(contentAlignment = Alignment.CenterStart) { Text(WordsAlerts.widgetOthers(a.cards.size - 1), Modifier.padding(vertical = 8.dp), style = Atlas.type.strong, color = Atlas.colors.yoursNow) }
            Button(WordsTalkFrame.seeAll, { ui.everyAsk = true }, Modifier.focusPlace(ui), kind = ButtonKind.Outline)
        } else if (a.allowManyWords != null) Row(verticalAlignment = Alignment.CenterVertically) {
            Spacer(Modifier.weight(1f))
            Button(WordsTalkFrame.seeAll, { ui.everyAsk = true }, Modifier.focusPlace(ui), kind = ButtonKind.Outline)
        }
    }
}

/**
 * Every open ask listed whole, each answerable, and allowing the lot (VS-3): that press stands after the last of them and
 * goes to the first whose end wasn't in sight yet, until there is none; then it asks once, showing what it would allow again.
 * One that comes meanwhile takes the question away: it was asked about others.
 */
@Composable
internal fun AllAsksSheet(p: ViewedPicture, does: SessionDoes, ui: PaneState) {
    val a = p.asks
    val tools = a.cards.filter { it.kind == AskPicture.Kind.Tool && it.action?.let { a -> a.whole && !a.cleaned } == true }
    val ids = tools.map { it.id }
    var asked by remember { mutableStateOf<List<AskId>?>(null) }
    val seen = remember(ui.everyAsk) { mutableStateListOf<AskId>() }
    val ends = remember { mutableMapOf<AskId, BringIntoViewRequester>() }
    val scope = rememberCoroutineScope()
    val all = a.cards.size + a.below.size
    Sheet(ui.everyAsk && all > 0, { ui.everyAsk = false }, title = nebrio.home.WordsHome.needYou(all)) {
        SheetTitle(nebrio.home.WordsHome.needYou(all))
        for (s in a.settled) Text(s, color = Atlas.colors.second)
        for (card in a.cards) key(card.id) {
            AskCardView(card, does, ui, p.header.connection != null)
            Spacer(Modifier.fillMaxWidth().height(EndMark).bringIntoViewRequester(ends.getOrPut(card.id) { BringIntoViewRequester() })
                .onGloballyPositioned { if (it.boundsInWindow().height > 0f && card.id !in seen) seen += card.id })
        }
        for (b in a.below) BelowView(b, does)
        if (a.allowManyWords != null) {
            Button(a.allowManyWords!!, {
                val next = ids.firstOrNull { it !in seen }
                if (next == null) asked = ids else scope.launch { ends[next]?.bringIntoView() }
            }, Modifier.fillMaxWidth().testTag(AskTags.allowMany), kind = ButtonKind.Main, enabled = a.allowMany.can, busy = a.allowManyPress == Press.OnItsWay)
            a.allowMany.why?.let { Text(it, color = Atlas.colors.second) }
        }
        PressNote(a.allowManyPress)
    }
    Question(
        asked != null && asked == ids, WordsTalkFrame.allowManyTitle, a.allowManyWords ?: "", WordsPairing.cancel,
        onYes = { asked = null; does.asks.allowMany() }, onNo = { asked = null }, body = WordsTalkFrame.allowManyBody,
    ) { for (t in tools) { Text(t.action!!.verb, style = Atlas.type.strong); ActionWhole(t.action!!) } }
}

/** What can be answered only in a session under this one: whose it is, what it wants, and the way there. */
@Composable
private fun BelowView(b: nebrio.talk.BelowPicture, does: SessionDoes) {
    Panel(Modifier.testTag(AskTags.below).semantics { contentDescription = b.spoken }, outline = Atlas.colors.yoursNow) {
        Text(b.words.text, style = Atlas.type.title)
        Text(b.whose, style = Atlas.type.body, color = Atlas.colors.second)
        Button(nebrio.home.WordsHome.open, { does.openRelative(b.session) }, Modifier.fillMaxWidth(), answer = true)
    }
}

/** What stands under an ask to know that its end was in sight: the least that has a height on every screen. */
private val EndMark = 1.dp

/**
 * One ask: who asks, exactly what would be done, whole and never cut, and the answers, in sight
 * together. What each answer does is said to a screen reader with its button, and shown on asking (the ⓘ key), with
 * why it asked and the way to refuse with a word.
 */
@Composable
internal fun AskCardView(card: AskPicture, does: SessionDoes, ui: PaneState, /** The session says already that its computer can't be reached. */ apart: Boolean = false) {
    val c = Atlas.colors
    val t = Atlas.type
    val busy = card.press == Press.OnItsWay
    val explained = card.id in ui.explained
    Panel(Modifier.testTag(AskTags.card), outline = c.yoursNow) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(Modifier.weight(1f).semantics(mergeDescendants = true) { contentDescription = card.spoken }, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                // That it needs the person the session's tag says, above; here is what it asks, and which sub-agent does.
                Column(Modifier.weight(1f)) {
                    Text(card.title, style = t.title)
                    card.whose?.let { Text(it, style = t.body, color = c.second) }
                }
            }
            if (card.buttons.isNotEmpty()) IconKey(AtlasIcon.Info, { if (explained) ui.explained.remove(card.id) else ui.explained.add(card.id) }, Modifier.focusPlace(ui),
                label = if (explained) WordsTalkFrame.hideAnswersDo else WordsTalkFrame.whatAnswersDo, lit = explained, small = true, bare = true, iconSize = 18.dp, tint = c.second)
        }
        // Work on the computer itself: what a yes means in the app's words, what the agent claims, and then its task.
        card.means?.let { Text(it, style = t.strong) }
        if (card.kind == AskPicture.Kind.Outside) card.why?.let { Text(it) }
        card.action?.let { a ->
            // A task is words, not a command: said whose they are, with the mark of what somebody says.
            if (card.kind == AskPicture.Kind.Outside) { Text(a.verb, style = t.body, color = c.second); CommandBox(a.what); if (a.cleaned) Note(NoteKind.Warning, WordsTalkFrame.cleaned) }
            else ActionWhole(a)
        }
        card.plan?.let { Blocks(it, MdActions({ u -> does.chat.link(u) }, null, does.chat::copyText)) }
        if (card.questions.isNotEmpty()) Questions(card, does, ui)
        card.silence?.let { Text(it, style = t.body, color = c.yoursNow) }
        card.leftStack?.let { Text(it, color = c.second) }
        card.atTerminal?.let { Note(NoteKind.Info, it) }
        card.canAnswer.why?.takeIf { !apart }?.let { Text(it, color = c.second) }
        PressNote(card.press)
        AskButtons(card, does, ui, enabled = card.canAnswer.can && !busy, busy = busy)
        if (explained) Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (card.kind != AskPicture.Kind.Outside) card.why?.let { Text(it, color = c.second) }
            for (b in card.buttons) Column { Text(b.label, style = t.strong); Text(WordsCommon.sentences(b.does, b.offer.why), color = c.second) }
            if (card.kind == AskPicture.Kind.Tool && card.buttons.any { it.kind == AnswerKind.Refuse })
                Button(WordsTalkFrame.refuseWithWord, { ui.refuseFor = card.id }, Modifier.fillMaxWidth().focusPlace(ui), kind = ButtonKind.Quiet,
                    enabled = card.canAnswer.can && !busy && card.buttons.first { it.kind == AnswerKind.Refuse }.offer.can)
        }
    }
}

/** What would be done, whole: the command, or the file and its change, or the address and the real site. */
@Composable
internal fun ActionWhole(a: Undertaking) {
    val c = Atlas.colors
    when {
        a.diff != null -> { Text(a.what, style = codeStyle(CodeKind.Path, big = true)); ChangedLines(a.diff!!.rows()) }
        a.extra != null && a.verb.isNotBlank() && a.what.startsWith("http") -> { CommandBox(a.what); Text(a.extra!!, style = Atlas.type.strong) }
        a.extra != null && a.what.startsWith("/") -> { Text(a.what, style = codeStyle(CodeKind.Path, big = true)); CodeBlock(a.extra!!) }
        // The folder it runs in.
        a.extra != null -> { CommandBox(a.what); Text(a.extra!!, style = codeStyle(CodeKind.Path), color = c.second) }
        else -> CommandBox(a.what)
    }
    if (a.cleaned) Note(NoteKind.Warning, WordsTalkFrame.cleaned)
}

/** An ask's answers, in one row under the text (see [Answers]). */
@Composable
private fun AskButtons(card: AskPicture, does: SessionDoes, ui: PaneState, enabled: Boolean, busy: Boolean) {
    val by = card.buttons.associateBy { it.kind }
    fun can(k: AnswerKind) = enabled && by[k]?.offer?.can == true
    /** Each answer says what it does to a screen reader, with its label. */
    fun saysWhat(b: AskButton): Modifier = Modifier.semantics { contentDescription = WordsCommon.sentences(b.label, b.does) }
    fun no(b: AskButton?, onNo: () -> Unit): (@Composable () -> Unit)? = b?.let { {
        val refuses = b.kind == AnswerKind.Refuse
        Button(b.label, onNo, Modifier.fillMaxWidth().then(saysWhat(b)), kind = if (refuses) ButtonKind.Danger else ButtonKind.Outline, icon = AtlasIcon.Close, enabled = can(b.kind), answer = true,
            onLongClick = if (refuses) ({ ui.refuseFor = card.id }) else null)
    } }
    fun yes(b: AskButton?, onYes: () -> Unit): (@Composable () -> Unit)? = b?.let { {
        Button(b.label, onYes, Modifier.fillMaxWidth().then(saysWhat(b)), kind = ButtonKind.Main, icon = AtlasIcon.Check, enabled = can(b.kind), busy = busy, answer = true)
    } }
    when (card.kind) {
        AskPicture.Kind.Tool -> {
            val always = by[AnswerKind.AllowAlways]
            val lookups = by[AnswerKind.AllowLookups]
            // All three in one row; "Always" opens what it reaches before it does anything, and is "Always allow" for the ear.
            Answers(no = no(by[AnswerKind.Refuse]) { does.asks.refuse(card.id) }, yes = yes(by[AnswerKind.AllowOnce]) { does.asks.allowOnce(card.id) }, further = always?.let { {
                Button(WordsTalkFrame.alwaysKey, { ui.alwaysFor = card.id }, Modifier.fillMaxWidth().focusPlace(ui, "always-${card.id}").then(saysWhat(it)), kind = ButtonKind.Outline, enabled = can(AnswerKind.AllowAlways), answer = true)
            } }, more = lookups?.let { {
                Button(it.label, { does.asks.allowLookups(card.id) }, Modifier.fillMaxWidth().then(saysWhat(it)), kind = ButtonKind.Outline, enabled = can(AnswerKind.AllowLookups), answer = true)
            } })
        }
        // Outside its container it is refused or allowed once; allowing is the owner's, asked for by the core.
        AskPicture.Kind.Outside -> Answers(no = no(by[AnswerKind.Refuse]) { does.asks.refuse(card.id) }, yes = yes(by[AnswerKind.AllowOnce]) { does.asks.allowOnce(card.id) })
        AskPicture.Kind.Plan -> Answers(no = no(by[AnswerKind.PlanOn]) { ui.keepPlanningFor = card.id }, yes = yes(by[AnswerKind.PlanIsGood]) { does.asks.acceptPlan(card.id) })
        AskPicture.Kind.Questions -> Unit // in the questions' own steps
        AskPicture.Kind.Unrecognised -> Unit
    }
}

/** A group of questions worked through in steps; it goes only when each has an answer. */
@Composable
private fun Questions(card: AskPicture, does: SessionDoes, ui: PaneState) {
    val c = Atlas.colors
    val t = Atlas.type
    val n = card.questions.size
    val step = (ui.questionStep[card.id] ?: 0).coerceIn(0, n - 1)
    val q: QuestionPicture = card.questions[step]
    val enabled = card.canAnswer.can && card.press != Press.OnItsWay
    listOfNotNull(q.header, if (n > 1) "${step + 1}/$n" else null).takeIf { it.isNotEmpty() }?.let { Text(it.joinToString(" · "), style = t.strong) }
    Text(q.text, style = t.title, heading = true)
    // Right above what is to be ticked, where the hand is about to choose: how many. A question without choices has nothing to tick.
    if (q.options.isNotEmpty()) Text(if (q.multiple) WordsTalkFrame.chooseAny else WordsTalkFrame.chooseOne, Modifier.testTag("question-how-many"), color = c.second)
    ChoiceGroup {
        for (o in q.options) {
            if (q.multiple) TickRow(o.label, o.picked, { does.asks.pick(card.id, q.id, o.index) }, subtitle = o.description, enabled = enabled)
            else OneOf(o.picked, { does.asks.pick(card.id, q.id, o.index) }, enabled = enabled) {
                Column(Modifier.weight(1f)) {
                    Text(o.label, style = t.strong, color = if (o.picked) c.go else c.words)
                    o.description?.let { Text(it, color = c.second) }
                }
                if (o.picked) Icon(AtlasIcon.Check, tint = c.go, size = 18.dp)
            }
        }
    }
    val own = remember(card.id, q.id) { does.asks.own(card.id, q.id) }
    val field = q.speaking?.takeIf { q.takesOwn && !q.secret }?.let { FieldPicture(q.own.orEmpty(), it) }
    val by = card.buttons.associateBy { it.kind }
    val goes = if (step < n - 1) WordsTalkFrame.next else by[AnswerKind.Answer]?.label.orEmpty()
    // A secret is typed covered, and nobody listens to it.
    if (q.takesOwn && q.secret) key(card.id, q.id) {
        TextInput(q.own.orEmpty(), { own.type(it) }, Modifier.testTag("question-secret"), label = WordsTalkFrame.secretAnswer, kind = InputKind.Secret, enabled = enabled)
    }
    if (field != null) key(card.id, q.id) { SpokenInput(field, own, does.speaking, goes, label = if (q.options.isEmpty()) WordsTalkFrame.onlyWords else WordsTalkFrame.freeWords, lines = InputKind.Lines(1, 4), enabled = enabled) }
    // The key that goes on is held to speak; while somebody speaks, the bar over the box is in its place.
    val hold = if (field != null && enabled) ({ own.hold() }) else null
    if (field?.speaking?.speaking == true) return
    // Nothing chosen and nothing written: there is no answer to send yet, but the key can be held, and pressed it says so.
    val onlyHeld = field != null && field.text.isBlank() && enabled && field.speaking.canHold && q.options.none { it.picked }
    val whole = Modifier.fillMaxWidth()
    Answers(
        yes = if (step < n - 1) ({ Button(WordsTalkFrame.next, { ui.questionStep[card.id] = step + 1 }, whole, kind = ButtonKind.Main, answer = true, onLongClick = hold, holdLabel = field?.speaking?.hold) })
            else by[AnswerKind.Answer]?.let { a -> { Button(a.label, { if (!a.offer.can) own.pressedEmpty() else does.asks.sendAnswers(card.id) }, whole, kind = ButtonKind.Main, icon = AtlasIcon.Check, answer = true, enabled = enabled && (a.offer.can || onlyHeld), busy = card.press == Press.OnItsWay, onLongClick = hold, holdLabel = field?.speaking?.hold) } },
        no = if (step > 0) ({ Button(WordsHomeFrame.iconBack, { ui.questionStep[card.id] = step - 1 }, whole, answer = true) })
            else by[AnswerKind.Decline]?.let { d -> { Button(d.label, { does.asks.decline(card.id) }, whole, icon = AtlasIcon.Close, answer = true, enabled = enabled && d.offer.can) } },
    )
}

/** The sheets an ask opens: allowing from now on (the rule as it will be written, where it holds), a word with a no. */
@Composable
internal fun AskSheets(p: ViewedPicture, does: SessionDoes, ui: PaneState) {
    val always = p.asks.cards.firstOrNull { it.id == ui.alwaysFor }
    Sheet(always != null, { ui.alwaysFor = null }, title = WordsTalkFrame.allowAlwaysTitle) {
        if (always != null) key(always.id) { FromNowOn(always) { rule, scope -> does.asks.allowAlways(always.id, rule, scope); ui.alwaysFor = null } }
    }
    val refusing = p.asks.cards.firstOrNull { it.id == ui.refuseFor }
    NoteSheet(refusing, AnswerKind.Refuse, WordsTalkFrame.refuseWithWord, ButtonKind.Danger, does, onDismiss = { ui.refuseFor = null }, hint = WordsTalkFrame.refuseWordHint) { does.asks.refuseWithNote(it) }
    val planning = p.asks.cards.firstOrNull { it.id == ui.keepPlanningFor }
    NoteSheet(planning, AnswerKind.PlanOn, WordsTalkFrame.keepPlanningWithNote, ButtonKind.Main, does, onDismiss = { ui.keepPlanningFor = null }) { does.asks.keepPlanningWithNote(it) }
}

/**
 * Allowing from now on: the rule as it will be written, offered by the agent and as it could be wider or narrower, and where
 * it holds. What was chosen stands only while it is offered: another rule may hold in fewer places.
 */
@Composable
private fun ColumnScope.FromNowOn(card: AskPicture, allow: (String, RuleScope) -> Unit) {
    var chosen by remember { mutableStateOf<String?>(null) }
    var place by remember { mutableStateOf<RuleScope?>(null) }
    val ways = card.rules.flatMap { r -> (listOf(r.rule to null) + r.wider.map { it to WordsTalkFrame.wider } + r.narrower.map { it to WordsTalkFrame.narrower }).map { (text, how) -> RuleWay(text, how, r.scopes) } }
    val way = ways.firstOrNull { it.rule == chosen } ?: ways.firstOrNull()
    val places = way?.places.orEmpty()
    val at = place?.takeIf { it in places } ?: places.firstOrNull()
    SheetTitle(WordsTalkFrame.allowAlwaysTitle)
    card.action?.let { CommandBox(it.what) }
    Text(WordsTalkFrame.rule, style = Atlas.type.strong)
    ChoiceGroup {
        for (w in ways) OneOf(w === way, { chosen = w.rule }) {
            Column(Modifier.weight(1f)) {
                Text(w.rule, style = Atlas.type.input)
                w.how?.let { Text(it, style = Atlas.type.body, color = Atlas.colors.quiet) }
            }
        }
    }
    if (at != null) {
        Text(WordsTalkFrame.where, style = Atlas.type.strong)
        Segments(places.map(WordsTalkFrame::scope), places.indexOf(at), { place = places[it] })
    }
    Button(WordsTalkFrame.allowAlwaysTitle, { if (way != null && at != null) allow(way.rule, at) }, Modifier.fillMaxWidth(), kind = ButtonKind.Main, enabled = at != null && card.canAnswer.can)
}

/** A rule that can be chosen: itself, whether it is wider or narrower than the one offered, and where it may hold. */
private class RuleWay(val rule: String, val how: String?, val places: List<RuleScope>)

/** A word to go with an answer: typed or spoken. The key that answers may be pressed without one. */
@Composable
private fun NoteSheet(card: AskPicture?, answer: AnswerKind, title: String, kind: ButtonKind, does: SessionDoes, onDismiss: () -> Unit, hint: String = WordsTalkFrame.note, onGo: (AskId) -> Unit) {
    Sheet(card != null, onDismiss, title = title) {
        val note = card?.note ?: return@Sheet
        val box = remember(card.id) { does.asks.note(card.id) }
        SheetTitle(title)
        val goes = card.buttons.firstOrNull { it.kind == answer }?.label ?: ""
        SpokenInput(note, box, does.speaking, goes, label = hint)
        if (!note.speaking.speaking) Button(goes, { onGo(card.id); onDismiss() }, Modifier.fillMaxWidth(), kind = kind, enabled = card.canAnswer.can,
            onLongClick = { box.hold() }, holdLabel = note.speaking.hold)
    }
}

/** While the session's terminal waits for a choice: the question, a row for each option to press here instead, and the way to that terminal. */
@Composable
internal fun MenuCardView(m: MenuPicture, does: SessionDoes, ui: PaneState) {
    val c = Atlas.colors
    val t = Atlas.type
    val enabled = m.can.can
    Box(Modifier.padding(horizontal = Metrics.screenEdge)) {
        Panel(outline = c.yoursNow) {
            Text(WordsTalkFrame.menuTag, Modifier.semantics { contentDescription = m.spoken }, style = t.strong, color = c.yoursNow)
            Text(WordsTalkFrame.shown(m.question), style = t.title, heading = true)
            m.steps?.let { s -> Segments(s.titles, s.index, { does.asks.press(MenuPress.Step(it)) }, enabled = { enabled }) }
            ChoiceGroup {
                for (o in m.options) {
                    val sub = listOfNotNull(o.description?.let(WordsTalkFrame::shown), if (o.current) WordsTalkFrame.current else null).joinToString(" · ").ifEmpty { null }
                    if (m.multiple) TickRow(WordsTalkFrame.shown(o.label), o.checked == true, { does.asks.press(MenuPress.Toggle(o.index)) }, subtitle = sub, enabled = enabled)
                    else OneOf(o.current, { does.asks.press(MenuPress.Pick(o.index)) }, enabled = enabled) {
                        Column(Modifier.weight(1f)) {
                            Text(WordsTalkFrame.shown(o.label), style = t.strong, color = if (o.current) c.go else c.words)
                            sub?.let { Text(it, color = c.second) }
                        }
                    }
                }
            }
            if (m.multiple) Button(WordsTalkFrame.submit, { does.asks.press(MenuPress.Submit) }, Modifier.fillMaxWidth(), kind = ButtonKind.Main, enabled = enabled, busy = m.press == Press.OnItsWay)
            m.more?.let { Text(it, color = c.second) }
            m.answersItself?.let { Text(it, color = c.yoursNow) }
            m.can.why?.let { Text(it, color = c.second) }
            PressNote(m.press)
            if (ui.offers(nebrio.model.device.PaneContent.Terminal)) Button(WordsTalkFrame.openTerminal, { does.openPane(nebrio.model.device.PaneContent.Terminal) }, Modifier.fillMaxWidth(), icon = AtlasIcon.Terminal)
        }
    }
}
