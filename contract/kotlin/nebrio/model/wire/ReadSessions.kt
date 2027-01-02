/** Readers for sessions, asks, menus, queues, walls and what is fetched about a session (`ts/sessions.ts`). */
package nebrio.model.wire

import nebrio.model.common.Limits
import nebrio.model.accounts.AccountOfSession
import nebrio.model.asks.Ask
import nebrio.model.asks.AskReply
import nebrio.model.asks.MenuPress
import nebrio.model.asks.Question
import nebrio.model.asks.RuleOffer
import nebrio.model.asks.Silence
import nebrio.model.asks.TerminalMenu
import nebrio.model.asks.ToolAction
import nebrio.model.common.AskId
import nebrio.model.common.DeviceId
import nebrio.model.common.HelperId
import nebrio.model.common.MessageId
import nebrio.model.common.ProviderId
import nebrio.model.common.SessionId
import nebrio.model.common.ShowingId
import nebrio.model.common.UploadId
import nebrio.model.sessions.AttachmentRef
import nebrio.model.sessions.BackgroundCommand
import nebrio.model.sessions.WhatNext
import nebrio.model.sessions.CommandOffer
import nebrio.model.sessions.HelperActivity
import nebrio.model.sessions.HistoryItem
import nebrio.model.sessions.Later
import nebrio.model.sessions.Lookup
import nebrio.model.sessions.QueuedMessage
import nebrio.model.sessions.RefusedCall
import nebrio.model.sessions.RuleInForce
import nebrio.model.sessions.RulesNotRead
import nebrio.model.sessions.SearchHit
import nebrio.model.sessions.SessionActivity
import nebrio.model.sessions.SessionState
import nebrio.model.sessions.SessionStop
import nebrio.model.sessions.SessionSummary
import nebrio.model.sessions.SessionToolServer
import nebrio.model.sessions.SetAsideFile
import nebrio.model.sessions.AwaitedNow
import nebrio.model.sessions.ToolCallsNow
import nebrio.model.sessions.Wall
import nebrio.model.sessions.WorkflowNow

internal fun Val.readSessionState(): SessionState = obj {
    when (val k = tag()) {
        "asks_you" -> SessionState.Waiting(enumWord("by", V.needsBy), opt("question")?.readShortText())
        "under_way" -> SessionState.Working(enumWord("because", V.workingBecause))
        "at_rest" -> SessionState.Resting(enumWord("outcome", V.restingOutcome), opt("failure")?.readShortText())
        else -> { unknownKind("kind", k); SessionState.Unrecognised(k) }
    }
}

internal fun Val.readToolAction(): ToolAction = obj {
    when (val k = tag()) {
        "run" -> ToolAction.Run(command = str("command"), folder = optStr("folder"))
        "edit" -> ToolAction.Edit(path = str("path"), diff = str("diff"))
        "write" -> ToolAction.Write(path = str("path"), content = str("content"), size = long("size", 0))
        "fetch" -> ToolAction.Fetch(str("url"))
        "read" -> ToolAction.Read(str("path"))
        "other" -> ToolAction.Other(summary = str("summary"), input = req("input").jsonText())
        else -> { unknownKind("kind", k); ToolAction.Unrecognised(k) }
    }
}

internal fun Val.readRuleOffer(): RuleOffer = obj {
    RuleOffer(
        rule = str("rule", max = 2000),
        wider = list("wider", 5) { str(max = 2000) },
        narrower = list("narrower", 5) { str(max = 2000) },
        scopes = list("scopes", 3) { enumWord(V.ruleScope) },
    )
}

internal fun Val.readQuestion(): Question = obj {
    Question(
        id = str("id", max = 64),
        header = optStr("header", max = 120),
        text = str("text"),
        multiple = bool("multiple"),
        options = list("options", 20) { obj { Question.Option(label = str("label"), description = optStr("description")) } },
        freeWords = bool("freeWords"),
        secret = optBool("secret") ?: false,
    )
}

internal fun Val.readSilence(): Silence = obj {
    when (val t = tag("then")) {
        "refused" -> Silence.Refused(at("at"))
        "terminal_keeps" -> Silence.TerminalKeeps(at("at"))
        "waits" -> Silence.Waits
        else -> { unknownKind("then", t); Silence.Unrecognised(t) }
    }
}

/** The fields every ask has. */
private class AskBase(
    val id: AskId, val sessionId: SessionId, val helper: Ask.Helper?, val openedAt: Long, val announceAt: Long,
    val silence: Silence, val leftStack: Boolean, val short: nebrio.model.common.ShortText, val digest: String,
)

private fun Obj.askBase(): AskBase = AskBase(
    id = AskId(str("id", max = 64)),
    sessionId = SessionId(str("sessionId", max = 128)),
    helper = optObj("helper") { Ask.Helper(HelperId(str("id")), req("purpose").readShortText()) },
    openedAt = at("openedAt"),
    announceAt = at("announceAt"),
    silence = req("silence").readSilence(),
    leftStack = bool("leftStack"),
    short = req("short").readShortText(),
    digest = str("digest", min = 64, max = 64),
)

private fun Obj.answers() = list("answers", 8) { enumWord(V.answerKind) }

private fun AskBase.unrecognised(kind: String) =
    Ask.Unrecognised(id, sessionId, helper, openedAt, announceAt, silence, leftStack, short, digest, kind)

/**
 * Reads one ask. If its kind is a newer server's and the common parts are there, it is an [Ask.Unrecognised], for
 * looking at and not for allowing. If they aren't, this fails, and the list of the session's asks does without it.
 */
internal fun Val.readAsk(): Ask = obj {
    when (val k = tag()) {
        "outside" -> {
            val b = askBase()
            Ask.Outside(
                b.id, b.sessionId, b.helper, b.openedAt, b.announceAt, b.silence, b.leftStack, b.short, answers(), b.digest,
                what = enumWord("what", V3.outsideWhat),
                need = optEnumWord("need", V3.outsideNeed),
                reason = optStr("reason", max = 200),
                helperType = optStr("helperType", max = 120),
                task = str("task", max = 20_000),
                whole = bool("whole"),
                cleaned = bool("cleaned"),
            )
        }
        "plan" -> {
            val b = askBase()
            Ask.Plan(b.id, b.sessionId, b.helper, b.openedAt, b.announceAt, b.silence, b.leftStack, b.short, answers(), b.digest, str("markdown"))
        }
        "question" -> {
            val b = askBase()
            Ask.Questions(b.id, b.sessionId, b.helper, b.openedAt, b.announceAt, b.silence, b.leftStack, b.short, answers(), b.digest, list("questions", 10) { readQuestion() })
        }
        "tool" -> {
            val b = askBase()
            Ask.Tool(
                b.id, b.sessionId, b.helper, b.openedAt, b.announceAt, b.silence, b.leftStack, b.short, answers(), b.digest,
                tool = str("tool", max = 200),
                action = req("action").readToolAction(),
                whole = bool("whole"),
                cleaned = bool("cleaned"),
                why = optObj("why") { Ask.Tool.Why(str("text"), word("source", V.whySource) == "agent") },
                looksIn = optStr("looksIn", max = 4096),
                ruleOffers = list("ruleOffers", 5) { readRuleOffer() },
            )
        }
        else -> {
            val b = askBase()
            unknownKind("kind", k)
            b.unrecognised(k)
        }
    }
}

/** For an ask of a known kind that can't be read whole: kept as one that can be opened but never allowed. */
internal fun Val.readAskFallback(): Ask = obj {
    val k = tag()
    val b = askBase()
    ignoreRest()
    b.unrecognised(k)
}

internal fun Val.readTerminalMenu(): TerminalMenu = obj {
    when (val k = tag()) {
        "choices" -> TerminalMenu.Choices(
            showingId = ShowingId(str("showingId", max = 64)),
            question = req("question").readShortText(),
            options = list("options", 30) {
                obj {
                    TerminalMenu.Choices.Option(
                        label = req("label").readShortText(),
                        description = opt("description")?.readShortText(),
                        current = bool("current"),
                        checked = optBool("checked"),
                    )
                }
            },
            multiple = bool("multiple"),
            steps = optObj("steps") { TerminalMenu.Choices.Steps(int("index", 0), list("titles", 10) { str(max = 80) }) },
            more = bool("more"),
            answersItself = optObj("answersItself") { TerminalMenu.Choices.AnswersItself(at("at"), int("index", 0)) },
        )
        "unreadable" -> TerminalMenu.Unreadable(ShowingId(str("showingId", max = 64)))
        "allow_blocked" -> TerminalMenu.AllowBlocked(
            ShowingId(str("showingId", max = 64)), str("what", max = 20_000), bool("cleaned"), enumWord("blockedBy", V3.blockedBy),
            list("choices", 4) { enumWord(V3.blockedChoice) }, str("digest", min = 64, max = 64),
        )
        else -> {
            // Nothing can be pressed on it, so a missing showing id costs nothing.
            val showing = (json["showingId"] as? JsonString)?.value ?: ""
            unknownKind("kind", k)
            TerminalMenu.Unrecognised(ShowingId(showing), k)
        }
    }
}

internal fun Val.readAttachmentRef(): AttachmentRef = obj {
    when (val k = tag()) {
        "upload" -> AttachmentRef.Upload(
            uploadId = UploadId(str("uploadId", max = 64)),
            name = str("name", max = Limits.UPLOAD_NAME),
            size = long("size", 1),
            picture = bool("picture"),
        )
        "server_file" -> AttachmentRef.ServerFile(path = str("path"), name = str("name", max = 255))
        else -> { unknownKind("kind", k); AttachmentRef.Unrecognised(k) }
    }
}

internal fun Val.readLater(): Later = obj {
    when (val k = tag()) {
        "next_rest" -> Later.NextRest
        "limit_lifts" -> Later.LimitLifts
        "at" -> Later.AtTime(at("at"))
        else -> { unknownKind("kind", k); Later.Unrecognised(k) }
    }
}

internal fun Val.readQueuedMessage(): QueuedMessage = obj {
    QueuedMessage(
        messageId = MessageId(str("messageId", max = 64)),
        text = str("text"),
        attachments = list("attachments", Limits.ATTACHMENTS) { readAttachmentRef() },
        writtenAt = at("writtenAt"),
        where = enumWord("where", V.queueWhere),
        heldBecause = optEnumWord("heldBecause", V.heldBecause),
        later = opt("later")?.readLater(),
        changeable = bool("changeable"),
        heldBy = optObj("heldBy") { QueuedMessage.HeldBy(DeviceId(str("deviceId")), str("deviceName", max = 72), at("since")) },
        scheduleId = optStr("scheduleId", max = 64),
    )
}

internal fun Val.readWall(): Wall = obj {
    when (val k = tag()) {
        "account" -> Wall.Account(enumWord("agent", V.agent), req("trouble").readAccountHindrance(), optStr("says", max = 500))
        "model" -> Wall.Model(req("model").readModelRef(), enumWord("why", V.modelWallWhy), optAt("endsAt"))
        "provider" -> Wall.Provider(ProviderId(str("providerId")), str("name", max = Limits.PROVIDER_NAME), req("trouble").readProviderHindrance())
        "provider_gone" -> Wall.ProviderGone(ProviderId(str("providerId")), str("name", max = Limits.PROVIDER_NAME))
        "other" -> Wall.Other(str("says", max = 500))
        else -> { unknownKind("kind", k); Wall.Unrecognised(k) }
    }
}

internal fun Val.readWhatNext(): WhatNext = obj {
    when (val k = tag()) {
        "by_itself" -> WhatNext.ByItself(enumWord("after", V.carryAfter), optAt("at"))
        "ready" -> WhatNext.Ready(str("says", max = 500), at("lapsesAt"))
        "if_arranged" -> WhatNext.IfArranged(str("says", max = 500))
        "something_first" -> WhatNext.SomethingFirst(enumWord("first", V.putRightFirst))
        "not_from_here" -> WhatNext.NotFromHere(optStr("agentSays", max = 500))
        else -> { unknownKind("kind", k); WhatNext.Unrecognised(k) }
    }
}

internal fun Val.readSessionStop(): SessionStop = obj {
    SessionStop(wall = req("wall").readWall(), since = at("since"), whatNext = req("whatNext").readWhatNext())
}

internal fun Val.readSetAsideFile(): SetAsideFile = obj {
    SetAsideFile(id = str("id"), path = str("path"), why = str("why", max = 300), at = at("at"))
}

internal fun Val.readSessionSummary(): SessionSummary = obj {
    val name = obj("name") { req("text").readShortText() to enumWord("source", V.nameSource) }
    val project = obj("project") { Triple(str("folder"), str("name", max = 200), enumWord("folderAccess", V.folderAccess)) }
    val provider = obj("provider") { ProviderId(str("id")) to str("name", max = Limits.PROVIDER_NAME) }
    val background = obj("backgroundCommands") { int("running", 0) to int("cantTell", 0) }
    SessionSummary(
        id = SessionId(str("id", max = 128)),
        agent = enumWord("agent", V.agent),
        name = name.first,
        nameSource = name.second,
        pendingName = optStr("pendingName", max = Limits.SESSION_NAME),
        projectFolder = project.first,
        projectName = project.second,
        folderAccess = project.third,
        shortId = str("shortId", max = 12),
        place = enumWord("place", V.place),
        control = enumWord("control", V.control),
        caution = enumWord("caution", V.caution),
        model = opt("model")?.readModelRef(),
        effort = optStr("effort", max = 20),
        providerId = provider.first,
        providerName = provider.second,
        sealed = optObj("sealed") {
            SessionSummary.Sealed(
                enumWord("network", V.sealedNetwork),
                list("setAside", 200) { readSetAsideFile() },
                writeFolders = opt("writeFolders")?.list(4) { str() },
                endsAt = optAt("endsAt"),
                look = opt("look")?.readSealedLook(),
                copy = opt("copy")?.readSealedCopy(),
                endToldAt = optAt("endToldAt"),
                leftWork = opt("leftWork")?.readLeftWork(),
                answeredAlone = opt("answeredAlone")?.list(10) { readAnsweredAlone() } ?: emptyList(),
                inPlaceOf = opt("inPlaceOf")?.readInPlaceOf(),
                less = opt("less")?.readSealedLess(),
                tried = opt("tried")?.readSealedTried(),
                more = readSealedRunMore(),
                minutesLeft = optInt("minutesLeft", 0, 240),
            )
        },
        state = req("state").readSessionState(),
        asks = req("asks").units(100, fallback = { readAskFallback() }) { readAsk() },
        menu = opt("menu")?.readTerminalMenu(),
        queue = list("queue", 100) { readQueuedMessage() },
        refusedCalls = int("refusedCalls", 0, Limits.REFUSED_CALLS),
        behindCount = background.first,
        backgroundCantTell = background.second,
        pullRequests = optObj("pullRequests") {
            SessionSummary.PullRequests(int("count", 0), int("needingYou", 0), list("why", 3) { word(V.pullWhy) }, bool("tendsThemItself"))
        },
        stop = opt("stop")?.readSessionStop(),
        lastWords = opt("lastWords")?.readShortText(),
        lastReadableAt = optAt("lastReadableAt"),
        turn = optObj("turn") { SessionSummary.Turn(at("startedAt"), long("waitedSeconds", 0), optAt("waitingSince")) },
        workingWord = optStr("workingWord", max = 60),
        stirredAt = at("stirredAt"),
        canEditQueued = optBool("canEditQueued"),
        canStop = bool("canStop"),
        howToStop = optStr("howToStop"),
        agentBehind = bool("agentBehind"),
        continuedAs = opt("continuedAs")?.readSessionMove(),
        cameFrom = optObj("cameFrom") { SessionSummary.CameFrom(SessionId(str("sessionId")), enumWord("how", V.moveHow)) },
        goOnSwitch = optBool("goOnSwitch"),
        startedBy = opt("startedBy")?.readStartedBy(),
        startedAt = optAt("startedAt"),
        agentSeconds = optLong("agentSeconds", 0),
        repo = opt("repo")?.readRepoFacts(),
        modelFrom = optWord("modelFrom", V3.modelFrom),
        account = optObj("account") { AccountOfSession(str("accountId", min = 1, max = 64), str("name", min = 1, max = 36), optBool("removed") ?: false) },
        callsOut = optObj("callsOut") { ToolCallsNow(int("running", 0), int("background", 0)) },
        awaited = optObj("awaited") {
            AwaitedNow(list("counted", 8) { obj { AwaitedNow.Count(enumWord("kind", V3.awaitedKind), int("count", 1)) } }, list("alsoRuns", 8) { obj { AwaitedNow.Count(enumWord("kind", V3.awaitedKind), int("count", 1)) } }, int("ended", 0), int("endedBadly", 0))
        },
        waitsSince = optAt("waitsSince"),
        over = optBool("over") ?: false,
    )
}

internal fun Val.readHelperActivity(): HelperActivity = obj {
    HelperActivity(
        helperId = HelperId(str("helperId")),
        purpose = req("purpose").readShortText(),
        doing = opt("doing")?.readShortText(),
        startedAt = optAt("startedAt"),
        state = enumWord("state", V.helperState),
        tokens = optLong("tokens", 0),
        parent = optStr("parent")?.let(::HelperId),
        runId = optStr("runId", max = 128),
    )
}

internal fun Val.readSessionActivity(): SessionActivity = obj {
    SessionActivity(
        doing = opt("doing")?.readShortText(),
        todo = optObj("todo") { SessionActivity.Todo(opt("now")?.readShortText(), list("next", 10) { readShortText() }, int("later", 0)) },
        stepStartedAt = optAt("stepStartedAt"),
        tokensWritten = optLong("tokensWritten", 0),
        helpers = list("helpers", 200) { readHelperActivity() },
        workflows = list("workflows", 20) {
            obj { WorkflowNow(str("runId"), str("name", max = Limits.WORKFLOW_NAME), str("stage", max = 120), int("running", 0), int("done", 0), int("failed", 0)) }
        },
    )
}

internal fun Val.readRefusedCall(): RefusedCall = obj {
    RefusedCall(
        id = str("id"),
        at = at("at"),
        tool = str("tool"),
        action = req("action").readToolAction(),
        reason = str("reason"),
        byAgentJudgement = word("by", V.refusedBy) == "agent_judgement",
    )
}

internal fun Val.readBackgroundCommand(): BackgroundCommand = obj {
    BackgroundCommand(
        id = str("id"),
        command = req("command").readShortText(),
        startedAt = optAt("startedAt"),
        state = obj("state") {
            when (val k = tag()) {
                "running" -> BackgroundCommand.State.Running
                "ended" -> BackgroundCommand.State.Ended(optInt("exitCode"))
                "cant_tell" -> BackgroundCommand.State.CantTell
                // A state only a newer server knows is never counted as running.
                else -> { unknownKind("kind", k); BackgroundCommand.State.CantTell }
            }
        },
    )
}

internal fun Val.readRulesNotRead(): RulesNotRead = obj {
    RulesNotRead(path = str("path"), from = word("from", V.rulesNotReadFrom), says = str("says", max = 300))
}

internal fun Val.readRuleInForce(): RuleInForce = obj {
    RuleInForce(
        list = word("list", V.ruleList),
        rule = req("rule").readShortText(),
        from = word("from", V.ruleFrom),
        path = optStr("path"),
        ignored = optWord("ignored", V.ruleIgnored),
    )
}

internal fun Val.readSessionToolServer(): SessionToolServer = obj {
    SessionToolServer(name = str("name"), state = word("state", V.toolServerState), tools = int("tools", 0), from = word("from", V.toolServerFrom))
}

internal fun Val.readCommandOffer(): CommandOffer = obj {
    CommandOffer(
        name = str("name", max = 120),
        description = optStr("description", max = 500),
        takes = optStr("takes", max = 200),
        wordsExpected = bool("wordsExpected"),
        from = word("from", V.commandFrom),
        terminalOnly = bool("terminalOnly"),
        sweeping = bool("sweeping"),
        signsOutAll = bool("signsOutAll"),
    )
}

internal fun Val.readHistoryItem(): HistoryItem = obj {
    val project = obj("project") { str("folder") to str("name") }
    HistoryItem(
        sessionId = SessionId(str("sessionId")),
        agent = enumWord("agent", V.agent),
        name = req("name").readShortText(),
        projectFolder = project.first,
        projectName = project.second,
        endedAt = at("endedAt"),
        lastWords = opt("lastWords")?.readShortText(),
        outcome = word("outcome", V.historyOutcome),
        folderAway = bool("folderAway"),
        starter = opt("starter")?.obj { HistoryItem.Starter(SessionId(str("sessionId")), req("name").readShortText()) },
    )
}

internal fun Val.readSearchHit(): SearchHit = obj {
    SearchHit(
        sessionId = SessionId(str("sessionId")),
        name = req("name").readShortText(),
        project = str("project"),
        at = at("at"),
        extract = str("extract", max = Limits.SEARCH_EXTRACT),
        marks = list("marks", 20) {
            // `[start, length]` in UTF-16 units; anything but a pair is malformed.
            val pair = list(2) { int(0) }
            if (pair.size != 2) fail(DecodeFailure.Kind.BadValue, loc, "expected [start, length]")
            val end = pair[0].toLong() + pair[1] - 1
            if (end > Int.MAX_VALUE) fail(DecodeFailure.Kind.OutOfRange, loc, "mark beyond the extract")
            pair[0]..end.toInt()
        },
        byPerson = word("speaker", V.speaker) == "person",
    )
}

internal fun Val.readLookup(): Lookup = obj {
    when (val k = tag()) {
        "listed" -> Lookup.Listed(req("session").readSessionSummary())
        "history" -> Lookup.History(req("item").readHistoryItem())
        "moved" -> Lookup.Moved(req("moved").readSessionMove())
        "gone" -> Lookup.Gone
        else -> { unknownKind("kind", k); Lookup.Unrecognised(k) }
    }
}

// ---- what an app sends: read back only by tests and fakes (the server's own reader is TypeScript)

internal fun Val.readAskReply(): AskReply = obj {
    when (val k = tag()) {
        "allow_always" -> AskReply.AllowAlways(str("rule", max = 2000), enumWord("scope", V.ruleScope))
        "allow_lookups" -> AskReply.AllowLookups
        "allow_once" -> AskReply.AllowOnce
        "answer" -> AskReply.Answers(list("answers", 10) {
            obj { AskReply.Answers.Given(str("questionId"), list("chosen", 20) { int(0) }, optStr("freeWords", max = 4000)) }
        })
        "approve_plan" -> AskReply.PlanIsGood
        "decline" -> AskReply.Decline
        "keep_planning" -> AskReply.PlanOn(optStr("note", max = 4000))
        "refuse" -> AskReply.Refuse(optStr("note", max = 2000))
        else -> fail(DecodeFailure.Kind.BadValue, loc, "an answer of a kind this app never sends")
    }
}

internal fun Val.readMenuPress(): MenuPress = obj {
    when (tag()) {
        "pick" -> MenuPress.Pick(int("index", 0))
        "toggle" -> MenuPress.Toggle(int("index", 0))
        "submit" -> MenuPress.Submit
        "step" -> MenuPress.Step(int("index", 0))
        "allow" -> MenuPress.Allow(enumWord("choice", V3.blockedChoice), str("digest", min = 64, max = 64))
        else -> fail(DecodeFailure.Kind.BadValue, loc, "a press of a kind this app never sends")
    }
}
