package nebrio.talk

import kotlinx.coroutines.flow.first
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.CoroutineStart
import nebrio.platform.*
import androidx.compose.runtime.Immutable
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.launch
import nebrio.model.chat.ChatCopy
import nebrio.model.chat.ChatEntry
import nebrio.model.chat.ConversationRef
import nebrio.model.chat.StepState
import nebrio.model.chat.WorkKind
import nebrio.model.common.EntryId
import nebrio.model.common.HelperId
import nebrio.model.common.MessageId
import nebrio.model.common.Outcome
import nebrio.model.common.SessionId
import nebrio.model.sessions.AttachmentRef
import nebrio.model.wire.OpenWeb
import nebrio.sending.RequestIds

/**
 * The chat of a session: every entry as a typed row, runs of small steps folded,
 * following the end, older pages, what came while the person was away, links shown whole before they open (VS-28),
 * copying. A chat the phone holds from before is read from disk while the server is away, marked as not live.
 */
class ChatPart internal constructor(private val screen: ViewedSession) {
    private val talk get() = screen.talk
    private val cache = ChatCache(talk.files)
    private val refFlow = MutableStateFlow(ConversationRef(screen.idFlow.value, screen.helper))
    private val copyFlow = MutableStateFlow<ChatCopy?>(null)
    internal fun entries(): ChatCopy? = copyFlow.value
    private var following: Job? = null
    private val openFolds = MutableStateFlow<Set<EntryId>>(emptySet())
    private val closedFolds = MutableStateFlow<Set<EntryId>>(emptySet())
    private val olderPress = MutableStateFlow<Press>(Press.Idle)
    private val atEndFlow = MutableStateFlow(true)
    /** Entries the person had seen (by order) when they left the end: what's below is "new". */
    @Volatile private var seenOrder: Long = Long.MIN_VALUE
    private val linkFlow = MutableStateFlow<LinkCheck?>(null)

    internal fun start() {
        follow(refFlow.value, newest = screen.helper != null)
        listOf(openFolds, closedFolds, olderPress, atEndFlow, linkFlow, refFlow).forEach { f -> screen.scope.launch { f.collect { screen.poke() } } }
    }

    private fun follow(ref: ConversationRef, newest: Boolean = false) {
        following?.cancel()
        val srv = screen.srv ?: run { copyFlow.value = cache.load(screen.server, ref, talk.clock.now()); return }
        // A helper's page is asked for anew while connected: a kept copy would be brought up from where it stopped, page by page.
        if (newest && talk.live(screen.server)) { copyFlow.value = null; attach(ref, null, newest = true); return }
        val saved = srv.chats.copy(ref)?.value ?: cache.load(screen.server, ref, talk.clock.now())
        copyFlow.value = saved
        if (!talk.live(screen.server) && saved != null) {
            // Not connected: read what is kept, and follow once the server is back (CS-62: nothing is said before).
            // Begun only once it is [following]: a computer that comes back in this very moment is followed too.
            val waits = screen.scope.launch(start = CoroutineStart.LAZY) { srv.view.first { it.live }; ensureActive(); attach(ref, saved) }
            following = waits; waits.start()
            return
        }
        attach(ref, saved)
    }

    private fun attach(ref: ConversationRef, saved: ChatCopy?, newest: Boolean = false) {
        val srv = screen.srv ?: return
        show(ref, if (newest) srv.chats.followNewest(ref) else srv.chats.follow(ref, saved))
    }

    /** Draws every copy of [ref] from now on, in place of what was followed before, and keeps each whole one on disk. */
    private fun show(ref: ConversationRef, copies: StateFlow<ChatCopy>) {
        following?.cancel()
        following = screen.scope.launch {
            copies.collect { c ->
                // Only the conversation on screen is drawn: a copy of the one left a moment ago that was
                // already on its way doesn't land over the new one.
                if (refFlow.value != ref) return@collect
                copyFlow.value = c
                if (c.state == ChatCopy.State.Ready && c.cursor != null) cache.save(c, talk.clock.now())
                screen.poke()
            }
        }
    }

    internal fun stop() {
        following?.cancel()
        screen.srv?.chats?.unfollow(refFlow.value)
    }

    internal fun turnTo(id: SessionId) {
        stop()
        refFlow.value = ConversationRef(id, null)
        seenOrder = Long.MIN_VALUE
        atEndFlow.value = true
        follow(refFlow.value)
    }

    /** The conversation shown: the session's own, or one helper's (read only). */
    val conversation: StateFlow<ConversationRef> get() = refFlow

    // ---- what the person does

    /** Opens a helper's own conversation, read only. */
    fun openHelper(helper: HelperId) {
        // One whose work an isolated session does has said nothing itself: that session is opened, and where there is none, nothing.
        copyFlow.value?.entries.orEmpty().firstNotNullOfOrNull { e -> (e as? ChatEntry.Helper)?.takeIf { it.helperId == helper }?.turnedInto }?.let { t ->
            t.sessionId?.let { talk.whereabouts.open(nebrio.model.device.LastScreen.Screen.Session(screen.server, it)) }
            return
        }
        stop()
        val ref = ConversationRef(screen.idFlow.value, helper)
        refFlow.value = ref
        // At its newest message every time, wherever the last look had stopped.
        seenOrder = Long.MIN_VALUE
        atEndFlow.value = true
        follow(ref, newest = true)
    }
    /** Back to the session's own conversation. */
    fun closeHelper() = turnTo(screen.idFlow.value)

    fun openFold(first: EntryId) { openFolds.value += first; closedFolds.value -= first }
    fun closeFold(first: EntryId) { openFolds.value -= first; closedFolds.value += first }

    /** The person scrolled: at the end the chat follows new entries; away from it, they gather below as "new". */
    fun scrolled(atEnd: Boolean) {
        if (!atEnd && atEndFlow.value) seenOrder = copyFlow.value?.entries?.maxOfOrNull { it.order } ?: Long.MIN_VALUE
        atEndFlow.value = atEnd
    }
    fun jumpToEnd() = scrolled(true)

    /** Older entries (`chat.page`); asked only while connected. */
    fun older() {
        val srv = screen.srv ?: return
        if (!talk.live(screen.server)) { olderPress.value = Press.Failed(Words.notConnectedNothingSent(screen.input().serverName)); return }
        if (olderPress.value == Press.OnItsWay) return
        olderPress.value = Press.OnItsWay
        screen.scope.launch {
            val end = when (val o = srv.chats.olderPage(refFlow.value)) {
                is Outcome.Succeeded -> Press.Idle
                is Outcome.Refused -> Press.Failed(Words.refusal(o.refusal))
                is Outcome.NotKnown -> Press.Failed(Words.olderNotFetched())
            }
            // Only over its own mark: what a later press was told, once the computer was away, stays to be read.
            olderPress.compareAndSet(Press.OnItsWay, end)
        }
    }

    /** A command as it is typed. Its name comes with its `/` (PROTOCOL, `commands.list`), and with empty words where it had none. */
    private fun commandLine(e: ChatEntry.Command): String = listOfNotNull(SlashCommands.written(e.name), e.args?.takeIf { it.isNotBlank() }).joinToString(" ")

    /** Copies an entry's text: a reply as written, a step's output, a person's message. */
    fun copy(entry: EntryId) {
        val e = copyFlow.value?.entries?.firstOrNull { it.id == entry } ?: return
        val text = when (e) {
            is ChatEntry.Chart -> e.fallback
            is ChatEntry.Command -> listOfNotNull(commandLine(e), e.output?.text).joinToString("\n")
            is ChatEntry.Person -> e.text
            is ChatEntry.Reply -> e.markdown
            is ChatEntry.Shell -> listOfNotNull(e.line, e.output?.text).joinToString("\n")
            is ChatEntry.Tool -> e.output?.text ?: e.summary.text
            else -> return
        }
        talk.platform.clipboard.copy(text)
        talk.notes.say(Words.copied())
    }

    /** Copies one block of a reply: a code block as its code, a table as tab-separated rows. */
    fun copyBlock(entry: EntryId, index: Int) {
        val e = copyFlow.value?.entries?.firstOrNull { it.id == entry } as? ChatEntry.Reply ?: return
        val b = Md.parse(e.markdown, e.writing).getOrNull(index) ?: return
        val text = when (b) {
            is Block.Code -> b.text
            is Block.Table -> b.copyText
            is Block.Diff -> b.lines.joinToString("\n") { it.text }
            else -> Md.plainBlocks(listOf(b))
        }
        talk.platform.clipboard.copy(text)
        talk.notes.say(Words.copied())
    }

    /** Copies [text]: a diagram's, which may stand in a plan or a side answer as well as in a reply. */
    fun copyText(text: String) { talk.copyText(text) }

    /** A link was pressed: nothing opens yet; the whole address is shown with where it really goes (VS-28). */
    fun link(url: String) {
        val hosts = screen.input().view?.let { v -> (v.picture?.facts?.addresses.orEmpty().map { it.host } + v.record.directAddresses.map { it.host }).toSet() } ?: emptySet()
        linkFlow.value = LinkCheck(url, Links.judge(url, hosts), Press.Idle)
    }
    fun cancelLink() { linkFlow.value = null }

    /** The person saw the whole address and agreed. A link to the computer opens through the server (`web.open`, VS-29). */
    fun openLink() {
        val c = linkFlow.value ?: return
        when (val t = c.target) {
            is LinkTarget.Web -> { talk.platform.outside.openWeb(t.whole); linkFlow.value = null }
            is LinkTarget.OnComputer -> {
                val asking = c.copy(press = Press.OnItsWay)
                linkFlow.value = asking
                screen.scope.launch {
                    // Only while this very check is still showing: cancelled meanwhile, or another link
                    // pressed, the answer opens nothing and shows nothing.
                    val r = talk.send(screen.server, OpenWeb(RequestIds.next(), OpenWeb.Target.Site(t.port)))
                    if (r is Sent.Ok) { if (linkFlow.compareAndSet(asking, null)) talk.platform.outside.openInApp(r.value.url) }
                    else linkFlow.compareAndSet(asking, c.copy(press = talk.pressOf(r, screen.input().serverName) { Press.Idle }))
                }
            }
            // A picture's path on the computer opens in the viewer, as a picture (`files.open`).
            is LinkTarget.PictureOnComputer -> {
                linkFlow.value = null
                openFile(FileLink(t.path.substringAfterLast('/'), FileTarget.OnComputer(t.path), true, fileOffer(screen.input())))
            }
            else -> linkFlow.value = null
        }
    }

    /**
     * Opens a file named in the chat in the app's viewer: a file read or written in a step, a plan,
     * a file the person sent that is on the computer. Nothing happens when it can't be opened ([FileLink.offer] says why).
     */
    fun openFile(link: FileLink) {
        val target = link.target ?: return
        if (!link.offer.can || !talk.live(screen.server)) return
        talk.viewer?.open(screen.server, target, screen.idFlow.value)
    }

    /**
     * Asks once more for a chat that couldn't be held ([ChatState.NotHeld]): at once while connected; while
     * not, the computer is tried now and the chat is asked for as soon as it answers (nothing is said to it before, CS-62).
     */
    fun tryAgain() {
        val srv = screen.srv ?: return
        val ref = refFlow.value
        if (copyFlow.value?.let { it.state == ChatCopy.State.CouldNotFetch && it.entries.isEmpty() } == false && talk.live(screen.server)) return
        if (!talk.live(screen.server)) talk.connections.connectAgain(screen.server)
        following?.cancel()
        val copies = srv.chats.tryAgain(ref, copyFlow.value)
        copyFlow.value = copies.value
        // Only now, with the chat no longer "not held": a drawing in between took the mark away for good.
        retrying = true
        show(ref, copies)
        screen.poke()
    }
    /** A press of [tryAgain] whose answer hasn't come: shown as on its way while the chat is being fetched. */
    @Volatile private var retrying = false

    // ---- the picture

    internal fun build(i: ViewedSession.Input): ChatPicture {
        val trying = retrying // Before the copy: a press after this line isn't judged by what was there before it.
        val c = copyFlow.value
        val ref = refFlow.value
        val entries = c?.entries.orEmpty().sortedBy { it.order }
        val pending = if (ref.helperId == null) pendingRows(i, entries) else emptyList()
        val rows = rows(entries, i) + pending
        val state = when {
            // Nothing is being fetched while the computer is away; said so, not "loading" for ever.
            c == null || c.state == ChatCopy.State.Fetching && c.entries.isEmpty() -> if (i.live) ChatState.Loading else ChatState.NotHeld(Words.chatNotHeld(i.serverName, desktop = talk.platform.device.desktop))
            c.state == ChatCopy.State.CouldNotFetch && c.entries.isEmpty() -> ChatState.NotHeld(Words.chatCouldNotFetch())
            c.reallyEmpty && pending.isEmpty() -> ChatState.Empty(Words.chatEmpty())
            else -> ChatState.Shown
        }
        val maxOrder = entries.maxOfOrNull { it.order } ?: Long.MIN_VALUE
        val newBelow = if (atEndFlow.value) 0 else entries.count { it.order > seenOrder && (it is ChatEntry.Reply || it is ChatEntry.AskRecord || it is ChatEntry.TurnOver) }
        val lastAt = entries.lastOrNull { it.at != null }?.at
        val stale = c != null && !c.live && entries.isNotEmpty()
        val staleWords = if (!stale) null else Words.chatAsItWas(lastAt?.let { i.local(it) }, i.now)
        val canOlder = when {
            c == null || c.reachedStart -> Offer.no(Words.atStart())
            !i.live -> Offer.no(Words.notConnectedNothingSent(i.serverName))
            else -> Offer.Yes
        }
        val helperName = ref.helperId?.let { h -> entriesHelperName(h, i) }
        // A chat that couldn't be held can be asked for again; on its way while it is fetched.
        if (trying && state != ChatState.Loading) retrying = false
        val tryAgain = if (state is ChatState.NotHeld) Offer.Yes else Offer(false, null)
        val tryAgainPress = if (retrying) Press.OnItsWay else Press.Idle
        return ChatPicture(
            rows = rows, state = state, live = c?.live == true, stale = staleWords, reachedStart = c?.reachedStart == true,
            older = canOlder, olderPress = olderPress.value, atEnd = atEndFlow.value, newBelow = newBelow,
            newWords = if (newBelow > 0) Words.newBelow(newBelow) else null,
            helper = ref.helperId?.let { HelperView(it.value, helperName ?: "", Words.helperReadOnly(), i.summary?.asks.orEmpty().any { a -> a.helper?.id == it }) },
            link = linkFlow.value, lastOrder = maxOrder, tryAgain = tryAgain, tryAgainPress = tryAgainPress,
            quiet = if (ref.helperId == null && c?.live == true) quiet(entries, i) else null,
        )
    }

    private fun entriesHelperName(h: HelperId, i: ViewedSession.Input): String? =
        i.activity?.helpers?.firstOrNull { it.helperId == h }?.purpose?.text

    internal fun afterBuild(i: ViewedSession.Input, p: ChatPicture) {
        // What was shown at the end counts as seen (the list's unread mark).
        if (p.atEnd && p.state == ChatState.Shown && refFlow.value.helperId == null) {
            val last = copyFlow.value?.entries?.mapNotNull { it.at }?.maxOrNull() ?: return
            talk.markSeen(screen.server, i.id, last)
        }
    }

    private fun rows(entries: List<ChatEntry>, i: ViewedSession.Input): List<ChatRow> {
        val lastTurnEnd = entries.lastOrNull { it is ChatEntry.TurnOver }?.order ?: Long.MIN_VALUE
        val out = ArrayList<ChatRow>()
        var run = ArrayList<ChatEntry.Tool>()
        fun flush() {
            if (run.size >= FoldAt) {
                val first = run.first().id
                val open = first in openFolds.value
                val counts = run.groupingBy { it.work }.eachCount()
                val secs = run.mapNotNull { it.seconds?.toLong() }.takeIf { it.size == run.size }?.sum()
                out += ChatRow.Folded(first.value, run.size, Words.foldCounts(counts), secs?.let(Words::seconds), open,
                    if (open) run.map { step(it, lastTurnEnd, i) } else emptyList(), Words.foldSpoken(counts))
            } else run.forEach { out += step(it, lastTurnEnd, i) }
            run = ArrayList()
        }
        for (e in entries) {
            if (e is ChatEntry.Tool && !e.neverFolded && e.state != StepState.Running && e.helperId == null) { run.add(e); continue }
            flush()
            row(e, lastTurnEnd, i)?.let(out::add)
        }
        flush()
        return out
    }

    private fun outputView(o: nebrio.model.chat.Output) = OutputView(Visible.reveal(o.text).text, o.cutAtStart, o.totalChars?.let(Words::chars))
    private fun time(e: ChatEntry, i: ViewedSession.Input): String? = e.at?.let { Words.clockTime(i.local(it), i.now) }

    private fun step(e: ChatEntry.Tool, lastTurnEnd: Long, i: ViewedSession.Input): ChatRow.Step {
        // A step still "running" after its turn ended has stopped: it is never shown as at work.
        val state = if (e.state == StepState.Running && e.order < lastTurnEnd) StepState.Stopped else e.state
        val diff = e.change?.let { ch -> ch.hunks.flatMap { h -> listOf(DiffLine(DiffLine.Kind.Header, h.header)) + h.lines.map { DiffLine.of(Visible.reveal(it).text) } } }
        return ChatRow.Step(
            id = e.id.value, tool = e.tool, work = e.work, summary = e.summary, state = state, stateWords = Words.stepState(state),
            seconds = e.seconds?.toLong()?.let(Words::seconds), failure = e.failure, output = e.output?.let(::outputView),
            opens = stepFile(e, i),
            exitCode = e.exitCode, read = if (e.readLines != null || e.readBytes != null) Words.readAmount(e.readLines, e.readBytes) else null,
            file = e.change?.let { FileChangeView(it.path, Words.changeCounts(it.added, it.removed), diff.orEmpty(), it.cut) },
            time = time(e, i), spoken = Words.stepSpoken(e.summary.text, state),
        )
    }

    /** Not answered yet: it stands among the session's asks, or on the agent's own screen (`stillOpen`, which says only that). */
    private fun waits(e: ChatEntry.AskRecord, i: ViewedSession.Input): Boolean =
        e.settled == null && (e.stillOpen || i.summary?.asks?.any { it.id.value == e.askId } == true)

    /** How the contract names this kind of device: words written on one like it need no note. */
    private val own: String get() = if (screen.talk.platform.device.desktop) "desktop" else "phone"

    private fun asksNow(h: HelperId, i: ViewedSession.Input) = i.summary?.asks?.any { it.helper?.id == h } == true

    private fun row(e: ChatEntry, lastTurnEnd: Long, i: ViewedSession.Input): ChatRow? = when (e) {
        is ChatEntry.AskRecord -> ChatRow.AskRecord(e.id.value, e.askId, e.short, e.settled?.let(Words::settledRecord) ?: if (waits(e, i)) Words.askStillOpen() else Words.askEnded(), waits(e, i), time(e, i),
            when (e.askKind) { "tool" -> ChatRow.AskRecord.RecordKind.Tool; "question" -> ChatRow.AskRecord.RecordKind.Question; "plan" -> ChatRow.AskRecord.RecordKind.Plan; else -> ChatRow.AskRecord.RecordKind.Other })
        is ChatEntry.Chart -> ChatRow.Chart(e.id.value, e.fallback, time(e, i))
        is ChatEntry.Command -> ChatRow.Command(e.id.value, commandLine(e), e.output?.let(::outputView), time(e, i))
        is ChatEntry.Event -> ChatRow.Event(e.id.value, Words.event(e.what, e.by, e.says), time(e, i))
        is ChatEntry.Helper -> e.turnedInto?.let { nebrio.isolated.AsHelper.entry(it, e.state == nebrio.model.sessions.HelperState.Running.wire) }.let { t ->
            val now = i.activity?.helpers?.firstOrNull { it.helperId == e.helperId }
            val running = e.state == nebrio.model.sessions.HelperState.Running.wire
            val took = e.startedAt?.let { from -> (e.endedAt ?: i.serverNow.takeIf { running })?.let { to -> Words.running(((to - from) / 1000).coerceAtLeast(0)) } }
            ChatRow.Helper(e.id.value, e.helperId.value, e.purpose, t?.state ?: Words.helperStateWord(e.state), e.report, time(e, i), t,
                kind = if (t != null) nebrio.isolated.WordsIsolated.session else nebrio.isolated.WordsIsolated.agentKind(e.helperType), took = took,
                tokens = (e.tokens ?: now?.tokens)?.let(nebrio.manage.WordsCommon::tokens), toolUses = e.toolUses?.let(Words::toolUses),
                how = when { asksNow(e.helperId, i) -> ChatRow.Helper.How.AsksYou; t != null && t.session == null || e.state == nebrio.model.sessions.HelperState.Failed.wire -> ChatRow.Helper.How.Failed; running -> ChatRow.Helper.How.Runs; else -> ChatRow.Helper.How.Over }) }
        is ChatEntry.Person -> ChatRow.Person(e.id.value, e.text, e.attachments.map(::attachmentName), e.from.takeIf { it != "app" && it != "person" && it != own }?.let(Words::from), null, e.messageId?.value, time(e, i), Words.personSpoken(e.text),
            files = e.attachments.mapNotNull { personFile(it, i) })
        is ChatEntry.Reply -> {
            val blocks = Md.parse(e.markdown, e.writing)
            ChatRow.Reply(e.id.value, blocks, e.writing, time(e, i), Words.replySpoken(Md.plainBlocks(blocks), e.writing))
        }
        is ChatEntry.Shell -> ChatRow.Command(e.id.value, "! " + e.line, e.output?.let(::outputView), time(e, i))
        is ChatEntry.Thinking -> ChatRow.Thinking(e.id.value, Words.thought(e.seconds))
        is ChatEntry.Tool -> step(e, lastTurnEnd, i)
        is ChatEntry.TurnOver -> ChatRow.AfterTurn(e.id.value, e.seconds?.toLong()?.let(Words::seconds), e.cost?.let { Words.cost(it, e.costSaidByAgent == true, false) }, time(e, i))
        is ChatEntry.Workflow -> ChatRow.Workflow(e.id.value, e.name, e.stage, Words.workflow(e.running, e.done, e.failed),
            agents = workflowAgents(i, e.runId).map { WorkflowAgent(it.helperId.value, it.purpose, Words.helperState(it.state),
                it.startedAt?.takeIf { _ -> it.state == nebrio.model.sessions.HelperState.Running }?.let { from -> Words.running(((i.serverNow - from) / 1000).coerceAtLeast(0)) }) })
        is ChatEntry.Unrecognised -> null // from a newer server: left out, never shown as something else (V-34)
    }

    // ---- files named in the chat

    /** Opening a file here: can while connected and a viewer is there; why not otherwise. */
    private fun fileOffer(i: ViewedSession.Input): Offer = when {
        talk.viewer == null -> Offer(false, null)
        !i.live -> Offer.no(Words.notConnectedNothingSent(i.serverName))
        else -> Offer.Yes
    }

    private fun link(path: String, i: ViewedSession.Input): FileLink {
        val name = path.trimEnd('/').substringAfterLast('/')
        val plan = planName(path)
        val scratch = if (plan == null) scratchName(path) else null
        val target = when {
            plan != null -> FileTarget.Plan(nebrio.model.common.AgentKind.ClaudeCode, plan)
            scratch != null -> FileTarget.Scratch(nebrio.model.common.AgentKind.ClaudeCode, scratch)
            else -> FileTarget.OnComputer(whole(path, i))
        }
        val offer = if (path.any { it.isISOControl() } || name.isEmpty()) Offer.no(Words.fileNotOpenableName()) else fileOffer(i).let { if (i.live) it else Offer(false, null) } // That nothing is reached stands over the chat already.
        return FileLink(name, target, Pictures.named(name), offer)
    }

    /** A step's file: what an edit or write changed, or what a read read (its path is in its summary, PROTOCOL gives no other). */
    private fun stepFile(e: ChatEntry.Tool, i: ViewedSession.Input): FileLink? {
        // The server says which file it was about; the summary is read only for an older one.
        (e.path ?: e.change?.path)?.takeIf { it.isNotBlank() }?.let { return link(it, i) }
        if (e.work != WorkKind.Read || e.summary.cut || e.summary.covered || e.summary.cleaned) return null
        val path = e.summary.text.removePrefix("Read ").takeIf { it != e.summary.text }?.trim() ?: return null
        if (path.isEmpty() || path.contains('\n') || path.contains(' ') && !path.startsWith("/")) return null
        return link(path, i)
    }

    /** A file the person sent: one on the computer opens; an upload can't be fetched back (the computer keeps it for the agent). */
    private fun personFile(a: AttachmentRef, i: ViewedSession.Input): FileLink? = when (a) {
        is AttachmentRef.Upload -> FileLink(a.name, null, a.picture, Offer.no(Words.uploadNotOpenable()))
        is AttachmentRef.ServerFile -> link(a.path, i).copy(name = a.name.ifBlank { a.path.substringAfterLast('/') })
        is AttachmentRef.Unrecognised -> null
    }

    /** A relative path is the session's folder's; `~` is left for the computer to read as its home. */
    private fun whole(path: String, i: ViewedSession.Input): String {
        val folder = i.summary?.projectFolder ?: (i.lookup as? nebrio.model.sessions.Lookup.History)?.item?.projectFolder
        return if (path.startsWith("/") || path.startsWith("~") || folder.isNullOrBlank()) path else FolderWalk.join(folder, path.removePrefix("./"))
    }

    /**
     * The agents at work inside a workflow: the session's helpers that no helper entry of the chat
     * started and that no other helper started. PROTOCOL gives no link from a helper to its workflow, so they are given
     * to a workflow only while it is the only one running.
     */
    internal fun workflowAgents(i: ViewedSession.Input, runId: String?): List<nebrio.model.sessions.HelperActivity> {
        val a = i.activity ?: return emptyList()
        // A helper that names its workflow belongs to that one and to no other; guessed only for those that name none.
        val named = if (runId == null) emptyList() else a.helpers.filter { it.runId == runId }
        if (named.isNotEmpty() || a.helpers.any { it.runId != null }) return named
        if (a.workflows.size != 1 || (runId != null && a.workflows.single().runId != runId)) return emptyList()
        val fromChat = copyFlow.value?.entries.orEmpty().mapNotNull { (it as? ChatEntry.Helper)?.helperId }.toSet()
        return a.helpers.filter { it.parent == null && it.helperId !in fromChat }
    }

    /** How old the newest entry is, in words, once the chat has been quiet for [QuietAfter]. */
    private fun quiet(entries: List<ChatEntry>, i: ViewedSession.Input): String? {
        val last = entries.mapNotNull { it.at }.maxOrNull() ?: return null
        val ago = i.serverNow - last
        return if (ago >= QuietAfter) Words.lastMessageAgo(ago) else null
    }

    private fun attachmentName(a: AttachmentRef): String = when (a) {
        is AttachmentRef.Upload -> a.name
        is AttachmentRef.ServerFile -> a.name
        is AttachmentRef.Unrecognised -> Words.attachmentUnknown()
    }

    private fun ownIn(entries: List<ChatEntry>): Set<MessageId> = entries.mapNotNull { (it as? ChatEntry.Person)?.messageId }.toSet()
    /** The app's own messages this chat has already. One may be there before the server's answer to its sending is: then it is on its way no more. */
    internal fun has(): Set<MessageId> = ownIn(copyFlow.value?.entries.orEmpty())

    /** The person's own messages not in the chat yet, at its end: on their way, waiting, kept by the computer. */
    private fun pendingRows(i: ViewedSession.Input, entries: List<ChatEntry>): List<ChatRow> {
        val srv = screen.srv ?: return emptyList()
        val inChat = ownIn(entries)
        val uploads = srv.outbox.uploads.value.associateBy { it.id }
        return srv.outbox.messages.value.filter { it.sessionId == i.id && it.messageId !in inChat }.sortedBy { it.ordinal }.map { m ->
            ChatRow.Person(
                id = "out-" + m.messageId.value, text = m.text,
                attachments = m.uploads.map { uploads[it]?.name ?: Words.attachmentUnknown() } + m.serverFiles.map { it.substringAfterLast('/') },
                from = null, pending = Words.outboxState(m.state, i.live, m.later != null), messageId = m.messageId.value,
                time = Words.clockTime(m.writtenAt, i.now), spoken = Words.personSpoken(m.text) + " " + Words.outboxState(m.state, i.live, m.later != null),
            )
        }
    }

    /**
     * The session's plans and, from its scratch folder, the pictures (nothing else opens there) by name: those the steps of its chat name, folded away or not, each once,
     * in the chat's order. PROTOCOL has no list of them, so the others aren't known; [PrivateFiles.note] says so.
     */
    internal fun privateFiles(i: ViewedSession.Input): PrivateFiles {
        val links = copyFlow.value?.entries.orEmpty().sortedBy { it.order }.mapNotNull { (it as? ChatEntry.Tool)?.let { step -> stepFile(step, i) } }
        fun lines(kind: PrivateKind) = links.filter { l -> when (kind) { PrivateKind.Plan -> l.target is FileTarget.Plan; PrivateKind.Scratch -> l.target is FileTarget.Scratch && l.picture } }
            .distinctBy { it.target }.map { l -> PrivateFileLine(l.name, kind, l.picture, l.offer, Words.privateFileSpoken(l.name, kind == PrivateKind.Plan)) }
        return PrivateFiles(lines(PrivateKind.Plan), lines(PrivateKind.Scratch), Words.privateFilesNote())
    }

    companion object {
        /** Two steps take no more room than the line that would fold them; from three on folding saves some. */
        const val FoldAt = 3
        /** The name of a file in a background session's scratch folder (`~/.claude/jobs/<id>/tmp/name`); null otherwise. */
        fun scratchName(path: String): String? {
            val (job, tmp, name) = inside(path, "jobs")?.split('/')?.takeIf { it.size == 3 } ?: return null
            return name.takeIf { job.isNotEmpty() && tmp == "tmp" && it.isNotEmpty() }
        }
        /** What follows one of Claude Code's own folders in [path], in whosever home it is; null when it isn't in there. */
        private fun inside(path: String, folder: String): String? = path.substringAfter("/.claude/$folder/", "").ifEmpty { null }
        /**
         * A chat quiet this long says how old its last message is: who comes back after it has done something else in between.
         * Under it the times beside the messages are enough.
         */
        const val QuietAfter = 3 * 3_600_000L
        /** The name of a Claude Code plan, from a path in its plans folder (`~/.claude/plans/name.md`); null otherwise. */
        fun planName(path: String): String? {
            val name = inside(path, "plans") ?: return null
            return name.takeIf { it.endsWith(".md") && !it.contains('/') && it.length > 3 }
        }
    }
}

@Immutable
data class ChatPicture(
    val rows: List<ChatRow>,
    val state: ChatState,
    /** Followed live now; false = a kept copy, as it was. */
    val live: Boolean,
    /** "As it was at 14:02": shown above a copy that isn't live. */
    val stale: String?,
    val reachedStart: Boolean,
    val older: Offer,
    val olderPress: Press,
    /** The person is at the end: new entries come into view by themselves. */
    val atEnd: Boolean,
    /** Readable things that came below while the person read above. */
    val newBelow: Int,
    val newWords: String?,
    /** Reading a helper's conversation (read only); null = the session's own. */
    val helper: HelperView?,
    /** A link being checked before it opens: its whole address and where it really goes (VS-28). */
    val link: LinkCheck?,
    val lastOrder: Long,
    /** A chat that couldn't be held ([ChatState.NotHeld]) can be tried again ([ChatPart.tryAgain]). */
    val tryAgain: Offer = Offer(false, null),
    /** The press of [tryAgain]: on its way while the chat is asked for again. */
    val tryAgainPress: Press = Press.Idle,
    /** "Last message 3 hours ago": said when the chat opens quiet for three hours or more; null otherwise. */
    val quiet: String? = null,
) {
    companion object { val Empty = ChatPicture(emptyList(), ChatState.Loading, false, null, false, Offer(false, null), Press.Idle, true, 0, null, null, null, Long.MIN_VALUE) }
}

sealed interface ChatState {
    data object Loading : ChatState
    data object Shown : ChatState
    /** The server said there is nothing yet. Not shown while fetching or when fetching failed. */
    data class Empty(val says: String) : ChatState
    /** Nothing held here and the server can't be asked now. */
    data class NotHeld(val says: String) : ChatState
}

@Immutable data class HelperView(val id: String, val purpose: String, val says: String, /** It needs input: its session asks for it, and is where it is answered. */ val asks: Boolean = false)
@Immutable data class LinkCheck(val url: String, val target: LinkTarget, val press: Press)
@Immutable data class OutputView(val text: String, val cutAtStart: Boolean, val total: String?)
@Immutable data class FileChangeView(val path: String, val counts: String, val diff: List<DiffLine>, val cut: Boolean)

/** One row of the chat, by kind. Every row has a stable [id] to keep the reading place. */
sealed interface ChatRow {
    val id: String
    data class Person(override val id: String, val text: String, val attachments: List<String>, val from: String?, val pending: String?, val messageId: String?, val time: String?, val spoken: String,
        /** The files the person sent, each opening if it can ([FileLink.offer] says why not). */
        val files: List<FileLink> = emptyList()) : ChatRow
    data class Command(override val id: String, val line: String, val output: OutputView?, val time: String?) : ChatRow
    data class Reply(override val id: String, val blocks: List<Block>, val writing: Boolean, val time: String?, val spoken: String) : ChatRow
    data class Thinking(override val id: String, val words: String) : ChatRow
    data class Step(
        override val id: String, val tool: String, val work: WorkKind, val summary: nebrio.model.common.ShortText, val state: StepState, val stateWords: String,
        val seconds: String?, val failure: nebrio.model.common.ShortText?, val output: OutputView?, val exitCode: Int?, val read: String?,
        val file: FileChangeView?, val time: String?, val spoken: String,
        /** The file it read or wrote (or the plan it wrote), to open; null when it names none. */
        val opens: FileLink? = null,
    ) : ChatRow
    /** A run of small steps in one line; [open] shows them. */
    data class Folded(override val id: String, val count: Int, val counts: String, val seconds: String?, val open: Boolean, val steps: List<Step>, val spoken: String) : ChatRow
    /** A chart as its one line of text. What a chart's data look like isn't settled, so nothing here reads them. */
    data class Chart(override val id: String, val fallback: String, val time: String?) : ChatRow
    data class AskRecord(override val id: String, val askId: String, val short: nebrio.model.common.ShortText, val words: String, val open: Boolean, val time: String?,
        /** What was asked: a command or a change (its [short] is code), a question or a plan (words). */
        val kind: RecordKind = RecordKind.Tool) : ChatRow {
        /** [Tool]: [short] is a command, a path or an address, drawn as code; the others are words. */
        enum class RecordKind { Plan, Question, Tool, Other }
        /** Whether [short] is code (a tool's ask) rather than words. */
        val code: Boolean get() = kind == RecordKind.Tool
    }
    data class Helper(override val id: String, val helperId: String, val purpose: nebrio.model.common.ShortText, val state: String, val report: nebrio.model.common.ShortText?, val time: String?,
        /** Its work went to an isolated session: a tap opens that one, or there is none and it says why. */ val turned: nebrio.isolated.TurnedHelper? = null,
        /** "Explore agent", "Isolated session". */ val kind: String = "", /** How long it runs, or ran; what it used; how often it used a tool. Each null where nobody said. */ val took: String? = null, val tokens: String? = null, val toolUses: String? = null,
        val how: How = How.Over) : ChatRow { enum class How { AsksYou, Failed, Over, Runs } }
    data class Workflow(override val id: String, val name: String, val stage: String, val progress: String,
        /** The agents at work inside it, each opening like a helper ([ChatPart.openHelper]). */
        val agents: List<WorkflowAgent> = emptyList()) : ChatRow
    data class AfterTurn(override val id: String, val took: String?, val cost: String?, val time: String?) : ChatRow
    data class Event(override val id: String, val words: String, val time: String?) : ChatRow
}

/** A file named in the chat: [target] null when it can't be fetched from here; [offer] says can, or why not. */
@Immutable data class FileLink(val name: String, val target: FileTarget?, val picture: Boolean, val offer: Offer)
/** An agent at work inside a workflow. */
@Immutable data class WorkflowAgent(val helperId: String, val purpose: nebrio.model.common.ShortText, val state: String, /** How long it runs. */ val took: String? = null)
