/**
 * More of what belongs to this device alone: whether lists show what hangs under a session, all servers at once, who
 * listens, and the desktop's window, terminal and tray. Never sent to a server.
 */
package nebrio.model.device

import androidx.compose.runtime.Immutable
import nebrio.model.common.HelperId
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.speech.SpeechChoice

/** Whether lists show helpers and isolated sessions under their session. A session in [against] goes the other way; folding is remembered too. */
@Immutable
data class HangingPrefs(val shown: Boolean = true, val against: Set<SessionAt> = emptySet(), val folded: Set<SessionAt> = emptySet()) {
    fun shownFor(s: SessionAt): Boolean = shown != (s in against)
}

/** A session on a server: ids of two servers are never compared alone. */
@Immutable data class SessionAt(val server: ServerKey, val session: SessionId)

/** One server's part of a list over all paired servers. A server that doesn't answer is named, and the rest is shown. */
@Immutable
data class ServerPart<T>(val server: ServerKey, val serverName: String, val rows: List<T>, val standing: Standing) {
    enum class Standing { Answered, Asking, NotAnswering, WithoutThis }
}
@Immutable data class AllServers<T>(val parts: List<ServerPart<T>>)

/** null in [choice]: not chosen yet; the first press of the microphone asks. */
@Immutable data class SpeechPrefs(val choice: SpeechChoice?, val holdSend: HoldSend = HoldSend.SPEAK)

/** What holding Send does when there is something in the box (DESIGN.md §10.6). When it can't be done it says so, and never does the other thing or sends. */
enum class HoldSend { SPEAK, SEND_LATER }

/** The desktop's window. */
@Immutable
data class WindowLayout(val width: Int, val height: Int, val listWidth: Int, val paneWidth: Int, val pane: PaneContent?) {
    /** Under this many units wide, each takes the place of the one before. */
    val narrow: Boolean get() = width < NarrowUnder
    companion object { const val NarrowUnder = 900; const val PaneMin = 280; const val PaneMax = 1200 }
}

/** What the third pane holds, always for the session beside it. */
sealed interface PaneContent {
    data object Changes : PaneContent
    data object IsolatedWork : PaneContent
    data class Files(val path: String?) : PaneContent
    data class Helper(val helperId: HelperId) : PaneContent
    data object Board : PaneContent
    data object Terminal : PaneContent
}

/** The terminal drawn by the app. [keysTo] is always said in the window. */
@Immutable data class TerminalPrefs(val textSize: Int, val askBeforeLines: Int = 2)
enum class KeysTo { Terminal, Window }

/** Text about to be pasted. The question is asked when the program in the terminal doesn't take a paste as one piece, or that isn't known. */
@Immutable
data class PasteQuestion(val lines: Int, val firstLine: String, val takesOnePiece: Boolean?) {
    val asks: Boolean get() = lines > 1 && takesOnePiece != true
    /** What is about to be pasted is in no log. */
    override fun toString() = "PasteQuestion(lines=$lines)"
}

/** The system's tray. [saidOnceWithout]: the person has been told that this computer has none. */
@Immutable data class TrayPrefs(val saidOnceWithout: Boolean)

/** How the desktop makes sure of the owner: it asks in words, and never leaves the question out. */
enum class OwnerAskedBy { Fingerprint, Words }

/**
 * The font of words, this device's own. Code, commands, paths, numbers in a table and the terminal keep their own of equal
 * width, whatever is chosen here. [of]: a word this version doesn't know reads as [PlusJakartaSans]; nothing is asked and nothing said.
 */
enum class WordFont(val kept: String) {
    PlusJakartaSans("plus_jakarta_sans"), AtkinsonHyperlegibleNext("atkinson_hyperlegible_next"), NotoSans("noto_sans");
    companion object {
        val AtFirst = PlusJakartaSans
        fun of(kept: String?): WordFont = entries.firstOrNull { it.kept == kept } ?: AtFirst
    }
}
