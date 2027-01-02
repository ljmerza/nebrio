package nebrio.screens.talk

import nebrio.model.accounts.Caution
import nebrio.model.asks.MenuPress
import nebrio.model.asks.RuleScope
import nebrio.model.common.AskId
import nebrio.model.common.EntryId
import nebrio.model.common.HelperId
import nebrio.model.common.MessageId
import nebrio.model.common.ProviderId
import nebrio.model.sessions.Later
import nebrio.screens.parts.TerminalDoes
import nebrio.talk.LocalFileRef
import nebrio.talk.SessionPage
import nebrio.talk.StopAction

// What a session's screen can do, and nothing else: "functions out". The screen draws a SessionPicture and calls these;
// it never sees the App or the core's mind. The names are the core's own (SessionScreen and its parts), so the joint in
// nebrio.screens only passes each call on. Every function does nothing by default, so a test or a preview gives only
// those it watches: `SessionPane(picture, object : SessionDoes {})` draws a session.

/** The chat's functions (the core's ChatPart). */
interface ChatDoes {
    fun openHelper(helper: HelperId) {}
    fun closeHelper() {}
    fun openFold(first: EntryId) {}
    fun closeFold(first: EntryId) {}
    fun scrolled(atEnd: Boolean) {}
    fun jumpToEnd() {}
    fun older() {}
    fun copy(entry: EntryId) {}
    fun copyBlock(entry: EntryId, index: Int) {}
    /** Copies [text]: a diagram's, wherever it stands. */
    fun copyText(text: String) {}
    fun link(url: String) {}
    fun cancelLink() {}
    fun openLink() {}
    fun tryAgain() {}
    /** A file named in the chat (a step's, or one the person sent), into the viewer; it does nothing when it can't. */
    fun openFile(link: nebrio.talk.FileLink) {}
}

/** The asks' functions (the core's AskPart). */
interface AskDoes {
    fun allowOnce(id: AskId) {}
    fun refuse(id: AskId) {}
    /** With the word that stands in [note]. */
    fun refuseWithNote(id: AskId) {}
    fun allowAlways(id: AskId, rule: String, scope: RuleScope) {}
    fun allowLookups(id: AskId) {}
    fun decline(id: AskId) {}
    fun acceptPlan(id: AskId) {}
    fun keepPlanningWithNote(id: AskId) {}
    /** The box for a word with a no, or with keeping to the plan. */
    fun note(id: AskId): WordsDoes = object : WordsDoes {}
    fun pick(id: AskId, questionId: String, option: Int) {}
    /** The box for an answer in one's own words. */
    fun own(id: AskId, questionId: String): WordsDoes = object : WordsDoes {}
    fun sendAnswers(id: AskId) {}
    fun allowMany() {}
    fun press(p: MenuPress) {}
    /** Answers the prompt that allows what was blocked; what stays makes sure of the owner first. */
    fun allowBlocked(choice: nebrio.model.asks.TerminalMenu.AllowBlocked.Choice) {}
}

/** What the session set going and waits for (the core's AwaitedPart). */
interface AwaitedDoes {
    fun fold(thingId: String) {}
    fun go(thingId: String) {}
    /** Asks the agent to stop a call in the background. */
    fun stop(callId: String) {}
    fun say(thingId: String, choice: nebrio.talk.AwaitedChoice) {}
}

/** The box's functions (the core's BoxPart). */
interface BoxDoes : WordsDoes {
    fun dictated(text: String) {}
    /** The side question's box. */
    val aside: WordsDoes get() = object : WordsDoes {}
    /** When to send it: after a rest, when a limit lifts, at a time. */
    fun openLaterChoices() {}
    fun closeLaterChoices() {}
    fun attach(file: LocalFileRef) {}
    fun attachServerFile(path: String) {}
    fun removeAttachment(key: String) {}
    fun retryAttachment(key: String) {}
    fun send(later: Later? = null) {}
    /** Enter pressed, with what was held ([command]: Ctrl or ⌘); true when it sent, false for a new line. */
    fun enter(shift: Boolean, command: Boolean): Boolean = false
    fun openLater() {}
    fun pickLater(day: Int, hour: Int, minute: Int) {}
    fun sendLater() {}
    fun closeLater() {}
    /** The box's words, to go again and again, or later than the box's own sheet can say (the core's App.sendLater). */
    fun laterAgain() {}
    fun keepSweeping() {}
    /** The computer's files, walked through and several attached at once. */
    val computerFiles: WalkDoes get() = object : WalkDoes {}
    fun useCommand(name: String) {}
    fun keepCommand(name: String, keep: Boolean) {}
    fun putBack(messageId: MessageId) {}
    fun retry(messageId: MessageId) {}
    fun recall(messageId: MessageId) {}
    fun replaceTerminalWords(messageId: MessageId) {}
    fun sendWhereMoved(messageId: MessageId) {}
    fun startNewWith(messageId: MessageId) {}
    fun startNewWithBox() {}
    fun openTerminal() {}
    fun changeQueued(messageId: MessageId) {}
    fun editQueued(text: String) {}
    fun saveQueued() {}
    fun cancelQueued() {}
    fun removeQueued(messageId: MessageId) {}
    /** Asks what stands in the side question's box. */
    fun askAside() {}
    fun closeAside() {}
    fun usePrompt(promptId: String) {}
    fun savePrompt(title: String) {}
    fun removePrompt(promptId: String) {}
    fun changePrompt(promptId: String, title: String, text: String) {}
    fun sendPrompt(promptId: String) {}
}

/** The changes' functions (the core's ChangePart). */
interface ChangeDoes {
    /** Which account it goes on with ([nebrio.talk.ChangesPicture.account]). */
    fun chooseAccount(accountId: String) {}
    fun accountYes(drawn: nebrio.talk.AccountQuestion) {}
    fun accountNo() {}
    /** Less at stake in place of a yes: a new isolated session, or one on a copy. */
    fun saferInstead(way: nebrio.model.common.AtStake.Safer) {}
    fun trust(yes: Boolean) {}
    fun trustLater() {}
    fun confirm() {}
    fun decline() {}
    fun rename(name: String) {}
    fun loadModels() {}
    fun searchModels(query: String) {}
    fun setModel(model: String?) {}
    fun setEffort(effort: String?) {}
    fun setCaution(caution: Caution) {}
    fun clear() {}
    fun goBackPreview(entry: EntryId) {}
    fun cancelGoBack() {}
    fun goBack() {}
    fun openHandOver() {}
    fun closeHandOver() {}
    fun moveAgent(tell: nebrio.model.wire.MoveAgent.Tell, model: String?, caution: Caution?) {}
    fun moveProvider(provider: ProviderId) {}
    /** To another of what Claude Code runs on ([nebrio.talk.ChangesPicture.entries]). */
    fun moveTo(entryId: String) {}
    fun stop() {}
    fun end() {}
    fun pickUp() {}
    fun goWithoutInternet() {}
    fun restart() {}
    fun takeOff() {}
    fun putBack(fileId: String) {}
    fun dealtWith(fileId: String) {}
    fun stopAction(a: StopAction) {}
    fun refreshUse() {}
}

/** One of the session's pages (the core's page parts): opened, put away, read again. */
interface PageDoes {
    fun open() {}
    fun close() {}
    fun readAgain() {}
}

/** The MCP servers' page. */
interface ToolServersDoes : PageDoes {
    fun reconnect(name: String) {}
    /** On or off for this session; [keep]: for new sessions too. */
    fun switch(name: String, on: Boolean, keep: Boolean = false) {}
    fun yes() {}
    fun no() {}
}

/** The refused calls' page. */
interface RefusedDoes : PageDoes {
    fun letThrough(id: String) {}
    fun putAway(id: String) {}
}

/**
 * All a session's screen can do: its parts' functions, and the few that leave it (back, the session's choices,
 * another app's page). The time comes from here too, so a screen never reads a clock.
 */
interface SessionDoes {
    val chat: ChatDoes get() = object : ChatDoes {}
    val asks: AskDoes get() = object : AskDoes {}
    val box: BoxDoes get() = object : BoxDoes {}
    val changes: ChangeDoes get() = object : ChangeDoes {}
    val terminal: TerminalDoes get() = object : TerminalDoes {}
    val rules: PageDoes get() = object : PageDoes {}
    val toolServers: ToolServersDoes get() = object : ToolServersDoes {}
    val background: PageDoes get() = object : PageDoes {}
    /** What the session waits for: the first part of the page [background] opens. */
    val awaited: AwaitedDoes get() = object : AwaitedDoes {}
    val refused: RefusedDoes get() = object : RefusedDoes {}
    /** An isolated session: its time, its work, bringing it, pushing it, its patch. */
    val isolated: IsolatedDoes get() = object : IsolatedDoes {}
    /** What can be done about speaking, whichever box is spoken to. */
    val speaking: SpeakingDoes get() = object : SpeakingDoes {}

    /** Opens one of the session's pages (the core's SessionScreen.show). */
    fun show(page: SessionPage) = pagePart(page).open()

    /** The part behind one of the pages. */
    fun pagePart(page: SessionPage): PageDoes = when (page) {
        SessionPage.Rules -> rules
        SessionPage.ToolServers -> toolServers
        SessionPage.Background -> background
        SessionPage.Refused -> refused
    }

    /** Opens what one of the agents' boxes stands for. */
    fun openBox(o: nebrio.model.sessions.HangingLine.Opens) {}
    /** Asks again for everyone at work. */
    fun boardAgain() {}

    /** Opens one of the panes the core offers for this session ([PaneState.panes]), beside it or, narrow, in its place. */
    fun openPane(p: nebrio.model.device.PaneContent) {}

    /** Closes the pane that is open. */
    fun closePane() {}

    /** Back, when the session is shown alone. */
    fun back() {}

    /** Opens the session's choices (rename first), which belong to Home. */
    fun choices() {}

    /** Opens the session's folder among the files. */
    fun openFolder(path: String) {}

    /** Opens the account of the session's agent on its server. */
    fun openAccount() {}

    /** The project's files, in the app's folder screen (the core's SessionScreen.openFiles). */
    fun openFiles() {}
    /** Puts away the sheet the screen was opened on from elsewhere ([nebrio.talk.ViewedPicture.sheet]). */
    fun closeSheet() {}
    /** Opens the screen on one of its parts, as Home's menu does. */
    fun openOn(on: nebrio.talk.SessionOn) {}
    /** A plan or a scratch file, into the viewer. */
    fun openPrivate(line: nebrio.talk.PrivateFileLine) {}
    /** The session that started this one, or one it started. */
    fun openRelative(id: nebrio.model.common.SessionId) {}
    /** Goes to the conversation this one goes on in. */
    fun openContinued() {}

    /** The time now, in ms. */
    fun now(): Long = 0L
}
