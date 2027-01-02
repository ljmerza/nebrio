/**
 * Sealed sessions, grown (`ts/sealed.ts`; PROTOCOL.md §10.3): what the server needs to run them, what a
 * sealed session left when it ended, and who started a session.
 */
package nebrio.model.sealed

import androidx.compose.runtime.Immutable
import nebrio.model.common.At
import nebrio.model.common.DeviceId
import nebrio.model.common.SessionId

@Immutable
data class SealedStatus(val container: Container, val signIn: SignIn, val canStart: Boolean, val checkedAt: At, val images: List<OfTwo>) {
    /** One of the images to choose from. [tools]: what is in it for building. */
    @Immutable data class OfTwo(val which: SealedImage, val image: Image, val bytes: Long?, val tools: List<String>)
    @Immutable data class Container(val state: State, val version: String?, val says: String, /** With [State.NotAnswering]. */ val since: At? = null) {
        enum class State(val wire: String) { Missing("missing"), NoPermission("no_permission"), NotAnswering("not_answering"), NotRunning("not_running"), Ready("ready"), TooOld("too_old"), Unknown("") }
    }
    @Immutable data class Image(val state: State, val builtAt: At?, val progress: Progress?, val says: String?) {
        enum class State(val wire: String) { Building("building"), Failed("failed"), Missing("missing"), Outdated("outdated"), Ready("ready"), Unknown("") }
        @Immutable data class Progress(val step: Int, val of: Int, val says: String)
    }
    @Immutable data class SignIn(val state: State, val endsAt: At?) {
        enum class State(val wire: String) { EndsSoon("ends_soon"), Expired("expired"), Missing("missing"), /** Never shown as missing. */ NotKnown("not_known"), Ready("ready"), Unknown("") }
    }
}

/** [says] is the server's fixed words, never text from the file. */
@Immutable
data class Finding(val kind: Kind, val path: String, val says: String, val fileId: String?) {
    /** The button is "Dealt with", not "Put back": Nebrio couldn't do anything about what lies there. */
    val toDealWith: Boolean get() = fileId != null && kind != Kind.SetAside
    enum class Kind(val wire: String) { AgentsRead("agents_read"), LinkOut("link_out"), MoreRights("more_rights"), RunsByItself("runs_by_itself"), SetAside("set_aside"), Unknown("") }
}

/** Nothing found and couldn't finish are never confused. */
sealed interface SealedLook {
    data class Looking(val since: At) : SealedLook
    data class Found(val findings: List<Finding>, val at: At) : SealedLook
    data class NothingFound(val at: At) : SealedLook
    data class Incomplete(val why: Why, val findings: List<Finding>, val at: At) : SealedLook {
        enum class Why(val wire: String) { ServerStopped("server_stopped"), Time("time"), TooManyFiles("too_many_files"), Unreadable("unreadable"), Unknown("") }
    }
    /** Shown as "the look's result can't be shown here": never as nothing found. */
    data class Unrecognised(val kind: String) : SealedLook
}

/** Who started a session. */
sealed interface StartedBy {
    data class Device(val deviceId: DeviceId, val deviceName: String) : StartedBy
    data object Computer : StartedBy
    /** By a command in another session's shell: its agent, or a person in its terminal. */
    data class Session(val sessionId: SessionId) : StartedBy
    data class Schedule(val scheduleId: String) : StartedBy
    data class Unrecognised(val kind: String) : StartedBy
}
