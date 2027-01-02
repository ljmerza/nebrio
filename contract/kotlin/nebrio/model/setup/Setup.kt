/**
 * An agent's own setup on one server (`ts/setup.ts`). The agent's files are the truth, shared with the
 * terminal; the app shows a reading and sends single changes based on a file revision. Values of secrets never arrive:
 * a cover `⟦hidden:N⟧` stands in, and sent back unchanged in the same place means "leave it".
 */
package nebrio.model.setup

import androidx.compose.runtime.Immutable
import nebrio.model.common.AgentKind

enum class Counts(val wire: String) { NewSessions("new_sessions"), NextCommand("next_command"), NextUpdate("next_update"), Now("now"), Restart("restart"), Unknown("") }

enum class Risk(val wire: String) { Asks("asks"), Harmless("harmless"), NeverOn("never_on"), Unknown("") }

enum class Level(val wire: String) { Managed("managed"), Local("local"), Project("project"), User("user"), CodexConfig("codex_config"), Unknown("") }

@Immutable
data class SetupFile(val level: Level, val path: String, val revision: String, val state: State) {
    /** Broken, read-only and linked files can't be changed from here; a broken one is never shown. */
    enum class State(val wire: String) { Broken("broken"), Link("link"), Missing("missing"), Ok("ok"), ReadOnly("read_only"), Unknown("") }
}

@Immutable
data class EverydayChoice(
    val key: String, val model: String?, val value: String?, val choices: List<String>, val level: Level, val counts: Counts,
    /** The one of [choices] that means "off", where there is one; every other is a way of being on. Null: a list with no off. */
    val off: String? = null,
)

/** [valueJson] null when hidden. */
@Immutable
data class SettingItem(val key: String, val valueJson: String?, val hidden: Boolean, val description: String?, val level: Level, val counts: Counts, val risk: Risk, val unknownToApp: Boolean)

@Immutable
data class RuleItem(val id: String, val list: String, val rule: nebrio.model.common.ShortText, val level: Level, val wouldBeIgnored: Boolean)

@Immutable
data class EnvItem(val name: String, val level: Level, val wins: Boolean, val value: Value, val risk: Risk) {
    sealed interface Value {
        data object Hidden : Value
        /** [written]: what stands in the file for on and off; null: "1" and "0". */
        data class Switch(val on: Boolean, val written: Written? = null) : Value
        data class Written(val on: String, val off: String)
        data object Empty : Value
    }
}

@Immutable
data class ToolServerItem(val name: String, val definedAt: String, val state: String, val tools: List<Pair<String, String?>>, val approval: String?, val definitionJson: String, val canUndo: Boolean,
    /** null: not known or not needed. */
    val signedIn: Boolean? = null)

@Immutable
data class PluginItem(val id: String, val name: String, val marketplace: String, val version: String?, val on: Boolean, val builtin: Boolean, val commands: Int, val skills: Int, val helpers: Int, val toolServers: Int, val contextTokens: Long?, val updateAvailable: Boolean, val options: List<Option>) {
    @Immutable data class Option(val key: String, val valueJson: String?, val sensitive: Boolean)
}

@Immutable
data class SkillItem(val name: String, val state: String, val fixedBy: String?,
    /** What it takes of each session's memory; null: not known. */
    val contextTokens: Long? = null)

@Immutable
data class SetupView(
    val agent: AgentKind,
    val version: String?,
    val account: String,
    val folder: String?,
    val files: List<SetupFile>,
    val everyday: List<EverydayChoice>,
    val settings: List<SettingItem>,
    val rules: List<RuleItem>,
    val env: List<EnvItem>,
    val toolServers: List<ToolServerItem>,
    val plugins: List<PluginItem>,
    val skills: List<SkillItem>,
    /** Entries left out; a list never passes for complete. */
    val leftOut: Int,
    /** null = nothing to undo. */
    val undo: String?,
    /** What this agent can't do at all; null: not known, empty: nothing. */
    val cannot: List<CannotDo>? = null,
    /** The account whose setup this is; null: there is only the usual one. */
    val accountName: String? = null,
    /** Parts that follow the usual folder: changed there. */
    val follows: List<nebrio.model.accounts.SharedPart> = emptyList(),
    /** null: not known. */
    val marketplaces: List<Marketplace>? = null,
) {
    @Immutable data class Marketplace(val name: String, val source: nebrio.model.common.ShortText?, val updatedAt: nebrio.model.common.At?)
}

/** One change (mirrors `SetupChange`); JSON values travel as text and are parsed by the server. */
sealed interface SetupChange {
    data class SetSetting(val key: String, val valueJson: String) : SetupChange
    data class RemoveSetting(val key: String) : SetupChange
    data class SetEveryday(val key: String, val value: String?, val model: String?) : SetupChange
    data class AddRule(val list: String, val rule: String, val keepAsTyped: Boolean) : SetupChange
    data class ChangeRule(val id: String, val rule: String, val keepAsTyped: Boolean) : SetupChange
    data class MoveRule(val id: String, val toList: String) : SetupChange
    data class RemoveRule(val id: String) : SetupChange
    /** [value] null with [keep] true = leave the stored value. Typed values are held only until sent. */
    data class SetEnv(val name: String, val value: String?, val keep: Boolean) : SetupChange
    data class RemoveEnv(val name: String) : SetupChange
    data class ToolServerPut(val name: String, val definitionJson: String) : SetupChange
    /** [scope]: `user`, `project` or `local`; null: as before (where it is defined). */
    data class ToolServerSwitch(val name: String, val on: Boolean, val scope: String? = null) : SetupChange
    data class ToolServerRemove(val name: String) : SetupChange
    data class ToolServerApprove(val name: String, val approve: Boolean) : SetupChange
    data class ToolServerSignIn(val name: String) : SetupChange
    data class ToolServerSignOut(val name: String) : SetupChange
    /** [scope]: `user` or `project`; null: for the person. */
    data class PluginInstall(val id: String, val marketplace: String, val scope: String? = null) : SetupChange
    data class PluginUpdate(val id: String) : SetupChange
    data class PluginSwitch(val id: String, val on: Boolean) : SetupChange
    data class PluginRemove(val id: String) : SetupChange
    data class PluginOption(val id: String, val key: String, val valueJson: String) : SetupChange
    data class MarketplaceAdd(val source: String) : SetupChange
    data class MarketplaceRemove(val name: String) : SetupChange
    data class SkillSet(val name: String, val state: String) : SetupChange
    data class ReplaceText(val text: String) : SetupChange
    /** One marketplace by [name], or all when null. */
    data class MarketplaceUpdate(val name: String?) : SetupChange
    data class ToolServerAdd(val name: String, val scope: String, val form: ToolServerForm) : SetupChange
    data object ApprovalsForget : SetupChange
}
