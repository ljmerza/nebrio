/**
 * Everything an app sends, from the model's types to JSON text (`ts/frames.ts`, PROTOCOL.md §1.5): a value that is
 * "not known" or not chosen is left out; "none" is written as `null` where the protocol has it (`session.set_model`'s
 * "the agent's default", `set_everyday`'s "unset"). Secrets typed by the person (`CharArray`) are written straight into
 * the frame without an intermediate String; the caller zeroes them after sending.
 */
package nebrio.model.wire

import nebrio.model.accounts.KeyInput
import nebrio.model.accounts.ProviderPicks
import nebrio.model.asks.AskReply
import nebrio.model.asks.MenuPress
import nebrio.model.chat.ChatCursor
import nebrio.model.chat.ConversationRef
import nebrio.model.sessions.AttachmentRef
import nebrio.model.sessions.Later
import nebrio.model.setup.SetupChange

/** The model can't be written as it is (a value meant to hold JSON text doesn't, or a variant can't be sent). */
class WireWriteException(message: String) : IllegalArgumentException(message)

/** A small streaming JSON writer: commas and nesting are tracked, nothing is built twice. */
internal class JsonOut(capacity: Int = 256) {
    val sb = StringBuilder(capacity)
    private val firstStack = ArrayList<Boolean>()
    private var first = true

    private fun sep() { if (!first) sb.append(','); first = false }

    private fun key(name: String) { sep(); Json.quote(sb, name); sb.append(':') }

    inline fun obj(block: JsonOut.() -> Unit) { open('{'); block(); close('}') }
    inline fun arr(block: JsonOut.() -> Unit) { open('['); block(); close(']') }

    fun open(c: Char) { sb.append(c); firstStack.add(first); first = true }
    fun close(c: Char) { sb.append(c); first = firstStack.removeAt(firstStack.size - 1) }

    /** An item in an array, or the whole document. */
    fun item(): JsonOut { sep(); return this }

    fun str(name: String, value: String) { key(name); Json.quote(sb, value) }
    fun str(name: String, value: String?, omitNull: Boolean) { if (value != null) str(name, value) else if (!omitNull) nul(name) }
    fun opt(name: String, value: String?) { if (value != null) str(name, value) }
    fun chars(name: String, value: CharArray) { key(name); Json.quote(sb, value) }
    fun num(name: String, value: Long) { key(name); sb.append(value) }
    fun num(name: String, value: Int) { key(name); sb.append(value) }
    fun bool(name: String, value: Boolean) { key(name); sb.append(if (value) "true" else "false") }
    fun opt(name: String, value: Boolean?) { if (value != null) bool(name, value) }
    fun nul(name: String) { key(name); sb.append("null") }

    /** JSON carried as text in the model (a setting's value, an MCP server's definition): checked and written as JSON. */
    fun rawJson(name: String, jsonText: String) {
        val v = try { Json.parse(jsonText, JsonLimits(maxChars = 1_000_000, nestedAtMost = 64)) } catch (_: JsonSyntaxError) {
            throw WireWriteException("$name doesn't hold JSON")
        }
        key(name); Json.writeTo(sb, v)
    }

    inline fun objField(name: String, block: JsonOut.() -> Unit) { key0(name); obj(block) }
    inline fun arrField(name: String, block: JsonOut.() -> Unit) { key0(name); arr(block) }
    fun strings(name: String, values: List<String>) = arrField(name) { for (v in values) { item(); Json.quote(sb, v) } }
    fun key0(name: String) = key(name)

    override fun toString(): String = sb.toString()
}

private inline fun write(block: JsonOut.() -> Unit): String = JsonOut().apply { obj(block) }.toString()

// ---------------------------------------------------------------------------------------------------------------------
// Pieces

internal fun JsonOut.attachment(a: AttachmentRef) = obj {
    when (a) {
        is AttachmentRef.Upload -> { str("kind", "upload"); str("uploadId", a.uploadId.value); str("name", a.name); num("size", a.size); bool("picture", a.picture) }
        is AttachmentRef.ServerFile -> { str("kind", "server_file"); str("path", a.path); str("name", a.name) }
        is AttachmentRef.Unrecognised -> throw WireWriteException("an attachment of a kind only a newer server knows can't be sent")
    }
}

private fun JsonOut.attachments(name: String, list: List<AttachmentRef>) = arrField(name) { for (a in list) { item(); attachment(a) } }

private fun JsonOut.later(l: Later) = obj {
    when (l) {
        Later.NextRest -> str("kind", "next_rest")
        Later.LimitLifts -> str("kind", "limit_lifts")
        is Later.AtTime -> { str("kind", "at"); num("at", l.at) }
        is Later.Unrecognised -> throw WireWriteException("a 'later' of a kind only a newer server knows can't be sent")
    }
}

private fun JsonOut.conversation(name: String, c: ConversationRef) = objField(name) {
    str("sessionId", c.sessionId.value)
    opt("helperId", c.helperId?.value)
}

private fun JsonOut.cursor(c: ChatCursor) = objField("cursor") { str("epoch", c.epoch); num("revision", c.revision); num("lastOrder", c.lastOrder) }

private fun JsonOut.reply(r: AskReply) = objField("reply") {
    when (r) {
        is AskReply.AllowAlways -> {
            if (r.scope == nebrio.model.asks.RuleScope.Unknown) throw WireWriteException("a rule needs a scope")
            str("kind", "allow_always"); str("rule", r.rule); str("scope", r.scope.wire)
        }
        AskReply.AllowLookups -> str("kind", "allow_lookups")
        AskReply.AllowOnce -> str("kind", "allow_once")
        is AskReply.Answers -> {
            str("kind", "answer")
            arrField("answers") {
                for (g in r.answers) {
                    item(); obj {
                        str("questionId", g.questionId)
                        arrField("chosen") { for (c in g.chosen) { item(); sb.append(c) } }
                        opt("freeWords", g.freeWords)
                    }
                }
            }
        }
        AskReply.PlanIsGood -> str("kind", "approve_plan")
        AskReply.Decline -> str("kind", "decline")
        is AskReply.PlanOn -> { str("kind", "keep_planning"); opt("note", r.note) }
        is AskReply.Refuse -> { str("kind", "refuse"); opt("note", r.note) }
    }
}

private fun JsonOut.press(p: MenuPress) = objField("press") {
    when (p) {
        is MenuPress.Pick -> { str("kind", "pick"); num("index", p.index) }
        is MenuPress.Toggle -> { str("kind", "toggle"); num("index", p.index) }
        MenuPress.Submit -> str("kind", "submit")
        is MenuPress.Step -> { str("kind", "step"); num("index", p.index) }
        is MenuPress.Allow -> {
            if (p.choice == nebrio.model.asks.TerminalMenu.AllowBlocked.Choice.Unknown) throw WireWriteException("a choice only a newer server knows can't be pressed")
            str("kind", "allow"); str("choice", p.choice.wire); str("digest", p.digest)
        }
    }
}

private fun JsonOut.key(k: KeyInput) = objField("key") {
    when (k) {
        is KeyInput.Typed -> { str("kind", "set"); chars("key", k.key) }
        KeyInput.Keep -> str("kind", "keep")
        KeyInput.None -> str("kind", "none")
    }
}

private fun JsonOut.models(m: ProviderPicks) = objField("models") {
    opt("main", m.main); opt("large", m.large); opt("middle", m.middle); opt("small", m.small)
}

private fun JsonOut.choice(name: String, c: SetModel.Choice?) {
    when (c) {
        null -> Unit
        SetModel.ResetToDefault -> nul(name)
        is SetModel.To -> str(name, c.value)
    }
}

private fun JsonOut.change(c: SetupChange) = objField("change") {
    when (c) {
        is SetupChange.SetSetting -> { str("kind", "set_setting"); str("key", c.key); rawJson("value", c.valueJson) }
        is SetupChange.RemoveSetting -> { str("kind", "remove_setting"); str("key", c.key) }
        is SetupChange.SetEveryday -> { str("kind", "set_everyday"); str("key", c.key); str("value", c.value, omitNull = false); opt("model", c.model) }
        is SetupChange.AddRule -> { str("kind", "add_rule"); str("list", c.list); str("rule", c.rule); bool("keepAsTyped", c.keepAsTyped) }
        is SetupChange.ChangeRule -> { str("kind", "change_rule"); str("id", c.id); str("rule", c.rule); bool("keepAsTyped", c.keepAsTyped) }
        is SetupChange.MoveRule -> { str("kind", "move_rule"); str("id", c.id); str("toList", c.toList) }
        is SetupChange.RemoveRule -> { str("kind", "remove_rule"); str("id", c.id) }
        is SetupChange.SetEnv -> { str("kind", "set_env"); str("name", c.name); opt("value", c.value); bool("keep", c.keep) }
        is SetupChange.RemoveEnv -> { str("kind", "remove_env"); str("name", c.name) }
        is SetupChange.ToolServerPut -> { str("kind", "tool_server_put"); str("name", c.name); rawJson("definition", c.definitionJson) }
        is SetupChange.ToolServerSwitch -> { str("kind", "tool_server_switch"); str("name", c.name); bool("on", c.on); opt("scope", c.scope) }
        is SetupChange.ToolServerRemove -> { str("kind", "tool_server_remove"); str("name", c.name) }
        is SetupChange.ToolServerApprove -> { str("kind", "tool_server_approve"); str("name", c.name); bool("approve", c.approve) }
        is SetupChange.ToolServerSignIn -> { str("kind", "tool_server_sign_in"); str("name", c.name) }
        is SetupChange.ToolServerSignOut -> { str("kind", "tool_server_sign_out"); str("name", c.name) }
        is SetupChange.PluginInstall -> { str("kind", "plugin_install"); str("id", c.id); str("marketplace", c.marketplace); opt("scope", c.scope) }
        is SetupChange.PluginUpdate -> { str("kind", "plugin_update"); str("id", c.id) }
        is SetupChange.PluginSwitch -> { str("kind", "plugin_switch"); str("id", c.id); bool("on", c.on) }
        is SetupChange.PluginRemove -> { str("kind", "plugin_remove"); str("id", c.id) }
        is SetupChange.PluginOption -> { str("kind", "plugin_option"); str("id", c.id); str("key", c.key); rawJson("value", c.valueJson) }
        is SetupChange.MarketplaceAdd -> { str("kind", "marketplace_add"); str("source", c.source) }
        is SetupChange.MarketplaceRemove -> { str("kind", "marketplace_remove"); str("name", c.name) }
        is SetupChange.SkillSet -> { str("kind", "skill_set"); str("name", c.name); str("state", c.state) }
        is SetupChange.ReplaceText -> { str("kind", "replace_text"); str("text", c.text) }
        is SetupChange.MarketplaceUpdate -> { str("kind", "marketplace_update"); opt("name", c.name) }
        is SetupChange.ToolServerAdd -> { str("kind", "tool_server_add"); str("name", c.name); str("scope", c.scope); toolServerForm(c.form) }
        SetupChange.ApprovalsForget -> str("kind", "approvals_forget")
    }
}

private fun agentWord(a: nebrio.model.common.AgentKind): String {
    if (a == nebrio.model.common.AgentKind.Unknown) throw WireWriteException("a request can't name an agent only a newer server knows")
    return a.wire
}

internal fun keptWord(a: nebrio.model.accounts.KeptCurrent): String {
    if (a == nebrio.model.accounts.KeptCurrent.Unknown) throw WireWriteException("a request can't name a program only a newer server knows")
    return a.wire
}

private fun cautionWord(c: nebrio.model.accounts.Caution): String {
    if (c == nebrio.model.accounts.Caution.Unknown) throw WireWriteException("a request can't name a caution only a newer server knows")
    return c.wire
}

private fun providerKindWord(k: nebrio.model.accounts.ProviderKind): String {
    if (k == nebrio.model.accounts.ProviderKind.Unknown) throw WireWriteException("a request can't name a provider kind only a newer server knows")
    return k.wire
}

// ---------------------------------------------------------------------------------------------------------------------
// Requests

/** The yes to the agent's trust question, for what was shown. */
internal fun JsonOut.trustGiven(t: StartSession.Trust) { str("questionId", t.questionId); str("digest", t.digest) }

internal fun writeRequest(r: Request<*>): String = write {
    str("type", r.type)
    str("requestId", r.requestId.value)
    if (r.confirmed.isNotEmpty()) strings("confirmed", r.confirmed)
    when (r) {
        is ForgetMe -> Unit
        is ChangeSetting -> { str("setting", r.setting); bool("on", r.on) }
        is SwitchServerLog -> bool("on", r.on)

        is LookUpSession -> str("sessionId", r.sessionId.value)
        is HistoryPage -> { num("days", r.days); opt("beforeDay", r.beforeDay) }
        is SearchHistory -> str("query", r.query)

        is StartSession -> {
            str("folder", r.folder)
            str("agent", agentWord(r.agent))
            str("caution", cautionWord(r.caution))
            opt("providerId", r.providerId?.value)
            opt("runsOn", r.runsOn)
            opt("model", r.model)
            opt("effort", r.effort)
            r.firstMessage?.let { m ->
                objField("firstMessage") {
                    str("messageId", m.messageId.value); str("text", m.text); attachments("attachments", m.attachments); opt("dictated", m.dictated)
                }
            }
            r.trust?.let { t -> objField("trust") { trustGiven(t) } }
            r.sealed?.let { s -> objField("sealed") { str("network", s.network); strings("readFolders", s.readFolders); if (s.writeFolders.isNotEmpty()) strings("writeFolders", s.writeFolders); if (s.onCopy) bool("onCopy", true); sealedLess(s.network, s.less); sealedStartMore(s.more) } }
        }
        is SendMessage -> {
            str("sessionId", r.sessionId.value)
            str("messageId", r.messageId.value)
            str("text", r.text)
            attachments("attachments", r.attachments)
            opt("dictated", r.dictated)
            r.later?.let { l -> key0("later"); later(l) }
            r.replaceTerminalWordsDigest?.let { d -> objField("terminalWords") { str("kind", "replace"); str("digest", d) } }
            opt("allowCopy", r.allowCopy)
            opt("via", r.via)
            r.ifStillLastReadableAt?.let { t -> objField("ifStill") { num("lastReadableAt", t) } }
        }
        is HoldQueued -> { str("sessionId", r.sessionId.value); str("messageId", r.messageId.value); opt("takeOver", r.takeOver) }
        is ChangeQueued -> { str("sessionId", r.sessionId.value); str("messageId", r.messageId.value); str("text", r.text) }
        is RemoveQueued -> { str("sessionId", r.sessionId.value); str("messageId", r.messageId.value) }
        is ReleaseQueued -> { str("sessionId", r.sessionId.value); str("messageId", r.messageId.value) }

        is AnswerAsk -> {
            str("sessionId", r.sessionId.value); str("askId", r.askId.value); str("digest", r.digest); reply(r.reply); str("via", r.via.wire)
        }
        is AllowMany -> arrField("items") {
            for (i in r.items) { item(); obj { str("sessionId", i.sessionId.value); str("askId", i.askId.value); str("digest", i.digest) } }
        }
        is ChooseInMenu -> { str("sessionId", r.sessionId.value); str("showingId", r.showingId.value); press(r.press) }

        is StopTurn -> str("sessionId", r.sessionId.value)
        is EndJob -> str("sessionId", r.sessionId.value)
        is RestartInPlace -> { str("sessionId", r.sessionId.value); r.accountId?.let { str("accountId", it) }; opt("runsOn", r.runsOn); r.trust?.let { t -> objField("trust") { trustGiven(t) } } }
        is ClearSession -> str("sessionId", r.sessionId.value)
        is RenameSession -> { str("sessionId", r.sessionId.value); str("name", r.name) }
        is GoBackPreview -> { str("sessionId", r.sessionId.value); str("entryId", r.entryId.value) }
        is GoBack -> { str("sessionId", r.sessionId.value); str("entryId", r.entryId.value) }
        is TakeOff -> str("sessionId", r.sessionId.value)
        is PickUp -> { str("sessionId", r.sessionId.value); r.caution?.let { str("caution", cautionWord(it)) }; r.accountId?.let { str("accountId", it) }; opt("runsOn", r.runsOn); r.trust?.let { t -> objField("trust") { trustGiven(t) } }; if (r.noInternet) bool("noInternet", true) }
        is SetModel -> { str("sessionId", r.sessionId.value); choice("model", r.model); choice("effort", r.effort) }
        is SetCaution -> { str("sessionId", r.sessionId.value); str("caution", cautionWord(r.caution)) }
        is MoveAgent -> {
            str("sessionId", r.sessionId.value)
            objField("tell") {
                when (val t = r.tell) {
                    MoveAgent.Tell.All -> str("what", "all")
                    is MoveAgent.Tell.From -> { str("what", "from"); str("entryId", t.entryId.value) }
                    MoveAgent.Tell.Nothing -> str("what", "nothing")
                }
            }
            opt("model", r.model)
            r.caution?.let { str("caution", cautionWord(it)) }; opt("runsOn", r.runsOn)
        }
        is MoveProvider -> { str("sessionId", r.sessionId.value); str("providerId", r.providerId.value) }
        is GoOnChange -> { str("sessionId", r.sessionId.value); str("action", r.action) }
        is AskSideQuestion -> { str("sessionId", r.sessionId.value); str("questionId", r.questionId); str("text", r.text) }
        is ListRefused -> str("sessionId", r.sessionId.value)
        is DismissRefused -> { str("sessionId", r.sessionId.value); str("callId", r.callId) }
        is LetThrough -> { str("sessionId", r.sessionId.value); str("callId", r.callId) }
        is RulesInForce -> str("sessionId", r.sessionId.value)
        is SessionToolServers -> str("sessionId", r.sessionId.value)
        is ReconnectToolServer -> { str("sessionId", r.sessionId.value); str("name", r.name) }
        is SessionUseRequest -> str("sessionId", r.sessionId.value)
        is BackgroundCommands -> str("sessionId", r.sessionId.value)
        is RestartBehindJobs -> str("agent", agentWord(r.agent))
        is PutBack -> { str("sessionId", r.sessionId.value); str("fileId", r.fileId) }
        is ListCommands -> { str("agent", agentWord(r.agent)); opt("sessionId", r.sessionId?.value); opt("folder", r.folder) }

        is FollowChat -> { conversation("conversation", r.conversation); r.cursor?.let { cursor(it) } }
        is UnfollowChat -> conversation("conversation", r.conversation)
        is ChatPage -> { conversation("conversation", r.conversation); num("before", r.before); num("limit", r.limit) }

        is ListFolder -> {
            opt("path", r.path); opt("root", r.root); opt("sessionId", r.sessionId?.value); bool("hidden", r.hidden); bool("foldersOnly", r.foldersOnly)
        }
        is OpenFile -> { str("path", r.path); opt("sessionId", r.sessionId?.value) }
        is ViewPrivate -> { str("kind", r.kind); str("agent", agentWord(r.agent)); str("name", r.name); opt("sessionId", r.sessionId?.value) }
        is SuggestFolders -> { opt("query", r.query); opt("near", r.near); opt("hidden", r.hidden) }
        is AllowFolder -> { str("path", r.path); opt("sessionId", r.sessionId?.value) }
        is TakeBackFolder -> str("folder", r.folder)
        is CreateProject -> str("name", r.name)
        is OpenWeb -> objField("target") {
            when (val t = r.target) {
                is OpenWeb.Target.Folder -> { str("kind", "folder"); str("path", t.path) }
                is OpenWeb.Target.Site -> { str("kind", "site"); num("port", t.port) }
            }
        }

        is StartSignIn -> str("kind", r.kind.wire)
        is SendSignInCode -> { str("attemptId", r.attemptId.value); chars("code", r.code) }
        is CancelSignIn -> str("attemptId", r.attemptId.value)
        is SignInOnComputer -> str("attemptId", r.attemptId.value)
        is SignOut -> str("agent", agentWord(r.agent))
        is CheckAccount -> str("agent", agentWord(r.agent))
        is RefreshAllowance -> str("agent", agentWord(r.agent))
        is CheckProvider -> { str("kind", providerKindWord(r.kind)); key(r.key); opt("providerId", r.providerId?.value); opt("address", r.address) }
        is SaveProvider -> {
            opt("providerId", r.providerId?.value); opt("basedOn", r.basedOn); str("kind", providerKindWord(r.kind)); str("name", r.name)
            opt("address", r.address); key(r.key); models(r.models); opt("serviceId", r.serviceId)
        }
        is RemoveProvider -> str("providerId", r.providerId.value)
        is ReadCredit -> str("providerId", r.providerId.value)
        is ListModels -> { str("agent", agentWord(r.agent)); opt("providerId", r.providerId?.value); opt("query", r.query) }
        is Report -> str("period", r.period)

        is ReadSetup -> { str("agent", agentWord(r.agent)); opt("folder", r.folder) }
        is ReadSetupText -> { str("agent", agentWord(r.agent)); str("level", r.level); opt("folder", r.folder) }
        is ChangeSetup -> { str("agent", agentWord(r.agent)); str("level", r.level); opt("folder", r.folder); str("basedOn", r.basedOn); change(r.change) }
        is UndoSetup -> { str("agent", agentWord(r.agent)); opt("folder", r.folder); str("basedOn", r.basedOn) }
        is FindPlugins -> { str("agent", agentWord(r.agent)); str("query", r.query) }
        is CheckAgentUpdate -> str("agent", keptWord(r.agent))
        is StartAgentUpdate -> str("agent", keptWord(r.agent))
        is AgentUpdateOutput -> str("agent", keptWord(r.agent))
        is ReadHealth -> { str("agent", agentWord(r.agent)); bool("refresh", r.refresh) }

        // Further requests: Writing2.kt.
        is Request2<*> -> writeRequest2(r)
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Other frames and bodies an app sends

internal fun writeHello(h: HelloFrame): String = write {
    str("type", "hello")
    num("protocol", h.protocol)
    objField("app") { str("version", h.version); num("versionCode", h.versionCode); str("platform", h.platform) }
}

internal fun writeTick(t: TickFrame): String = write { str("type", "tick"); num("at", t.at) }

internal fun writeTerminal(f: TerminalFrame): String = write {
    when (f) {
        is TerminalFrame.Input -> { str("type", "terminal.input"); str("data", f.data) }
        is TerminalFrame.Resize -> { str("type", "terminal.resize"); num("cols", f.cols); num("rows", f.rows) }
        is TerminalFrame.Screen -> {
            str("type", "terminal.screen"); num("cols", f.cols); num("rows", f.rows); strings("lines", f.lines)
            objField("cursor") { num("row", f.cursorRow); num("col", f.cursorCol) }
            str("sizeFrom", f.sizeFrom)
            f.modes?.let { m ->
                objField("modes") {
                    bool("bracketedPaste", m.bracketedPaste); str("mouse", m.mouse); bool("mouseSgr", m.mouseSgr)
                    bool("cursorKeysApp", m.cursorKeysApp); bool("otherScreen", m.otherScreen); bool("cursorShown", m.cursorShown)
                }
            }
            if (f.before.isNotEmpty()) strings("before", f.before)
        }
        is TerminalFrame.Output -> { str("type", "terminal.output"); str("data", f.data) }
        is TerminalFrame.Session -> { str("type", "terminal.session"); str("sessionId", f.sessionId.value) }
        is TerminalFrame.Ended -> { str("type", "terminal.ended"); str("why", f.why) }
        is TerminalFrame.Unrecognised -> throw WireWriteException("a terminal frame of a type only a newer server knows can't be sent")
    }
}

internal fun writePairRequest(p: PairRequest): String = write {
    num("protocol", p.protocol)
    chars("code", p.code)
    if (p.device.platform == nebrio.model.connection.Platform.Unknown) throw WireWriteException("a device says what it is")
    objField("device") {
        str("appMark", p.device.appMark.value); str("name", p.device.name); str("model", p.device.model); str("platform", p.device.platform.wire)
    }
}
