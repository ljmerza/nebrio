package nebrio.tools

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import nebrio.manage.AgentSetupScreen
import nebrio.manage.Press
import nebrio.manage.ScreenMind
import nebrio.manage.YesQuestion
import nebrio.manage.picture
import nebrio.model.setup.ToolServerForm
import nebrio.talk.Offer

enum class ToolScope(val wire: String) { User("user"), Project("project"), Local("local") }
@Immutable data class ScopeChoice(val scope: ToolScope, val label: String, val chosen: Boolean, val offer: Offer)
/** A header or variable: its name, and only whether a value was written (NS-24: the value is never in a picture). */
@Immutable data class SecretField(val name: String, val filled: Boolean)
@Immutable data class AddToolPicture(val title: String, val name: String, val byCommand: Boolean, val address: String, val events: Boolean, val command: String, val args: List<String>, val fields: List<SecretField>,
    val writeOnly: String, val scopes: List<ScopeChoice>, val note: String?, val add: Offer, val addLabel: String, val press: Press, val question: YesQuestion?, val added: Boolean, val spoken: String)

/**
 * Adding a tool server by a form: by address or by command, its headers or variables, for whom. It goes as a
 * change of [setup] with the server's yes (the exact change shown). Values are held only until it was added or the form closes.
 */
class AddToolScreen internal constructor(private val setup: AgentSetupScreen, private val codex: Boolean, parent: CoroutineScope) : ScreenMind(parent) {
    private data class F(val name: String = "", val byCommand: Boolean = false, val address: String = "", val events: Boolean = false, val command: String = "", val args: List<String> = emptyList(),
        val fields: List<Pair<String, String>> = emptyList(), val scope: ToolScope = ToolScope.User, val sent: Boolean = false, val added: Boolean = false) { override fun toString() = "AddToolForm(…)" }
    private val st = MutableStateFlow(F())
    val picture: StateFlow<AddToolPicture> = scope.picture(st, setup.picture) { f, s ->
        val folder = s.folders.firstOrNull { it.chosen }?.path != null
        val block = blocked(f, folder)
        val offer = s.second?.add ?: Offer(false, null)
        AddToolPicture(WordsTools.addTitle, f.name, f.byCommand, f.address, f.events, f.command, f.args, f.fields.map { SecretField(it.first, it.second.isNotEmpty()) }, WordsTools.writeOnly,
            if (codex) emptyList() else ToolScope.entries.map { ScopeChoice(it, WordsTools.scope(it.wire), it == f.scope, if (it == ToolScope.User || folder) Offer.Yes else Offer.no(WordsTools.noFolder)) },
            if (codex) WordsTools.codexEverywhere else null,
            if (s.press.busy) Offer(false, null) else if (!offer.can) offer else if (block != null) Offer.no(block) else Offer.Yes, WordsTools.add, if (f.sent) s.press else Press.Ready, if (f.sent) s.question else null, f.added,
            listOfNotNull(WordsTools.addTitle, f.name.ifBlank { null }, block).joinToString(". "))
    }

    private fun blocked(f: F, folder: Boolean): String? {
        if (!Names.matches(f.name)) return WordsTools.noName
        if (f.fields.any { it.first.isBlank() }) return WordsTools.noField
        if (f.fields.map { if (f.byCommand) it.first else it.first.lowercase() }.let { it.toSet().size != it.size }) return WordsTools.twice
        if (!codex && f.scope != ToolScope.User && !folder) return WordsTools.noFolder
        if (f.byCommand) return if (f.command.isBlank()) WordsTools.noCommand else null
        val a = f.address.trim()
        return when {
            ToolAddresses.opens(a) || ToolAddresses.isLoopback(a) -> null
            a.substringAfter("://", "").substringBefore('/').contains('@') -> WordsTools.addressSecret
            a.startsWith("http://") -> WordsTools.plainAddress
            else -> WordsTools.noAddress
        }
    }

    private fun edit(f: (F) -> F) { st.update { f(it).copy(sent = it.sent && setup.picture.value.press.busy, added = false) } }
    fun name(t: String) = edit { it.copy(name = t.trim()) }
    fun byCommand(on: Boolean) = edit { it.copy(byCommand = on, fields = emptyList()) }
    fun address(t: String) = edit { it.copy(address = t) }
    /** The older way of answering, as a stream of events (`sse`). */
    fun events(on: Boolean) = edit { it.copy(events = on) }
    fun command(t: String) = edit { it.copy(command = t) }
    fun args(list: List<String>) = edit { it.copy(args = list) }
    fun scope(s: ToolScope) = edit { it.copy(scope = s) }
    fun addField() = edit { it.copy(fields = it.fields + ("" to "")) }
    fun field(index: Int, name: String) = edit { it.copy(fields = it.fields.mapIndexed { i, x -> if (i == index) name.trim() to x.second else x }) }
    fun value(index: Int, value: CharArray) { val v = String(value); value.fill('\u0000'); edit { it.copy(fields = it.fields.mapIndexed { i, x -> if (i == index) x.first to v else x }) } }
    fun removeField(index: Int) = edit { it.copy(fields = it.fields.filterIndexed { i, _ -> i != index }) }

    fun add() {
        if (!picture.value.add.can) return
        val f = st.value
        val form = if (f.byCommand) ToolServerForm.Command(f.command.trim(), f.args, f.fields) else ToolServerForm.Address(f.address.trim(), if (f.events) "sse" else "http", f.fields)
        st.update { it.copy(sent = true) }
        setup.addToolServer(f.name, if (codex) ToolScope.User else f.scope, form) { st.value = F(added = true) }
    }
    fun yes() { setup.yes() }
    fun no() { setup.no(); st.update { it.copy(sent = false) } }
    override fun close() { st.value = F(); super.close() }

    /** The letters both agents take in a tool server's name, for it becomes part of its tools' names. */
    private companion object { val Names = Regex("[A-Za-z0-9_-]{1,64}") }
}
