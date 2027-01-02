/**
 * Requests read back from JSON. The app never receives requests; these exist so tests and fake servers can check what
 * the writer produced against the samples (written → read → the same value).
 */
package nebrio.model.wire

import nebrio.model.common.Limits
import nebrio.model.accounts.KeyInput
import nebrio.model.accounts.ProviderKind
import nebrio.model.asks.AnsweredVia
import nebrio.model.common.AgentKind
import nebrio.model.common.AskId
import nebrio.model.common.AttemptId
import nebrio.model.common.EntryId
import nebrio.model.common.MessageId
import nebrio.model.common.ProviderId
import nebrio.model.common.RequestId
import nebrio.model.common.SessionId
import nebrio.model.common.ShowingId

private val viaWords = Words(AnsweredVia.entries.toTypedArray(), { it.wire }, AnsweredVia.App)
private val signInKinds = Words(StartSignIn.Kind.entries.toTypedArray(), { it.wire }, StartSignIn.Kind.Plan)

private fun Obj.sid() = SessionId(str("sessionId", max = 128))
private fun Obj.agent(): AgentKind = enumWord("agent", V.agent)

private fun Val.readKeyInput(): KeyInput = obj {
    when (tag()) {
        "set" -> KeyInput.Typed(str("key", max = Limits.PROVIDER_KEY).toCharArray())
        "keep" -> KeyInput.Keep
        "none" -> KeyInput.None
        else -> fail(DecodeFailure.Kind.BadValue, loc, "a key of a kind this app never sends")
    }
}

private fun Val.readTell(): MoveAgent.Tell = obj {
    when (tag("what")) {
        "all" -> MoveAgent.Tell.All
        "from" -> MoveAgent.Tell.From(EntryId(str("entryId", min = 1)))
        "nothing" -> MoveAgent.Tell.Nothing
        else -> fail(DecodeFailure.Kind.BadValue, loc, "an amount this app never sends")
    }
}
private fun Obj.optChoice(name: String, max: Int): SetModel.Choice? = when (val v = optNullable(name)) {
    Absent -> null
    null -> SetModel.ResetToDefault
    else -> SetModel.To((v as Val).str(max))
}

internal fun Val.readRequest(): Request<*> = obj {
    val type = tag("type")
    val rid = RequestId(str("requestId", max = 64))
    val confirmed = opt("confirmed")?.list(8) { str(max = 128) } ?: emptyList()
    when (type) {
        "server.forget_me" -> ForgetMe(rid, confirmed)
        "settings.change" -> ChangeSetting(rid, word("setting", V.setting), bool("on"), confirmed)
        "server_log.switch" -> SwitchServerLog(rid, bool("on"), confirmed)
        "session.lookup" -> LookUpSession(rid, sid(), confirmed)
        "history.page" -> HistoryPage(rid, int("days", 1, 31), optStr("beforeDay", min = 10, max = 10), confirmed)
        "search.history" -> SearchHistory(rid, str("query", min = Limits.SEARCH_FROM, max = 200), confirmed)
        "session.start" -> StartSession(
            rid,
            folder = str("folder"),
            agent = agent(),
            caution = enumWord("caution", V.caution),
            providerId = optStr("providerId")?.let(::ProviderId),
            model = optStr("model", max = 200),
            effort = optStr("effort", max = 20),
            firstMessage = optObj("firstMessage") {
                StartSession.FirstMessage(MessageId(str("messageId", max = 64)), str("text", max = 100_000), list("attachments", Limits.ATTACHMENTS) { readAttachmentRef() }, optBool("dictated"))
            },
            trust = optObj("trust") { StartSession.Trust(str("questionId"), str("digest", min = 64, max = 64)) },
            sealed = optObj("sealed") { StartSession.Sealed(word("network", V.sealedNet), list("readFolders", 8) { str() }, opt("writeFolders")?.list(4) { str() } ?: emptyList(), optBool("onCopy") ?: false, opt("less")?.readSealedLess(), readSealedStartMore()) },
            confirmed = confirmed,
            runsOn = optStr("runsOn", min = 1, max = 64),
        )
        "message.send" -> SendMessage(
            rid,
            sessionId = sid(),
            messageId = MessageId(str("messageId", max = 64)),
            text = str("text", max = 100_000),
            attachments = list("attachments", Limits.ATTACHMENTS) { readAttachmentRef() },
            dictated = optBool("dictated"),
            later = opt("later")?.readLater(),
            replaceTerminalWordsDigest = optObj("terminalWords") {
                if (tag() != "replace") fail(DecodeFailure.Kind.BadValue, loc, "expected replace")
                str("digest", min = 64, max = 64)
            },
            allowCopy = optBool("allowCopy"),
            confirmed = confirmed,
            via = optWord("via", V.via),
            ifStillLastReadableAt = optObj("ifStill") { at("lastReadableAt") },
        )
        "queue.hold" -> HoldQueued(rid, sid(), MessageId(str("messageId")), optBool("takeOver"), confirmed)
        "queue.change" -> ChangeQueued(rid, sid(), MessageId(str("messageId")), str("text", max = 100_000), confirmed)
        "queue.remove" -> RemoveQueued(rid, sid(), MessageId(str("messageId")), confirmed)
        "queue.release" -> ReleaseQueued(rid, sid(), MessageId(str("messageId")), confirmed)
        "ask.answer" -> AnswerAsk(rid, sid(), AskId(str("askId")), str("digest", min = 64, max = 64), req("reply").readAskReply(), enumWord("via", viaWords), confirmed)
        "ask.allow_many" -> AllowMany(rid, list("items", 50) { obj { AllowMany.Item(sid(), AskId(str("askId")), str("digest", min = 64, max = 64)) } }, confirmed)
        "menu.choose" -> ChooseInMenu(rid, sid(), ShowingId(str("showingId")), req("press").readMenuPress(), confirmed)
        "session.stop" -> StopTurn(rid, sid(), confirmed)
        "session.end" -> EndJob(rid, sid(), confirmed)
        "session.restart" -> RestartInPlace(rid, sid(), confirmed, optStr("accountId", min = 1, max = 64), optObj("trust") { StartSession.Trust(str("questionId"), str("digest", min = 64, max = 64)) }, optStr("runsOn", min = 1, max = 64))
        "session.clear" -> ClearSession(rid, sid(), confirmed)
        "session.rename" -> RenameSession(rid, sid(), str("name", min = 1, max = Limits.SESSION_NAME), confirmed)
        "session.go_back.preview" -> GoBackPreview(rid, sid(), EntryId(str("entryId")), confirmed)
        "session.go_back" -> GoBack(rid, sid(), EntryId(str("entryId")), confirmed)
        "session.take_off" -> TakeOff(rid, sid(), confirmed)
        "session.pick_up" -> PickUp(rid, sid(), optEnumWord("caution", V.caution), confirmed, optStr("accountId", min = 1, max = 64), optObj("trust") { StartSession.Trust(str("questionId"), str("digest", min = 64, max = 64)) }, optBool("noInternet") == true, optStr("runsOn", min = 1, max = 64))
        "session.set_model" -> SetModel(rid, sid(), optChoice("model", 200), optChoice("effort", 20), confirmed)
        "session.set_caution" -> SetCaution(rid, sid(), enumWord("caution", V.caution), confirmed)
        "session.move_agent" -> MoveAgent(rid, sid(), req("tell").readTell(), optStr("model"), optEnumWord("caution", V.caution), confirmed, optStr("runsOn", min = 1, max = 64))
        "session.move_provider" -> MoveProvider(rid, sid(), ProviderId(str("providerId")), confirmed)
        "session.go_on" -> GoOnChange(rid, sid(), word("action", V.goOnAction), confirmed)
        "session.side_question" -> AskSideQuestion(rid, sid(), str("questionId", max = 64), str("text", min = 1, max = Limits.SIDE_QUESTION), confirmed)
        "refused.list" -> ListRefused(rid, sid(), confirmed)
        "refused.dismiss" -> DismissRefused(rid, sid(), str("callId"), confirmed)
        "refused.let_through" -> LetThrough(rid, sid(), str("callId"), confirmed)
        "session.rules" -> RulesInForce(rid, sid(), confirmed)
        "session.tool_servers" -> SessionToolServers(rid, sid(), confirmed)
        "session.tool_server.reconnect" -> ReconnectToolServer(rid, sid(), str("name"), confirmed)
        "session.use" -> SessionUseRequest(rid, sid(), confirmed)
        "session.background_commands" -> BackgroundCommands(rid, sid(), confirmed)
        "jobs.restart_behind" -> RestartBehindJobs(rid, agent(), confirmed)
        "sealed.put_back" -> PutBack(rid, sid(), str("fileId"), confirmed)
        "commands.list" -> ListCommands(rid, agent(), optStr("sessionId", max = 128)?.let(::SessionId), optStr("folder"), confirmed)
        "chat.follow" -> FollowChat(rid, req("conversation").readConversationRef(), opt("cursor")?.readChatCursor(), confirmed)
        "chat.unfollow" -> UnfollowChat(rid, req("conversation").readConversationRef(), confirmed)
        "chat.page" -> ChatPage(rid, req("conversation").readConversationRef(), long("before", 0), int("limit", 1, Limits.CHAT_PAGE), confirmed)
        "files.list" -> ListFolder(rid, optStr("path"), optWord("root", V.root), optStr("sessionId", max = 128)?.let(::SessionId), bool("hidden"), bool("foldersOnly"), confirmed)
        "files.open" -> OpenFile(rid, str("path"), optStr("sessionId", max = 128)?.let(::SessionId), confirmed)
        "files.view_private" -> ViewPrivate(rid, word("kind", V.privateKind), agent(), str("name", max = 255), optStr("sessionId", max = 128)?.let(::SessionId), confirmed)
        "folders.suggest" -> SuggestFolders(rid, optStr("query", max = 200), optStr("near"), optBool("hidden"), confirmed)
        "folders.allow" -> AllowFolder(rid, str("path"), optStr("sessionId", max = 128)?.let(::SessionId), confirmed)
        "folders.take_back" -> TakeBackFolder(rid, str("folder"), confirmed)
        "folders.create_project" -> CreateProject(rid, str("name", min = 1, max = 72), confirmed)
        "web.open" -> OpenWeb(rid, obj("target") {
            when (tag()) {
                "folder" -> OpenWeb.Target.Folder(str("path"))
                "site" -> OpenWeb.Target.Site(int("port", 1, 65535))
                else -> fail(DecodeFailure.Kind.BadValue, loc, "a target of a kind this app never sends")
            }
        }, confirmed)
        "signin.start" -> StartSignIn(rid, enumWord("kind", signInKinds), confirmed)
        "signin.code" -> SendSignInCode(rid, AttemptId(str("attemptId")), str("code", max = 2000).toCharArray(), confirmed)
        "signin.cancel" -> CancelSignIn(rid, AttemptId(str("attemptId")), confirmed)
        "signin.on_computer" -> SignInOnComputer(rid, AttemptId(str("attemptId")), confirmed)
        "agent.sign_out" -> SignOut(rid, agent(), confirmed)
        "account.check" -> CheckAccount(rid, agent(), confirmed)
        "allowance.refresh" -> RefreshAllowance(rid, agent(), confirmed)
        "provider.check" -> CheckProvider(rid, providerKind(), req("key").readKeyInput(), optStr("providerId")?.let(::ProviderId), optStr("address", max = 2000), confirmed)
        "provider.save" -> SaveProvider(
            rid,
            providerId = optStr("providerId")?.let(::ProviderId),
            basedOn = optStr("basedOn"),
            kind = providerKind(),
            name = str("name", min = 1, max = Limits.PROVIDER_NAME),
            address = optStr("address", max = 2000),
            key = req("key").readKeyInput(),
            models = req("models").readProviderPicks(),
            confirmed = confirmed,
            serviceId = optStr("serviceId", min = 1, max = 40),
        )
        "provider.remove" -> RemoveProvider(rid, ProviderId(str("providerId")), confirmed)
        "provider.credit" -> ReadCredit(rid, ProviderId(str("providerId")), confirmed)
        "models.list" -> ListModels(rid, agent(), optStr("providerId")?.let(::ProviderId), optStr("query", max = 100), confirmed)
        "activity.report" -> Report(rid, word("period", V.reportPeriod), confirmed)
        "setup.read" -> ReadSetup(rid, agent(), optStr("folder"), confirmed)
        "setup.text" -> ReadSetupText(rid, agent(), word("level", V.textLevel), optStr("folder"), confirmed)
        "setup.change" -> ChangeSetup(rid, agent(), str("level"), optStr("folder"), str("basedOn"), req("change").readSetupChange(), confirmed)
        "setup.undo" -> UndoSetup(rid, agent(), optStr("folder"), str("basedOn"), confirmed)
        "setup.find_plugins" -> FindPlugins(rid, agent(), str("query", max = 100), confirmed)
        "agent.update.check" -> CheckAgentUpdate(rid, enumWord("agent", V.keptCurrent), confirmed)
        "agent.update.start" -> StartAgentUpdate(rid, enumWord("agent", V.keptCurrent), confirmed)
        "agent.update.output" -> AgentUpdateOutput(rid, enumWord("agent", V.keptCurrent), confirmed)
        "health.read" -> ReadHealth(rid, agent(), bool("refresh"), confirmed)
        // Read2.kt.
        else -> readRequest2(type, rid, confirmed) ?: fail(DecodeFailure.Kind.BadValue, loc.field("type"), "a request this app never sends")
    }
}

private fun Obj.providerKind(): ProviderKind = enumWord("kind", V.checkKind)
