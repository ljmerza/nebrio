/**
 * Pairing, from the person's side (PROTOCOL.md §2). Held in memory while it runs; nothing about
 * an attempt is written to disk except the result.
 */
package nebrio.model.connection

import androidx.compose.runtime.Immutable
import nebrio.model.common.LocalAt
import nebrio.model.common.ServerKey

/**
 * A pairing link after cleaning (PROTOCOL.md §2.1). Built only when the link has a code, a well-formed fingerprint and
 * at least one usable address; otherwise there is no [PairingLink] at all, only [PairingFailure.NotAPairingLink].
 */
@Immutable
data class PairingLink(
    /** The name the link claims: cleaned to one line, no invisible or direction characters, ≤ 64 characters. For showing only. */
    val claimedName: String,
    /** The one-time code. Held in memory only, sent once in the pair request, never logged or saved. */
    val code: String,
    val fingerprint: String,
    /** Private, VPN or link-local addresses only; others were dropped. */
    val addresses: List<Address>,
    val pairedAddress: Address?,
    /** Where the link came from: decides whether the full-screen question is asked. */
    val from: From,
) {
    enum class From {
        /** The person pressed Scan: no question. */
        Scanned,
        /** The person pressed Paste, or the desktop's field: no question. */
        Pasted,
        /** A browser or another app opened it: anybody could have made it, so the full-screen question comes first. */
        Outside,
    }
}

/**
 * The full-screen question for a link from outside. Agreeing is impossible until [armedAt] (≈ 600 ms after showing);
 * a newer link replaces the question and restarts the guard. Backing out leaves no trace and spends nothing.
 */
@Immutable
data class OutsideLinkQuestion(
    val link: PairingLink,
    val shownAt: LocalAt,
    val armedAt: LocalAt,
    /** The first few addresses shown in full (at most four). */
    val shownAddresses: List<Address>,
    /** How many more there are. */
    val moreAddresses: Int,
)

/** One attempt. A cancelled attempt's id is forgotten, so a late answer to it is discarded. */
@Immutable
data class PairingAttempt(val attemptId: String, val link: PairingLink, val stage: Stage, val startedAt: LocalAt) {
    sealed interface Stage {
        /** Saying hello to every address at once; each gets 4 seconds (PROTOCOL.md §2.2). */
        data object Looking : Stage
        /** One question and one answer: with the yes the device is in. */
        data object SendingCode : Stage
        /** Done; moves on after a few seconds and then asks about notifications. */
        data class Paired(val server: ServerKey, val name: String, val replacedExisting: Boolean) : Stage
        data class Failed(val failure: PairingFailure) : Stage
    }
}

/** Why pairing failed, each with what the person does next. [canRetrySameLink] is offered only where it could work. */
sealed interface PairingFailure {
    val canRetrySameLink: Boolean

    /** What was scanned or pasted isn't a pairing link: show a fresh one on the server. */
    data object NotAPairingLink : PairingFailure { override val canRetrySameLink = false }
    /** Longer than a link can be: turned away before anything in it is read. [limit]: characters. */
    data class LinkTooLong(val limit: Int) : PairingFailure { override val canRetrySameLink = false }
    /** This device's own safe place for keys can't be used; [trouble] says why, and with it what to do. */
    data class Keychain(val trouble: KeychainTrouble) : PairingFailure { override val canRetrySameLink = true }
    /** No code on display: run the command again and leave it up. */
    data object NoCodeShowing : PairingFailure { override val canRetrySameLink = true }
    /** Ran out or already used: only a new code helps. */
    data object CodeSpent : PairingFailure { override val canRetrySameLink = false }
    /** Not the code on display. */
    data object CodeWrong : PairingFailure { override val canRetrySameLink = false }
    /** This device has guessed too often; the door opens to it again after [minutes], counted up to whole ones. */
    data class TooManyCodes(val minutes: Int) : PairingFailure { override val canRetrySameLink = false }
    /** Which side to update; the code was not spent. [offered]: the version of a newer app the server has on offer (PROTOCOL.md §2.2); on a phone only, null: none. */
    data class VersionsApart(val update: Side, val offered: String? = null) : PairingFailure {
        enum class Side { App, Server }
        override val canRetrySameLink = false
    }
    /**
     * No address led to the server: the same causes as for a paired one. With [OfflineReason.OTHER_IDENTITY] something
     * that can't prove to be the computer that made the link answered; it was never sent the code.
     */
    data class NotReached(val reason: OfflineReason, val perAddress: Map<Address, OfflineReason>) : PairingFailure {
        override val canRetrySameLink get() = reason != OfflineReason.OTHER_IDENTITY
    }
    /** The server objected in its own words, shown as they came. */
    data class ServerSaid(val says: String, override val canRetrySameLink: Boolean) : PairingFailure
}
