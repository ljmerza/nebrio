package nebrio.talk

import nebrio.model.sessions.AttachmentRef
import nebrio.platform.*
import androidx.compose.runtime.Immutable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import nebrio.model.common.AgentKind
import nebrio.model.common.LocalAt
import nebrio.model.common.MessageId
import nebrio.model.common.Refusal
import nebrio.model.common.SessionId
import nebrio.model.common.UploadId
import nebrio.model.connection.Feature
import nebrio.model.sending.OutboxMessage
import nebrio.model.sending.SavedPrompt
import nebrio.model.sessions.CommandOffer
import nebrio.model.sessions.Control
import nebrio.model.sessions.Later
import nebrio.model.sessions.Lookup
import nebrio.model.sessions.QueuedMessage
import nebrio.model.sessions.SideQuestion
import nebrio.model.wire.AskSideQuestion
import nebrio.model.wire.ChangeQueued
import nebrio.model.wire.HoldQueued
import nebrio.model.wire.ListCommands
import nebrio.model.wire.ReleaseQueued
import nebrio.model.wire.RemoveQueued
import nebrio.model.wire.ServerEvent
import nebrio.sending.AttachResult
import nebrio.sending.RequestIds

/**
 * The message box: the draft, attachments, the `/` list, messages for later, the queue on the
 * computer, side questions and saved prompts, and every way a sent message can end, with its words coming back to the box
 * (VS-26). What is sent is written to disk first, by the outbox.
 */
class BoxPart internal constructor(private val screen: ViewedSession) {
    private val talk get() = screen.talk
    private val sendPress = MutableStateFlow<Press>(Press.Idle)
    private val attachPress = MutableStateFlow<Press>(Press.Idle)
    private val commandsFlow = MutableStateFlow<KnownCommands>(KnownCommands.Unfetched)
    private val queuePress = MutableStateFlow<Map<MessageId, Press>>(emptyMap())
    private val editingQueued = MutableStateFlow<Pair<MessageId, String>?>(null)
    private val sideFlow = MutableStateFlow<SideQuestion?>(null)
    private val sidePress = MutableStateFlow<Press>(Press.Idle)
    /** The side question, its press and what comes back for it change together. */
    private val sideLock = Any()
    /** A command that signs out everywhere waits for a yes here first. */
    private val sweepingAsk = MutableStateFlow<String?>(null)
    /** Sending later: the day (0 = today) and time picked on this phone's clock; null while closed. */
    private val laterFlow = MutableStateFlow<LaterChoice?>(null)
    private data class LaterChoice(val day: Int, val hour: Int, val minute: Int, val press: Press = Press.Idle)

    /**
     * Files of the computer's to attach, several at once: a walk from the session's folder; those
     * picked are added as files on the computer, named in the message by their place.
     */
    val computerFiles: FolderWalk = FolderWalk(screen.talk, FolderWalk.Mode.Files, server = { screen.server }, session = { id },
        start = { screen.input().summary?.projectFolder }, room = { MaxAttachments - box().files },
        chosen = { paths -> paths.forEach(::attachServerFile) }, changed = { screen.poke() })

    internal sealed interface KnownCommands {
        data object Unfetched : KnownCommands
        data object Asking : KnownCommands
        data class Got(val supported: Boolean, val list: List<CommandOffer>) : KnownCommands
        data class Failed(val says: String) : KnownCommands
    }

    private val sends = kotlinx.coroutines.channels.Channel<suspend () -> Unit>(kotlinx.coroutines.channels.Channel.UNLIMITED)

    internal fun start() {
        screen.scope.launch { for (job in sends) job() }
        listOf(sendPress, attachPress, commandsFlow, queuePress, editingQueued, sideFlow, sidePress, sideWords, sweepingAsk, laterFlow, laterChoices, talk.personal, talk.speaking.changed).forEach { f -> screen.scope.launch { f.collect { screen.poke() } } }
    }

    private val id: SessionId get() = screen.idFlow.value
    private fun box() = talk.drafts.get(screen.server, id)
    private fun change(session: SessionId = id, f: (Drafts.Box) -> Drafts.Box) = talk.drafts.update(screen.server, session, f)

    // ---- writing

    fun type(text: String) {
        // Changed while words still come: they finish, and what was typed stays. Spoken words changed by hand were spoken all the same.
        if (!talk.speaking.edited(spokenBox, text)) change { it.copy(text = text, dictated = it.dictated && spoken && text.isNotBlank()) }
        if (text.startsWith("/") && commandsFlow.value == KnownCommands.Unfetched) loadCommands()
    }

    /**
     * Enter was pressed in the box: with the person's choice it sends, or makes a new line; [other]
     * is the other way (Shift+Enter on a keyboard, or the choice's other key). [EnterResult.NewLine]: the screen puts the
     * line where the cursor is; nothing here changes the words.
     */
    fun enter(other: Boolean): EnterResult {
        val sends = (talk.personal.value.enter == nebrio.manage.EnterKey.Sends) != other
        if (!sends) return EnterResult.NewLine
        send()
        return EnterResult.Sent
    }

    /**
     * Enter pressed on a keyboard, with what was held: the one rule, said by
     * [nebrio.manage.WordsChoices.otherWay]. Ctrl or ⌘ with Enter always sends; Shift with Enter always makes a new line;
     * Enter alone does what the person chose.
     */
    fun keyEnter(shift: Boolean, command: Boolean): EnterResult = when {
        command -> { send(); EnterResult.Sent }
        shift -> EnterResult.NewLine
        else -> enter(other = false)
    }

    /** The words in the box came from [nebrio.speaking.Speaking] (not from a keyboard's own dictation). */
    @Volatile private var spoken = false
    /** This box for the microphone: [hold] speaks into it; [BoxPicture.speaking] is what stands beside it. */
    val spokenBox: nebrio.speaking.SpokenBox = object : nebrio.speaking.SpokenBox {
        override val key get() = "box|${screen.server.value}|${id.value}"
        override val server get() = screen.server
        override fun read() = box().text
        override val empty get() = box().nothingToSend
        override fun write(text: String) { spoken = true; change { it.copy(text = text, dictated = text.isNotBlank()) } }
    }
    /** The cursor is in the box: a computer that is to listen gets ready. */
    fun writing() = talk.speaking.opened(spokenBox)
    /** Where the person put the cursor, or what they selected: spoken words go there. */
    fun cursor(place: nebrio.speaking.TextPlace) = talk.speaking.cursor(spokenBox, place)
    /** Send was held: speaks on, or shows the choices of when to send, as the device is set; or a line at the box says why not. Nothing is sent. */
    fun hold() = talk.speaking.hold(spokenBox, nebrio.speaking.LaterWay({ screen.input().let { i -> laterBlocked(i) ?: sendBlocked(i, Later.NextRest) } }) { laterChoices.value = true })
    /** Send was pressed with nothing in the box. */
    fun pressedEmpty() = talk.speaking.pressedEmpty(spokenBox)
    /** The choices of when to send are open: after a rest, when a limit lifts, at a time. */
    private val laterChoices = MutableStateFlow(false)
    fun openLaterChoices() { laterChoices.value = true }
    fun closeLaterChoices() { laterChoices.value = false }
    private fun laterBlocked(i: ViewedSession.Input): String? = when {
        Feature.ScheduledMessages !in i.features -> Words.laterNotOnServer()
        i.summary?.control == Control.Watches -> Words.watchedCantType()
        else -> null
    }

    /** Words said aloud and turned into text: marked as dictated when sent. */
    fun dictated(text: String) = change { it.copy(text = if (it.text.isBlank()) text else it.text + " " + text, dictated = true) }

    private fun attachBlocked(i: ViewedSession.Input): String? = when {
        !i.live -> Words.attachNeedsConnection(i.serverName)
        box().files >= MaxAttachments -> Words.tooManyFiles(MaxAttachments)
        else -> null
    }

    /** A picture or file from this phone: made ready and uploaded at once while connected. */
    fun attach(file: LocalFileRef) {
        val srv = screen.srv ?: return
        attaching(attachBlocked(screen.input())) {
            val ready = talk.platform.photos.prepare(file)
            val r = ready?.let { srv.outbox.attach(it.ref, it.name, it.contentType) }
            if (r !is AttachResult.Added) return@attaching notAttached(r, file.name)
            // Counted again: several chosen at once all found room when they were pressed.
            var room = false
            change { b -> room = b.files < MaxAttachments; if (room) b.copy(uploads = b.uploads + r.id) else b }
            if (!room) { srv.outbox.detach(r.id); return@attaching Words.tooManyFiles(MaxAttachments) }
            talk.log.note("box.attach"); null
        }
    }

    /** One file on its way into the box, unless [why] not; [work] says what went wrong, null when nothing did. */
    private fun attaching(why: String?, work: suspend () -> String?) {
        if (why != null) { attachPress.value = Press.Failed(why); return }
        attachPress.value = Press.OnItsWay
        screen.scope.launch {
            val wrong = work()
            // One that got in doesn't take away what is said of another that didn't.
            if (wrong != null) attachPress.value = Press.Failed(wrong) else attachPress.compareAndSet(Press.OnItsWay, Press.Idle)
        }
    }

    /** [r] null: the platform couldn't make it ready. */
    private fun notAttached(r: AttachResult?, name: String): String = when (r) {
        AttachResult.Empty -> Words.fileEmpty(name)
        is AttachResult.PastLimit -> Words.fileTooLarge(name, r.size, r.limit)
        else -> Words.fileUnreadable(name, desktop = talk.platform.device.desktop)
    }

    private fun placed(path: String) = path to path.substringAfterLast('/')

    /** A file already on the computer, mentioned by its place. */
    fun attachServerFile(path: String) = change { b ->
        if (b.serverFiles.any { it.first == path } || b.files >= MaxAttachments) b else b.copy(serverFiles = b.serverFiles + placed(path))
    }

    fun removeUpload(upload: UploadId) {
        change { it.copy(uploads = it.uploads - upload) }
        screen.scope.launch { screen.srv?.outbox?.detach(upload) }
    }
    fun removeServerFile(path: String) = change { it.copy(serverFiles = it.serverFiles.filter { f -> f.first != path }) }

    /** Takes an attachment away by its [AttachmentLine.key], whatever kind it is. */
    fun removeAttachment(key: String) = when {
        key.startsWith(SharedKey) -> change { b -> b.copy(local = b.local.filter { SharedKey + it.ref != key }) }
        key.startsWith(ServerFileKey) -> removeServerFile(key.removePrefix(ServerFileKey))
        else -> removeUpload(UploadId(key))
    }

    /**
     * Tries again an attachment that failed, by its [AttachmentLine.key]; a key that names no failed upload does nothing. The new
     * upload takes the old one's place in the box, and only once it has begun: a file is never out of the box because trying again couldn't be.
     */
    fun retryAttachment(key: String) {
        val outbox = screen.srv?.outbox ?: return
        val old = outbox.uploads.value.firstOrNull { it.id.value == key && it.refusal != null && it.id in box().uploads } ?: return
        val i = screen.input()
        attaching(if (i.live) null else Words.attachNeedsConnection(i.serverName)) {
            val r = outbox.attach(old.localRef, old.name, old.contentType)
            if (r !is AttachResult.Added) return@attaching notAttached(r, old.name)
            var taken = false
            change { b -> taken = old.id in b.uploads; b.copy(uploads = b.uploads.map { if (it == old.id) r.id else it }) }
            // Taken away, or tried again by another press, meanwhile: this one belongs to nothing.
            outbox.detach(if (taken) old.id else r.id)
            null
        }
    }

    /** Sends the box now, or [later]. */
    fun send(later: Later? = null) = sendChecked(later, listKnown = false)

    /**
     * Words that begin as a command are judged by the `/` list: while it is being read (or wasn't asked for,
     * as after a kept prompt), the press waits for it, so that a command is never sent unrecognised ([then] runs once
     * the list is in, or couldn't be had). True when the press waits.
     */
    private fun waitsForList(text: String, i: ViewedSession.Input, then: () -> Unit): Boolean {
        if (!i.live || !SlashCommands.looksLikeOne(text)) return false
        if (commandsFlow.value == KnownCommands.Unfetched) loadCommands()
        if (commandsFlow.value != KnownCommands.Asking) return false
        if (!waitingForList.compareAndSet(false, true)) return true
        sendPress.value = Press.OnItsWay
        screen.scope.launch {
            try { commandsFlow.first { it != KnownCommands.Asking } } finally { waitingForList.set(false) }
            sendPress.compareAndSet(Press.OnItsWay, Press.Idle)
            then()
        }
        return true
    }
    private val waitingForList = java.util.concurrent.atomic.AtomicBoolean(false)

    /** Under the monitor [ViewedSession.followTo] holds: a press as the conversation becomes another finds the box and its conversation together, before or after. */
    private fun sendChecked(later: Later?, listKnown: Boolean) {
        synchronized(screen) {
            val i = screen.input()
            val srv = screen.srv ?: return
            if (!listKnown && waitsForList(box().text, i) { sendChecked(later, listKnown = true) }) return
            val why = sendBlocked(i, later)
            if (why != null) { sendPress.value = Press.Failed(why); return }
            val b = box()
            val text = b.text.trim()
            val cmd = leadingCommand(text)
            if (asksFirst(cmd, text)) return
            sweepingAsk.value = null
            sendPress.value = Press.OnItsWay
            val sid = id
            // The box empties at the press; if the message can't be written, its words come back (VS-26).
            change(sid) { Drafts.Box() }
            // Sends are written one after another, in the order pressed.
            sends.trySend {
                // Shared files that waited in the box are uploaded now (C-27: nothing is sent before the person sends).
                val ups = b.uploads.toMutableList()
                b.local.forEachIndexed { at, f ->
                    val ready = talk.platform.photos.prepare(f)
                    val r = ready?.let { srv.outbox.attach(it.ref, it.name, it.contentType) }
                    if (r is AttachResult.Added) ups += r.id else {
                        // Those already uploading come back as uploads, the others as they waited: none twice.
                        change(sid) { now -> b.copy(uploads = ups, local = b.local.drop(at)).and(now) }
                        sendPress.value = Press.Failed(notAttached(r, f.name)); return@trySend
                    }
                }
                val files = b.serverFiles.map { it.first }
                write(srv, sid, text, cmd, ups, files, b.dictated, later)
                talk.log.note("box.send", "chars" to text.length.toLong(), "files" to (ups.size + files.size).toLong(), "later" to if (later != null) 1 else 0)
                // Only from "on its way": a press refused meanwhile keeps its reason until it is read.
                sendPress.compareAndSet(Press.OnItsWay, Press.Idle)
            }
        }
    }

    /** A command that signs out everywhere is asked about first; the same words sent again are the yes. True: it is being asked. */
    private fun asksFirst(cmd: SlashCommands.Found?, text: String): Boolean {
        if (cmd?.offer?.signsOutAll != true || sweepingAsk.value == text) return false
        sweepingAsk.value = text; sendPress.value = Press.Idle
        return true
    }

    /** Hands [text] to the outbox; a command that takes no words, with words after it, as two messages, the command first. */
    private suspend fun write(srv: nebrio.connection.Server, sid: SessionId, text: String, cmd: SlashCommands.Found?, uploads: List<UploadId> = emptyList(), files: List<String> = emptyList(), dictated: Boolean = false, later: Later? = null) {
        if (cmd != null && cmd.thenWords) {
            srv.outbox.send(sid, cmd.written, dictated = dictated, later = later)
            srv.outbox.send(sid, cmd.rest, uploads, files, dictated, later)
        } else srv.outbox.send(sid, text, uploads, files, dictated, later)
        if (cmd != null) agent()?.let { talk.store.usedCommand(screen.server, it, cmd.offer.name) }
    }

    /**
     * Sends the box at a moment the person picked on this phone's clock ([at], the phone's time). It goes at
     * that moment on the computer's clock: the server's offset (PROTOCOL.md §1.4) is added.
     */
    fun sendAt(at: LocalAt) = send(laterAt(at))

    /**
     * The moment [at] on this phone's clock as the computer's: the offset the server's clock is known to
     * have (`serverTime` and ticks, PROTOCOL.md §1.4). Not known yet (no picture): the phone's own, unchanged.
     */
    fun laterAt(at: LocalAt): Later.AtTime = Later.AtTime(at + (screen.input().offset?.millis ?: 0L))

    // ---- sending later at any day and time

    /** Opens the picker on what was picked before, else on tomorrow at nine: what isn't to go now is mostly for the next morning, when somebody is there to see what comes of it. */
    fun openLater() { laterFlow.update { it ?: LaterChoice(1, 9, 0) } }
    fun closeLater() { laterFlow.value = null }
    /** A day (0 = today, up to [LaterDays] − 1), an hour and minutes, on this phone's clock. */
    fun pickLater(day: Int, hour: Int, minute: Int) {
        if (day !in 0 until LaterDays || hour !in 0..23 || minute !in 0..59) return
        laterFlow.update { it?.copy(day = day, hour = hour, minute = minute, press = Press.Idle) ?: LaterChoice(day, hour, minute) }
    }
    /** Sends the box for the moment picked; refused (nothing sent) when it has passed. */
    fun sendLater() {
        val c = laterFlow.value ?: return
        val at = laterMoment(c).toInstant().toEpochMilli()
        if (at <= talk.clock.now()) { laterFlow.update { it?.copy(press = Press.Failed(Words.laterPast())) }; return }
        val i = screen.input()
        val why = sendBlocked(i, Later.AtTime(at))
        if (why != null) { laterFlow.update { it?.copy(press = Press.Failed(why)) }; return }
        laterFlow.value = null
        sendAt(at)
    }
    private fun laterDate(day: Int): java.time.LocalDate =
        java.time.Instant.ofEpochMilli(talk.clock.now()).atZone(talk.platform.device.zone).toLocalDate().plusDays(day.toLong())
    /** The moment picked, on this phone's clock, by the rule for everything that goes at a time: one the clocks skip goes at the first minute after. */
    private fun laterMoment(c: LaterChoice): java.time.ZonedDateTime =
        nebrio.later.ServerTimes.moment(laterDate(c.day), java.time.LocalTime.of(c.hour, c.minute), talk.platform.device.zone)

    private fun laterPicture(i: ViewedSession.Input): LaterPick? {
        val c = laterFlow.value ?: return null
        val moment = laterMoment(c)
        val at = moment.toInstant().toEpochMilli()
        val send = when {
            Feature.ScheduledMessages !in i.features -> Offer.no(Words.laterNotOnServer())
            at <= talk.clock.now() -> Offer.no(Words.laterPast())
            else -> sendBlocked(i, Later.AtTime(at))?.let { Offer.no(it) } ?: Offer.Yes
        }
        return LaterPick(
            days = (0 until LaterDays).map { LaterDay(it, Words.laterDay(it, laterDate(it))) },
            hours = (0..23).toList(), minutes = (0..59 step LaterStep).toList(),
            day = c.day, hour = c.hour, minute = c.minute,
            chosen = Words.laterChosen(c.day, moment.toLocalDate(), moment.hour, moment.minute),
            send = send, press = c.press, note = Words.laterNote(desktop = screen.talk.platform.device.desktop),
        )
    }

    /** The person said no to a command that signs out everywhere: nothing is sent, the words stay. */
    fun keepSweeping() { sweepingAsk.value = null }

    private fun sendBlocked(i: ViewedSession.Input, later: Later?): String? {
        if (talk.speaking.holds(spokenBox.key)) return nebrio.speaking.WordsSpeaking.stillListening
        val b = box()
        val s = i.summary
        if (b.nothingToSend) return Words.nothingToSend()
        if (i.ended) return Words.sessionEndedStartNew()
        if (s?.control == Control.Watches) return Words.watchedCantType()
        val ups = screen.srv?.outbox?.uploads?.value?.associateBy { it.id } ?: emptyMap()
        if (b.uploads.any { ups[it]?.refusal != null }) return Words.uploadFailedFirst()
        if (later != null && Feature.ScheduledMessages !in i.features) return Words.laterNotOnServer()
        leadingCommand(b.text.trim())?.let(SlashCommands::refusal)?.let { return it }
        if (b.text.length > MaxChars) return Words.messageTooLong(MaxChars)
        // Boxes that came together can hold more than a message takes ([Drafts.Box.and]).
        if (b.files > MaxAttachments) return Words.tooManyFiles(MaxAttachments)
        return null
    }

    private fun agent(): AgentKind? = screen.input().summary?.agent

    /** The command of the list [text] begins with, by the one function ([SlashCommands]). */
    private fun leadingCommand(text: String): SlashCommands.Found? {
        val read = (commandsFlow.value as? KnownCommands.Got)?.list
        // Before any list is read here, the last one kept from this computer judges it, or what SAFETY names.
        val kept = if (read == null) agent()?.let { talk.store.lastList(screen.server, it) } else null
        return SlashCommands.find(text, SlashCommands.judgedBy(read, kept))
    }

    private fun loadCommands() {
        val i = screen.input()
        val s = i.summary ?: return
        if (!i.live) return
        commandsFlow.value = KnownCommands.Asking
        screen.scope.launch {
            commandsFlow.value = when (val r = talk.send(screen.server, ListCommands(RequestIds.next(), s.agent, s.id, s.projectFolder))) {
                is Sent.Ok -> KnownCommands.Got(r.value.supported, r.value.commands).also { if (it.supported) talk.store.keepList(screen.server, s.agent, it.list) }
                is Sent.Refused -> KnownCommands.Failed(Words.refusal(r.refusal))
                else -> KnownCommands.Unfetched
            }
        }
    }

    /** Puts a command from the `/` list in the box. */
    fun useCommand(name: String) = change { it.copy(text = SlashCommands.typedOut(name)) }
    /** Keeps a command at the top of the list on this server, or lets it go. */
    fun keepCommand(name: String, keep: Boolean) { agent()?.let { talk.store.keepCommand(screen.server, it, name, keep) }; screen.poke() }

    // ---- what came back, and messages on their way

    /** Words and files that came back go into the box, behind what is there (PROTOCOL.md §6.3, `queue.remove`). */
    internal suspend fun intoBox(text: String, files: List<nebrio.model.sessions.AttachmentRef>, session: SessionId = id, before: Boolean = false) {
        screen.srv?.outbox?.adopt(files)
        val back = Drafts.Box(text = text, uploads = files.filterIsInstance<nebrio.model.sessions.AttachmentRef.Upload>().map { it.uploadId },
            serverFiles = files.filterIsInstance<nebrio.model.sessions.AttachmentRef.ServerFile>().map { it.path to it.name })
        change(session) { if (before) back.and(it) else it.and(back) }
    }

    /** Puts returned words back in the box, after what is there (VS-26); they leave the "came back" list. */
    fun putBack(messageId: MessageId) {
        val srv = screen.srv ?: return
        screen.scope.launch {
            // The outbox gives all of them at once: the one that was pressed comes first, and none is lost.
            val all = srv.outbox.takeReturned(id).sortedBy { it.messageId != messageId }
            if (all.isNotEmpty()) intoBox(all.joinToString("\n") { it.text }, all.flatMap { it.attachments })
            screen.poke()
        }
    }

    fun retry(messageId: MessageId) = outbox { it.retry(messageId) }
    /** Takes a message that didn't go back out of the outbox; its words and files come to the box. */
    fun recall(messageId: MessageId) {
        val m = screen.srv?.outbox?.messages?.value?.firstOrNull { it.messageId == messageId } ?: return
        outbox { o -> o.recall(messageId).also { ok -> if (ok) change { it.and(Drafts.Box(text = m.text, uploads = m.uploads, serverFiles = m.serverFiles.map(::placed), dictated = m.dictated)) } } }
    }
    /** The terminal had words in its box: replace them with this message. */
    fun replaceTerminalWords(messageId: MessageId) = outbox { it.replaceTerminalWords(messageId) }
    /** The message may start a copy of the conversation when the computer asks it to. */
    fun sendAsCopy(messageId: MessageId) = outbox { it.sendAsCopy(messageId) }
    /** The conversation moved: the message goes where it went. */
    fun sendWhereMoved(messageId: MessageId) {
        val m = screen.srv?.outbox?.messages?.value?.firstOrNull { it.messageId == messageId } ?: return
        val to = (m.state as? OutboxMessage.State.Moved)?.to ?: return
        outbox { it.redirect(messageId, to) }
    }
    /** The session has gone: a new one in the same folder, with these words (they leave the outbox). */
    fun startNewWith(messageId: MessageId) {
        val m = screen.srv?.outbox?.messages?.value?.firstOrNull { it.messageId == messageId } ?: return
        val folder = (m.state as? OutboxMessage.State.SessionGone)?.folder ?: screen.input().summary?.projectFolder
        val (local, kept) = carried(emptyList(), m.uploads, m.serverFiles.map(::placed))
        talk.newSessions.begin(screen.server, folder, m.text, local, kept = kept)
        outbox { it.discard(messageId) }
    }
    /** Starts a new session with what is in the box, when this one has ended. */
    fun startNewWithBox() {
        val b = box()
        val folder = (screen.input().lookup as? Lookup.History)?.item?.projectFolder
        val (local, kept) = carried(b.local, b.uploads, b.serverFiles)
        talk.newSessions.begin(screen.server, folder, b.text, local, kept = kept)
        change { Drafts.Box() }
        b.uploads.forEach { u -> screen.scope.launch { screen.srv?.outbox?.detach(u) } }
    }
    /** Files on their way to a new session: what the computer has by now goes as it is, the rest goes up from here again. */
    private fun carried(local: List<LocalFileRef>, uploads: List<UploadId>, onComputer: List<Pair<String, String>>): Pair<List<LocalFileRef>, List<AttachmentRef>> {
        val there = screen.srv?.outbox?.uploads?.value.orEmpty().associateBy { it.id }; val ups = uploads.mapNotNull { there[it] }
        return (local + ups.filter { it.done == null }.map { LocalFileRef(it.localRef, it.name, it.contentType, LocalFileRef.Kind.File) }) to
            (ups.mapNotNull { u -> u.done?.let { AttachmentRef.Upload(u.id, it.name, it.size, it.picture) } } + onComputer.map { (path, name) -> AttachmentRef.ServerFile(path, name) })
    }
    /** Goes to the terminal (the person will see the words there). */
    fun openTerminal() = screen.terminal.open()

    private fun outbox(f: suspend (nebrio.sending.Outbox) -> Boolean) {
        val srv = screen.srv ?: return
        screen.scope.launch { if (!f(srv.outbox)) talk.notes.say(Words.cantChangeNow()); screen.poke() }
    }

    // ---- the queue on the computer

    private fun queued(messageId: MessageId): QueuedMessage? = screen.input().summary?.queue?.firstOrNull { it.messageId == messageId }

    /** Opens a queued message for changing: held on the computer so nothing behind it goes meanwhile (PROTOCOL.md `queue.hold`). */
    fun changeQueued(messageId: MessageId) {
        val q = queued(messageId) ?: return
        if (!queueOffer(screen.input(), q).can) return
        queueSend(messageId, HoldQueued(RequestIds.next(), id, messageId, null)) { editingQueued.value = messageId to q.text }
    }
    // One change: typing while the save comes back can't bring the closed editor back.
    fun editQueued(text: String) { editingQueued.update { it?.copy(second = text) } }
    fun saveQueued() {
        val (mid, text) = editingQueued.value ?: return
        queueSend(mid, ChangeQueued(RequestIds.next(), id, mid, text)) {
            editingQueued.value = null
            screen.scope.launch { talk.send(screen.server, ReleaseQueued(RequestIds.next(), id, mid)) }
        }
    }
    fun cancelQueued() {
        val (mid, _) = editingQueued.value ?: return
        editingQueued.value = null
        queueSend(mid, ReleaseQueued(RequestIds.next(), id, mid)) {}
    }
    /** Takes a queued message back; its words come to the box. */
    fun removeQueued(messageId: MessageId) {
        val q = queued(messageId) ?: return
        if (!queueOffer(screen.input(), q).can) return
        val outbox = screen.srv?.outbox ?: return
        queuePress.update { it + (messageId to Press.OnItsWay) }
        screen.scope.launch {
            outbox.takeOutOfQueue(messageId) {
                var taken = false
                queueSent(messageId, RemoveQueued(RequestIds.next(), id, messageId)) { r ->
                    taken = true
                    val back = r as? RemoveQueued.Result
                    intoBox(back?.text ?: q.text, back?.attachments ?: q.attachments)
                    if (editingQueued.value?.first == messageId) editingQueued.value = null
                }
                taken
            }
        }
    }

    private fun <T> queueSend(mid: MessageId, req: nebrio.model.wire.Request<T>, then: (Any?) -> Unit) {
        queuePress.update { it + (mid to Press.OnItsWay) }
        screen.scope.launch { queueSent(mid, req) { then(it) } }
    }
    private suspend fun <T> queueSent(mid: MessageId, req: nebrio.model.wire.Request<T>, then: suspend (Any?) -> Unit) {
        val name = screen.input().serverName
        val p = talk.pressOf(talk.send(screen.server, req), name) { then(it); Press.Idle }
        // One change at a time: two queued messages answered at once both keep their marks.
        queuePress.update { it + (mid to p) }
    }

    private fun queueOffer(i: ViewedSession.Input, q: QueuedMessage): Offer = when {
        !i.live -> Offer.no(Words.notConnectedNothingSent(i.serverName))
        Feature.EditQueued !in i.features -> Offer.no(Words.queueEditNotOnServer())
        // Not known is can't (V-33): the agent's own queue can be changed only when the server says so.
        q.where == QueuedMessage.Where.AgentQueue && i.summary?.canEditQueued != true -> Offer.no(Words.queueAgentHasIt())
        !q.changeable -> Offer.no(Words.queueNotChangeable())
        q.heldBy != null && q.heldBy.deviceName.isNotEmpty() && editingQueued.value?.first != q.messageId -> Offer.no(Words.queueHeldBy(q.heldBy.deviceName))
        else -> Offer.Yes
    }

    // ---- side questions

    /** What is being written for a side question: it stays until the computer has taken it. */
    private val sideWords = MutableStateFlow("")
    /** The side question's box. */
    val asideField get() = nebrio.speaking.WordsField(talk.speaking, "aside|${screen.server.value}|${id.value}", screen.server, { sideWords.value }) { sideWords.value = it }
    /** Asks what stands in [asideField]. */
    fun askAside() { if (asideField.listening) sidePress.value = Press.Failed(nebrio.speaking.WordsSpeaking.stillListening) else askAside(sideWords.value) }

    /** A quick question beside the conversation, not part of it. One at a time. */
    fun askAside(text: String) {
        val i = screen.input()
        var qid = ""
        val why = synchronized(sideLock) { when {
            Feature.SideQuestions !in i.features -> Words.sideNotOnServer()
            !i.live -> Words.notConnectedNothingSent(i.serverName)
            text.isBlank() -> Words.nothingToSend()
            text.length > MaxSide -> Words.messageTooLong(MaxSide)
            sideFlow.value?.state == SideQuestion.State.Asking || sideFlow.value?.state == SideQuestion.State.Answering -> Words.sideOneAtATime()
            else -> null
        }.also { w ->
            // The check and the new question in one step: two at once can't both pass "one at a time".
            if (w != null) { if (w != Words.sideOneAtATime()) sidePress.value = Press.Failed(w) }
            else { qid = RequestIds.next().value; sideFlow.value = SideQuestion(i.id, qid, text, SideQuestion.State.Asking, null, false); sidePress.value = Press.OnItsWay; sideWords.update { now -> if (now == text) "" else now } }
        } }
        if (why != null) return
        screen.scope.launch {
            val r = talk.send(screen.server, AskSideQuestion(RequestIds.next(), i.id, qid, text))
            // Only to this question while it is still the one shown: closed meanwhile, or followed by another,
            // its answer touches nothing.
            synchronized(sideLock) {
                // What wasn't taken stands in the box again, unless something newer is written there.
                if (r is Sent.Refused || r is Sent.NotSent) sideWords.update { it.ifEmpty { text } }
                if (sideFlow.value?.questionId != qid) return@launch
                if (r is Sent.Refused) sideFlow.update { it?.copy(state = SideQuestion.State.Failed) }
                if (r is Sent.NotSent) sideFlow.value = null
                sidePress.value = talk.pressOf(r, i.serverName) { Press.Idle }
            }
        }
    }
    fun closeAside() = synchronized(sideLock) { sideFlow.value = null; sidePress.value = Press.Idle }

    internal fun sideAnswer(e: ServerEvent.SideAnswer): Unit = synchronized(sideLock) {
        val q = sideFlow.value ?: return
        if (q.questionId != e.questionId) return
        val st = when (e.state) {
            "answering" -> SideQuestion.State.Answering; "answered" -> SideQuestion.State.Answered
            "failed" -> SideQuestion.State.Failed; "answered_elsewhere" -> SideQuestion.State.AnsweredElsewhere
            else -> q.state
        }
        sideFlow.value = q.copy(state = st, answer = e.text ?: q.answer, maybeCut = e.maybeCut)
    }

    // ---- saved prompts

    fun usePrompt(promptId: String) {
        val p = talk.store.prompts.value.firstOrNull { it.id == promptId } ?: return
        change { it.and(Drafts.Box(text = p.text)) }
        if (SlashCommands.looksLikeOne(box().text) && commandsFlow.value == KnownCommands.Unfetched) loadCommands()
    }
    /** Keeps the box's words as a prompt, as long as there is room ([TalkStore.MaxPrompts]). */
    fun savePrompt(title: String) {
        val t = box().text
        if (t.isBlank()) return
        if (!talk.store.addPrompt(title, t)) talk.notes.say(Words.promptsFull())
    }
    fun removePrompt(promptId: String) = talk.store.removePrompt(promptId)

    /** Changes a kept prompt's title and words. */
    fun changePrompt(promptId: String, title: String, text: String) {
        if (text.isBlank()) return
        talk.store.changePrompt(promptId, title, text)
    }

    /**
     * Sends a kept prompt with one press, as a message of its own: what is typed in the box stays.
     * Only while connected (it is meant to go now); the box's own sending keeps messages for later.
     */
    fun sendPrompt(promptId: String) = sendPromptChecked(promptId, listKnown = false)

    /** A kept prompt that is a command is judged as the box judges one: asked first, refused, or two messages. */
    private fun sendPromptChecked(promptId: String, listKnown: Boolean) {
        val p = talk.store.prompts.value.firstOrNull { it.id == promptId } ?: return
        val i = screen.input()
        val why = promptBlocked(i)
        if (why != null) { sendPress.value = Press.Failed(why); return }
        val srv = screen.srv ?: return
        if (!listKnown && waitsForList(p.text, i) { sendPromptChecked(promptId, listKnown = true) }) return
        val text = p.text.trim()
        val cmd = leadingCommand(text)
        cmd?.let(SlashCommands::refusal)?.let { sendPress.value = Press.Failed(it); return }
        if (asksFirst(cmd, text)) return
        if (cmd != null) sweepingAsk.value = null
        val sid = id
        sends.trySend {
            write(srv, sid, text, cmd)
            talk.log.note("box.prompt", "chars" to p.text.length.toLong())
        }
    }

    private fun promptBlocked(i: ViewedSession.Input): String? = when {
        !i.live -> Words.notConnectedNothingSent(i.serverName)
        i.ended -> Words.sessionEndedStartNew()
        i.summary?.control == Control.Watches -> Words.watchedCantType()
        i.summary == null -> ""
        else -> null
    }

    // ---- the picture

    internal fun build(i: ViewedSession.Input): BoxPicture {
        val b = box()
        val srv = screen.srv
        val ups = srv?.outbox?.uploads?.value?.associateBy { it.id } ?: emptyMap()
        val attachments = b.uploads.map { u ->
            val st = ups[u]
            AttachmentLine(u.value, st?.name ?: "", when {
                st == null -> Words.uploadUnknown()
                st.refusal != null -> Words.uploadFailed(Words.refusal(st.refusal))
                st.done != null -> Words.uploaded()
                else -> Words.uploading(st.sent, st.size)
            }, st?.refusal != null, st?.size?.let(Words::bytes), false)
        } + b.local.map { f -> AttachmentLine(SharedKey + f.ref, f.name, Words.sharedWaits(), false, null, true) } +
            b.serverFiles.map { (p, n) -> AttachmentLine(ServerFileKey + p, n, Words.onComputer(), false, null, false) }
        val there = screen.chat.has()
        val mine = srv?.outbox?.messages?.value.orEmpty().filter { it.sessionId == i.id && it.messageId !in there }.sortedBy { it.ordinal }
        val returned = srv?.outbox?.returned?.value.orEmpty().filter { it.sessionId == i.id }
        val blocked = sendBlocked(i, null)
        val side = sideFlow.value
        val speaking = talk.speaking.on(spokenBox)
        return BoxPicture(
            text = b.text, dictated = b.dictated, attachments = attachments, attachPress = attachPress.value,
            canAttach = attachBlocked(i)?.let(Offer::no) ?: Offer.Yes,
            // An empty box says nothing about itself: it is seen.
            send = when { speaking.beginning || b.nothingToSend -> Offer(false, null); blocked != null -> Offer.no(blocked); else -> Offer.Yes },
            sendPress = sendPress.value,
            waitsForComputer = if (!i.live && b.text.isNotBlank()) Words.willWaitForComputer(i.serverName) else null,
            later = laterBlocked(i)?.let(Offer::no) ?: Offer.Yes,
            commands = SlashCommands.picture(b.text, commandsFlow.value, i.summary?.agent?.let { talk.store.commands(screen.server, it) }, notAsked = if (i.live) null else Words.notConnectedNothingSent(i.serverName)),
            sweeping = sweepingAsk.value?.let { Words.signsOutEverywhere(it) },
            mine = mine.map { outboxLine(it, i) },
            returned = returned.map { ReturnedLine(it.messageId, it.text, it.says ?: Words.lostByComputer(), it.attachments.size) },
            queue = i.summary?.queue.orEmpty().map { q ->
                val offer = queueOffer(i, q)
                QueueLine(q.messageId, q.text, Words.queueWhere(q, i::local, i.now), offer, offer, queuePress.value[q.messageId] ?: Press.Idle)
            },
            editing = editingQueued.value?.let { EditingQueued(it.first, it.second) },
            side = SidePicture(
                offer = when {
                    Feature.SideQuestions !in i.features -> Offer.no(Words.sideNotOnServer())
                    !i.live -> Offer.no(Words.notConnectedNothingSent(i.serverName))
                    side?.state == SideQuestion.State.Asking || side?.state == SideQuestion.State.Answering -> Offer.no(Words.sideOneAtATime())
                    else -> Offer.Yes
                },
                question = side?.text, state = side?.state?.let(Words::sideState), answer = side?.answer?.let { Md.parse(it, side.state == SideQuestion.State.Answering) },
                maybeCut = side?.maybeCut == true, press = sidePress.value, field = asideField.picture(),
            ),
            prompts = talk.store.prompts.value,
            gone = if (i.ended) Words.sessionEndedStartNew() else null,
            enter = enterPicture(),
            walk = computerFiles.picture.value,
            promptSend = promptBlocked(i)?.let { if (it.isEmpty()) Offer(false, null) else Offer.no(it) } ?: Offer.Yes,
            laterPick = laterPicture(i),
            speaking = speaking, laterChoices = laterChoices.value,
        )
    }

    private fun enterPicture(): EnterPicture {
        val e = talk.personal.value.enter
        return EnterPicture(e == nebrio.manage.EnterKey.Sends, nebrio.manage.WordsChoices.enterDoes(e), nebrio.manage.WordsChoices.otherWay(e, talk.platform.device.desktop))
    }

    private fun outboxLine(m: OutboxMessage, i: ViewedSession.Input): OutboxLine {
        val actions = when (val s = m.state) {
            is OutboxMessage.State.Refused -> listOfNotNull(if (s.refusal.offersRetry) OutboxAction.Retry else null, OutboxAction.Withdraw)
            is OutboxMessage.State.SessionGone -> listOf(OutboxAction.StartNew, OutboxAction.Withdraw)
            is OutboxMessage.State.Moved -> listOf(OutboxAction.SendWhereMoved, OutboxAction.Withdraw)
            // By what is lost: nothing by looking whose words they are; by taking this one back only its place; by replacing them, words that may be somebody else's.
            is OutboxMessage.State.TerminalHasWords -> listOf(OutboxAction.OpenTerminal, OutboxAction.Withdraw, OutboxAction.Replace)
            OutboxMessage.State.Waiting -> listOf(OutboxAction.Withdraw)
            OutboxMessage.State.Overslept -> listOf(OutboxAction.SendNow, OutboxAction.Withdraw)
            else -> emptyList()
        }
        val says = when (val s = m.state) {
            is OutboxMessage.State.Refused -> if (s.refusal.cause == Refusal.Cause.Moved) Words.conversationMoved() else Words.refusal(s.refusal)
            is OutboxMessage.State.TerminalHasWords -> Words.terminalHasWords(s.words)
            else -> Words.outboxState(m.state, i.live, m.later != null)
        }
        return OutboxLine(m.messageId, m.text, says, m.later?.let { Words.later(it, i::local, i.now) }, actions)
    }

    companion object {
        /** The start of an [AttachmentLine.key] for a file shared from another app, waiting for send. */
        private const val SharedKey = "local:"
        /** The start of an [AttachmentLine.key] for a file on the computer. */
        private const val ServerFileKey = "file:"

        /** What a command takes, in one form: "<pr number>", however the agent wrote it; null when nothing. */
        internal fun takesForm(takes: String?): String? {
            val bare = takes?.trim()?.trimStart('<')?.trimEnd('>')?.trim()
            return if (bare.isNullOrEmpty()) null else "<$bare>"
        }

        const val MaxAttachments = nebrio.model.common.Limits.ATTACHMENTS
        /** How far ahead a message may be sent later: a month of days. Further off, the folder and the talk it was written into have long moved on. */
        const val LaterDays = 30
        /** The picker's minutes go in steps: twelve lines are looked over at once, sixty are searched. */
        const val LaterStep = 5
        const val MaxChars = nebrio.model.common.Limits.MESSAGE_TEXT
        const val MaxSide = nebrio.model.common.Limits.SIDE_QUESTION
    }
}

@Immutable
data class BoxPicture(
    val text: String,
    val dictated: Boolean,
    val attachments: List<AttachmentLine>,
    val attachPress: Press,
    val canAttach: Offer,
    val send: Offer,
    val sendPress: Press,
    /** Not connected: a message is kept and goes when the computer is back. */
    val waitsForComputer: String?,
    val later: Offer,
    /** The `/` list while a command is being typed. */
    val commands: CommandsPicture?,
    /** A command that signs out everywhere: asks first; send again to say yes. */
    val sweeping: String?,
    /** The person's messages not answered yet, and those that couldn't go. */
    val mine: List<OutboxLine>,
    /** Words that came back, waiting to be put back in the box. */
    val returned: List<ReturnedLine>,
    /** Messages waiting on the computer. */
    val queue: List<QueueLine>,
    val editing: EditingQueued?,
    val side: SidePicture,
    val prompts: List<SavedPrompt>,
    /** The session has ended: what is written can start a new one. */
    val gone: String?,
    /** What Enter does here, and the other way. */
    val enter: EnterPicture = EnterPicture(false, "", ""),
    /** Walking the computer's files to attach several at once; null while not walking. */
    val walk: WalkPicture? = null,
    /** Sending a kept prompt with one press: can, or why not. */
    val promptSend: Offer = Offer(false, null),
    /** The picker for sending later at a day and time; null while closed. */
    val laterPick: LaterPick? = null,
    /** Speaking into the box. While its `shown` isn't null, that is what the box shows in place of [text]. */
    val speaking: nebrio.speaking.SpeakingBox? = null,
    /** The choices of when to send are open ([BoxPart.openLaterChoices], and holding Send where the device is set so). */
    val laterChoices: Boolean = false,
) {
    companion object {
        val Empty = BoxPicture("", false, emptyList(), Press.Idle, Offer(false, null), Offer(false, null), Press.Idle, null, Offer(false, null), null, null,
            emptyList(), emptyList(), emptyList(), null, SidePicture(Offer(false, null), null, null, null, false, Press.Idle), emptyList(), null)
    }
}

/** What Enter does in the box ([sends], or a new line), in words, and how to do the other. */
@Immutable data class EnterPicture(val sends: Boolean, val enterDoes: String, val otherWay: String)
enum class EnterResult { Sent, NewLine }
/** Sending later: the days offered, hours and minutes, what is picked, and whether it can go. */
@Immutable data class LaterPick(
    val days: List<LaterDay>, val hours: List<Int>, val minutes: List<Int>, val day: Int, val hour: Int, val minute: Int,
    /** "Tomorrow at 09:30". */
    val chosen: String,
    /** Can, or why not ("That time has passed"). */
    val send: Offer,
    val press: Press,
    /** It is the phone's clock; it goes at that moment on the computer's. */
    val note: String,
)
@Immutable data class LaterDay(val index: Int, val label: String)

@Immutable data class AttachmentLine(val key: String, val name: String, val state: String, val failed: Boolean, val size: String?, val waitsForSend: Boolean)
@Immutable data class CommandsPicture(val commands: List<CommandLine>, val says: String?)
@Immutable data class CommandLine(val name: String, val description: String?, val takes: String?, val kept: Boolean, val terminalOnly: Boolean, val sweeping: Boolean, val from: String)
@Immutable data class OutboxLine(val messageId: MessageId, val text: String, val says: String, val later: String?, val actions: List<OutboxAction>)
enum class OutboxAction { Retry, SendNow, Withdraw, StartNew, SendWhereMoved, Replace, OpenTerminal }
@Immutable data class ReturnedLine(val messageId: MessageId, val text: String, val says: String, val files: Int)
@Immutable data class QueueLine(val messageId: MessageId, val text: String, val where: String, val change: Offer, val remove: Offer, val press: Press)
@Immutable data class EditingQueued(val messageId: MessageId, val text: String)
@Immutable data class SidePicture(val offer: Offer, val question: String?, val state: String?, val answer: List<Block>?, val maybeCut: Boolean, val press: Press, /** The box the question is written in. */ val field: nebrio.speaking.FieldPicture? = null)

