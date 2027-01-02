/**
 * Speaking instead of typing (`ts/speech.ts`; PROTOCOL.md §11.6). The words and the sound are in memory
 * only; no type here is ever written to disk or to the debug log, except [SpeechChoice].
 */
package nebrio.model.speech

import androidx.compose.runtime.Immutable
import nebrio.model.common.At

@Immutable
data class SpeechStatus(val state: State, val languages: List<String>, val ownBytes: Long?, val checkedAt: At, /** Who made the server's own recogniser and under which licence, a line each; shown whole where it is offered. */ val credit: String? = null) {
    sealed interface State {
        data class Ready(val by: By) : State { enum class By(val wire: String) { Found("found"), Own("own"), Unknown("") } }
        data class CanFetch(val bytes: Long) : State
        data class Fetching(val got: Long, val bytes: Long, val step: Step) : State {
            enum class Step(val wire: String) { Checking("checking"), Downloading("downloading"), Unpacking("unpacking"), Unknown("") }
        }
        data class Failed(val why: Why, val says: String, val at: At, val bytes: Long) : State {
            enum class Why(val wire: String) { DidNotStart("did_not_start"), DiskFull("disk_full"), DownloadFailed("download_failed"), WrongFile("wrong_file"), Other("other"), Unknown("") }
        }
        data class Cannot(val why: Why, val says: String) : State {
            enum class Why(val wire: String) { TooLittleDisk("too_little_disk"), TooLittleMemory("too_little_memory"), WrongKind("wrong_kind"), Unknown("") }
        }
        /** Counts as a server that can't listen. */
        data class Unrecognised(val kind: String) : State
    }
    val canListen: Boolean get() = state is State.Ready
}

/** Frames of `/v1/take`. Sound itself goes as binary messages. */
sealed interface SpeechFrame {
    data class Start(val takeId: String, val language: String?) : SpeechFrame
    /** [keep] false: dropped by the person. */
    data class Stop(val takeId: String, val keep: Boolean) : SpeechFrame
    data class Ready(val takeId: String) : SpeechFrame
    data class Words(val takeId: String, val n: Int, val heard: String, val guess: String) : SpeechFrame {
        /** What was said is in no log. */
        override fun toString() = "Words(n=$n, ${heard.length}+${guess.length} characters)"
    }
    data class Done(val takeId: String, val text: String) : SpeechFrame {
        override fun toString() = "Done(${text.length} characters)"
    }
    data class Failed(val takeId: String, val why: Why, val says: String) : SpeechFrame {
        enum class Why(val wire: String) { CannotListen("cannot_listen"), ListenerStopped("listener_stopped"), TooFast("too_fast"), TooLong("too_long"), TooMany("too_many"), TooSlow("too_slow"), Unknown("") }
    }
    data class Unrecognised(val type: String) : SpeechFrame

    companion object {
        const val Rate = 16_000
        const val MaxChunkBytes = Rate * 2
        const val MaxSeconds = 900
        /** No [Ready] by then: the phone's own listener takes over, given the sound so far where it can take it. */
        const val ReadyWithinMs = 3_000L
        /** No [Done] by then after [Stop]: what is shown stays, and is said to be unfinished. */
        const val DoneWithinMs = 5_000L
    }
}

/** Who listens, chosen once for the device. The settings say where the sound goes for each. */
enum class SpeechChoice(val stored: String) { PhoneListener("phone"), PhoneOffline("phone_offline"), SessionServer("server") }

/** One take, as the box shows it. Memory only. [cursor]: where the words go; [replaces]: what was selected there, put back when the take is dropped. */
@Immutable
data class Take(val takeId: String, val by: SpeechChoice, val handedOverFrom: SpeechChoice?, val before: String, val cursor: Int, val replaces: String, val heard: String, val guess: String, val state: State) {
    enum class State { Starting, Listening, Finishing, Finished, Failed }
    /** What the person said is in no log. */
    override fun toString() = "Take(by=$by, state=$state, before=${before.length}, replaces=${replaces.length}, heard=${heard.length}, guess=${guess.length})"
}

/** The test in the settings: one line for each listener. Shown, never kept. */
@Immutable
data class ListenerTest(val by: SpeechChoice, val server: nebrio.model.common.ServerKey?, val firstWordsMs: Long?, val doneMs: Long?, val wrongWords: Int?, val ofWords: Int, val failed: String?)
