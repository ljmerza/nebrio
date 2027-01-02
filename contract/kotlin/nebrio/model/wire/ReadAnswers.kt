/**
 * Answers (`{type:"answer", requestId, to, seq, repeat, ok | refused}`), each read as the result its own request expects
 * (`ts/frames.ts`, the `rq(...)` list). The `when` over [Request] is exhaustive: a request added to the model without a
 * reader here doesn't compile.
 */
package nebrio.model.wire

import nebrio.model.common.Limits
import nebrio.model.common.AskId
import nebrio.model.common.EntryId
import nebrio.model.common.SessionId
import nebrio.model.common.Outcome

internal fun <T> Val.readAnswerFor(request: Request<T>): AnswerFrame<T> = obj {
    lit("type", "answer")
    val requestId = str("requestId", max = 64)
    if (requestId != request.requestId.value) fail(DecodeFailure.Kind.NotThisRequest, loc.field("requestId"), "an answer to another request")
    val to = str("to")
    if (to != request.type) fail(DecodeFailure.Kind.NotThisRequest, loc.field("to"), "an answer to another kind of request")
    val seq = long("seq", 0)
    val repeat = bool("repeat")
    val ok = opt("ok")
    val refused = opt("refused")
    if ((ok == null) == (refused == null)) fail(DecodeFailure.Kind.BadValue, loc, "exactly one of ok and refused")
    @Suppress("UNCHECKED_CAST")
    val value = ok?.let { resultOf(request, it) as T }
    AnswerFrame(request.requestId, to, seq, repeat, value, refused?.readRefusal())
}

/** What an answer means to the person: done (with the value), refused, or not known. */
internal fun <T> outcomeOf(decoded: Decoded<AnswerFrame<T>>): Outcome<T> = when (decoded) {
    is Decoded.Failed -> Outcome.NotKnown(Outcome.NotKnown.Why.AnswerUnreadable)
    is Decoded.Ok -> {
        val a = decoded.value
        @Suppress("UNCHECKED_CAST")
        if (a.refused != null) Outcome.Refused(a.refused) else Outcome.Succeeded(a.ok as T, a.repeat)
    }
}

private val takenWords = Words(RenameSession.Taken.entries.toTypedArray(), { it.wire }, RenameSession.Taken.Unknown)
private val runningTurnWords = Words(ChangeTaken.TurnUnderway.entries.toTypedArray(), { it.wire }, ChangeTaken.TurnUnderway.Unknown)

private fun Val.sessionIdResult() = obj { SessionIdResult(SessionId(str("sessionId", max = 128)), opt("waits")?.readStartWaits()) }
private fun Val.changeTaken() = obj { ChangeTaken(enumWord("turnUnderway", runningTurnWords)) }
private fun Val.setupChanged() = obj { SetupChanged(str("revision"), word("counts", V.countsRaw), bool("undoPossible")) }

private fun resultOf(request: Request<*>, v: Val): Any? = when (request) {
    is ForgetMe, is ChangeSetting -> v.readDone()
    is SwitchServerLog -> v.readServerLogState()

    is LookUpSession -> v.readLookup()
    is HistoryPage -> v.obj {
        HistoryPage.Result(
            list("days", 31) { obj { HistoryPage.Day(str("day", min = 10, max = 10), req("items").units(500) { readHistoryItem() }, optInt("more", 1)) } },
            bool("reachedStart"),
        )
    }
    is SearchHistory -> v.obj { SearchHistory.Result(req("hits").units(Limits.SEARCH_HITS) { readSearchHit() }, bool("incomplete")) }

    is StartSession -> v.sessionIdResult()
    is SendMessage -> v.obj {
        SendMessage.Result(
            delivered = word("delivered", V.delivered),
            sessionId = SessionId(str("sessionId", max = 128)),
            copy = optStr("copy", max = 128)?.let(::SessionId),
            missing = list("missing", Limits.ATTACHMENTS) { str() },
        )
    }
    is HoldQueued, is ChangeQueued, is ReleaseQueued -> v.readDone()
    is RemoveQueued -> v.obj { RemoveQueued.Result(str("text"), list("attachments", Limits.ATTACHMENTS) { readAttachmentRef() }) }

    is AnswerAsk -> v.obj { AnswerAsk.Result(req("settled").readAskSettlement()) }
    is AllowMany -> v.obj {
        AllowMany.Result(list("results", 50) {
            obj { AllowMany.Each(AskId(str("askId")), word("result", V.allowManyResult), opt("settled")?.readAskSettlement()) }
        })
    }
    is ChooseInMenu -> v.readDone()

    is StopTurn, is EndJob -> v.readDone()
    is RestartInPlace -> v.readRestarted()
    is ClearSession -> v.obj { SessionIdResult(SessionId(str("sessionId", max = 128))) }
    is RenameSession -> v.obj { RenameSession.Result(enumWord("taken", takenWords)) }
    is GoBackPreview -> v.obj {
        litTrue("filesKeepChanges")
        GoBackPreview.Result(list("willStop", 50) { str() }, filesKeepChanges = true)
    }
    is GoBack -> v.obj {
        GoBack.Result(SessionId(str("sessionId", max = 128)), str("text"), list("attachments", Limits.ATTACHMENTS) { readAttachmentRef() }, bool("bothRemain"))
    }
    is TakeOff -> v.obj { TakeOff.Result(bool("stillRunsInTerminal")) }
    is PickUp -> v.sessionIdResult()
    is SetModel, is SetCaution -> v.changeTaken()
    is MoveAgent -> v.obj { SessionIdResult(SessionId(str("sessionId", max = 128))) }
    is MoveProvider -> v.obj { MoveProvider.Result(SessionId(str("sessionId", max = 128)), bool("copied")) }
    is GoOnChange -> v.obj { req("whatNext").readWhatNext() }
    is AskSideQuestion -> v.readDone()
    is ListRefused -> v.obj { ListRefused.Result(list("calls", Limits.REFUSED_CALLS) { readRefusedCall() }) }
    is DismissRefused, is LetThrough -> v.readDone()
    is RulesInForce -> v.obj { RulesInForce.Result(list("rules", 2000) { readRuleInForce() }, bool("managedOnly"), list("looksAllowedIn", 50) { str(max = 4096) }, opt("notRead")?.list(20) { readRulesNotRead() }.orEmpty()) }
    is SessionToolServers -> v.obj { SessionToolServers.Result(list("servers", 200) { readSessionToolServer() }) }
    is ReconnectToolServer -> v.readDone()
    is SessionUseRequest -> v.readSessionUse()
    is BackgroundCommands -> v.obj { BackgroundCommands.Result(list("commands", 100) { readBackgroundCommand() }) }
    is RestartBehindJobs -> v.obj { RestartBehindJobs.Result(int("restarted", 0)) }
    is PutBack -> v.readDone()
    is ListCommands -> v.obj { ListCommands.Result(bool("supported"), list("commands", 1000) { readCommandOffer() }) }

    is FollowChat -> v.obj {
        FollowChat.Result(
            epoch = str("epoch"),
            revision = long("revision", 0),
            reset = bool("reset"),
            entries = req("entries").readChatEntries(1000),
            removed = list("removed", 1000) { EntryId(str()) },
            reachedStart = bool("reachedStart"),
        )
    }
    is UnfollowChat -> v.readDone()
    is ChatPage -> v.obj { ChatPage.Result(req("entries").readChatEntries(Limits.CHAT_PAGE), bool("reachedStart")) }

    is ListFolder -> v.readFolderListing()
    is OpenFile -> v.readFileView()
    is ViewPrivate -> v.obj { ViewPrivate.Result(req("view").readFileView(), optStr("ticket", min = 32, max = 128)) }
    is SuggestFolders -> v.obj {
        SuggestFolders.Result(
            recent = list("recent", 10) { readFolderToStartIn() },
            projects = list("projects", 500) { readFolderToStartIn() },
            elsewhere = list("elsewhere", 200) { readFolderToStartIn() },
            computerAsking = optStr("computerAsking"),
        )
    }
    is AllowFolder -> v.obj { AllowFolder.Result(str("folder"), bool("already")) }
    is CreateProject -> v.obj { CreateProject.Result(str("path")) }
    is OpenWeb -> v.obj { OpenWeb.Result(str("url"), at("expiresAt")) }

    is StartSignIn -> v.readSignIn()
    is SendSignInCode -> v.readCodeOutcome()
    is CancelSignIn, is SignInOnComputer, is SignOut -> v.readDone()
    is CheckAccount -> v.readAgentOnServer()
    is RefreshAllowance -> v.readAllowance()
    is CheckProvider -> v.readKeyCheck()
    is SaveProvider -> v.obj { SaveProvider.Result(req("provider").readProvider(), req("check").readKeyCheck()) }
    is RemoveProvider -> v.readDone()
    is TakeBackFolder -> v.readDone()
    is ReadCredit -> v.readCredit()
    is ListModels -> v.readModelsToPick()
    is Report -> v.readActivityReport()

    is ReadSetup -> v.readSetupView()
    is ReadSetupText -> v.obj { ReadSetupText.Result(word("level", V.levelRaw), str("path"), str("revision"), str("text")) }
    is ChangeSetup, is UndoSetup -> v.setupChanged()
    is FindPlugins -> v.obj {
        FindPlugins.Result(list("plugins", 100) { obj { FindPlugins.Found(str("id"), str("name"), str("marketplace"), optStr("description")) } })
    }
    is CheckAgentUpdate -> v.readAgentUpdateState()
    is StartAgentUpdate -> v.readDone()
    is AgentUpdateOutput -> v.obj { AgentUpdateOutput.Result(list("lines", 2000) { str() }, bool("ended")) }
    is ReadHealth -> v.readHealthReport()

    // Read2.kt.
    is Request2<*> -> resultOf2(request, v)
}
