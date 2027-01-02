/**
 * What Claude Code runs on (`ts/runs-on.ts`; PROTOCOL.md §11.21): one list for each server, over its subscriptions ([AgentAccount]) and
 * its providers ([Provider]). An entry has the id of the one or the other; what only that kind has is said there.
 */
package nebrio.model.accounts

import androidx.compose.runtime.Immutable

enum class EntryKind(val wire: String) {
    AnthropicKey("anthropic_key"), OpenRouter("openrouter"), OwnAddress("own_address"),
    /** The usual folder, set up for a cloud's service by the person, as Claude Code itself says. */
    OwnSetup("own_setup"),
    Service("service"), Subscription("subscription"), Unknown("")
}

/** [NotKnown]: never shown as in order, nor as in trouble. [Unknown] is shown as that. */
enum class EntryState(val wire: String) { NotKnown("not_known"), Ready("ready"), SignedOut("signed_out"), Trouble("trouble"), Unknown("") }

@Immutable
data class RunsOnEntry(
    /** The account's or the provider's. */
    val entryId: String, val name: String, val kind: EntryKind, val serviceId: String?,
    /** Who is paid, and how. The server's sentence. */
    val paid: String,
    /** New sessions start on it unless something else is chosen. */
    val forNew: Boolean,
    val state: EntryState, val says: String?,
    /** Sessions that stay on it until somebody moves them. */
    val running: Int,
    /** Why no isolated session can run on it; null: one can. */
    val notIsolated: String?,
)

/** [entries]: the subscriptions first, the main one before the others. */
@Immutable
data class RunsOn(val revision: String, val entries: List<RunsOnEntry>)

/** Names the isolated sessions' own sign-in where a start names an entry. No entry has this id. */
const val ISOLATED_SIGN_IN = "isolated"

/** A service the form knows of: help for filling it in, and never a condition. */
@Immutable
data class Service(val serviceId: String, val name: String, /** Empty: Anthropic's own, and the form asks for none. */ val addresses: List<Address>, val key: Key, val sees: String, val paid: String, val notes: List<String>) {
    @Immutable data class Address(val address: String, /** For whom, where there are several. */ val where: String?)
    enum class Key(val wire: String) { AnyWord("any_word"), Needed("needed"), Unknown("") }
}
