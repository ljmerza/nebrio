package nebrio.screens.manage

import nebrio.isolated.IsolatedReach
import nebrio.model.common.AgentKind
import nebrio.model.common.SessionId
import nebrio.model.sealed.IsolatedNote
import nebrio.model.sealed.IsolatedWorkflows
import nebrio.model.sealed.OwnQuestion
import nebrio.model.sealed.SealedImage
import nebrio.model.speech.SpeechChoice
import nebrio.speaking.TestLine

/** A page with one question for a yes at a time. */
interface AnswersYes {
    fun yes() {}
    fun no() {}
}

/** What the pages of one server's settings about isolated sessions can do: the core's `IsolatedSettings`, by the same names. */
interface IsolatedSetDoes : AnswersYes {
    /** null: no limit. */
    fun limit(n: Int?) {}
    fun note(n: IsolatedNote) {}
    /** What an agent's own workflows do while isolated sessions are always used. */
    fun workflows(w: IsolatedWorkflows) {}
    /** Room on the disk for each, and memory. */
    fun disk(s: nebrio.model.sealed.RoomSize) {}
    fun memory(s: nebrio.model.sealed.RoomSize) {}
    fun agentsNoInternet(on: Boolean) {}
    fun agentsMost(minutes: Int) {}
    /** null: never by themselves. */
    fun oldCopies(days: Int?) {}
    fun newPreset() {}
    fun editPreset(id: String) {}
    fun removePreset(id: String) {}
    fun newList() {}
    fun editList(id: String) {}
    fun removeList(id: String) {}
    // While a preset or a list is being written.
    fun name(t: String) {}
    fun forFolder(path: String?) {}
    fun agentsMay(on: Boolean) {}
    fun reach(r: IsolatedReach) {}
    fun image(i: SealedImage) {}
    fun minutes(n: Int) {}
    fun finish(minutes: Int?) {}
    fun onCopy(on: Boolean) {}
    fun cleanStart(on: Boolean, withoutProject: Boolean) {}
    fun browser(on: Boolean) {}
    fun readFolder(path: String, on: Boolean) {}
    fun list(id: String, on: Boolean) {}
    /** Null: added; else what is wrong with it. */
    fun addPlace(name: String): String? = null
    fun removePlace(name: String) {}
    /** The person has looked at how it stands now. */
    fun takeNew() {}
    fun save() {}
    fun closeEditing() {}
    // Copies and packages.
    fun readRoom() {}
    fun throwTogether() {}
    fun throwOne(id: SessionId) {}
    fun emptyPackages() {}
    /** A copy's own session. */
    fun openSession(id: SessionId) {}
}

/** Who listens on this device, and trying each (the core's `SpeechSettings`). */
interface SpeakingSetDoes {
    fun chooseHold(h: nebrio.model.device.HoldSend) {}
    fun choose(c: SpeechChoice) {}
    fun tryOne(line: TestLine) {}
}

/** One server's recogniser (the core's `ServerSpeechScreen`). */
interface ServerSpeechDoes : AnswersYes {
    fun check() {}
    fun fetch() {}
    fun stop() {}
    fun remove() {}
}

/** The answers given to agents before isolated sessions, on one server (the core's `OwnAnswersScreen`). */
interface OwnAnswersDoes {
    fun askAnew(agent: AgentKind, q: OwnQuestion) {}
    fun askAgainFor(agent: AgentKind, folder: String) {}
    fun askAgainForAll(agent: AgentKind) {}
    /** Its questions that aren't answered yet. */
    fun answer(agent: AgentKind) {}
}
