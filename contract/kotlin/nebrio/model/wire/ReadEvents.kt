/** Readers for what arrives on `/v1/live` and `/v1/terminal` (`ts/frames.ts`). */
package nebrio.model.wire

import nebrio.model.common.Limits
import nebrio.model.common.AskId
import nebrio.model.common.EntryId
import nebrio.model.common.MessageId
import nebrio.model.common.RequestId
import nebrio.model.common.SessionId
import nebrio.model.sessions.SessionActivity

internal fun Val.readLiveFrame(): LiveFrame = obj {
    when (val type = tag("type")) {
        "answer" -> {
            val requestId = RequestId(str("requestId", max = 64))
            val to = str("to")
            ignoreRest() // the rest is read against the request it answers
            LiveFrame.Answer(requestId, to, json)
        }
        "tick" -> LiveFrame.Tick(at("at"))
        else -> LiveFrame.Event(readEventBody(type))
    }
}

internal fun Val.readServerEvent(): ServerEvent = obj { readEventBody(tag("type")) }

private fun Obj.readEventBody(type: String): ServerEvent {
    val seq = long("seq", 1)
    return when (type) {
        "snapshot" -> { val unread = ArrayList<SessionId>(); ServerEvent.Snapshot(
            seq = seq,
            serverTime = at("serverTime"),
            bootId = str("bootId", max = 64),
            deviceId = str("deviceId", max = 64),
            server = req("server").readServerFacts(),
            settings = req("settings").readServerSettings(),
            devices = req("devices").units(100) { readDeviceListing() },
            appOffer = nullable("appOffer")?.readAppOffer(),
            serverUpdate = opt("serverUpdate")?.readServerUpdate(),
            serverLog = opt("serverLog")?.readServerLogState(),
            sessions = req("sessions").units(2000, fallback = { idAlone()?.let { unread.add(SessionId(it)) }; null }) { readSessionSummary() },
            activity = req("activity").readActivityMap(),
            agents = req("agents").list(8) { readAgentOnServer() },
            providers = opt("providers")?.units(50) { readProvider() },
            signIn = nullable("signIn")?.readSignIn(),
            schedules = opt("schedules")?.units(200) { readSchedule() },
            sealedStatus = opt("sealedStatus")?.readSealedStatus(),
            toolServerSignIn = (optNullable("toolServerSignIn") as? Val)?.readToolServerSignIn(),
            sealedLine = opt("sealedLine")?.readSealedLineState(),
            accounts = opt("accounts")?.list(8) { readAccountsOfAgent() },
            runsOn = opt("runsOn")?.readRunsOn(),
            speech = opt("speech")?.readSpeechStatus(),
            isolatedChoices = opt("isolatedChoices")?.readIsolatedChoices(),
            isolatedAnswers = opt("isolatedAnswers")?.list(8) { readOwnAnswers() },
            companions = opt("companions")?.list(8) { readCompanionStatus() },
            sessionsUnread = unread,
        ) }
        "server_changed" -> ServerEvent.ServerChanged(seq, req("server").readServerFacts(), opt("notices")?.list(10) { readServerNotice() } ?: emptyList())
        "settings_changed" -> ServerEvent.SettingsChanged(seq, req("settings").readServerSettings(), optStr("changedBy", max = 72))
        "devices_changed" -> ServerEvent.DevicesChanged(seq, req("devices").units(100) { readDeviceListing() }, opt("paired")?.readDeviceListing())
        "app_offer_changed" -> ServerEvent.AppOfferChanged(seq, nullable("appOffer")?.readAppOffer())
        "server_update_changed" -> ServerEvent.ServerUpdateChanged(seq, req("serverUpdate").readServerUpdate())
        "server_log_changed" -> ServerEvent.ServerLogChanged(seq, req("serverLog").readServerLogState())
        "session_changed" -> ServerEvent.SessionChanged(seq, req("session").readSessionSummary())
        "session_gone" -> ServerEvent.SessionGone(seq, SessionId(str("sessionId")), word("why", V.goneWhy), opt("moved")?.readSessionMove())
        "session_activity" -> ServerEvent.SessionActivityEvent(seq, SessionId(str("sessionId")), req("activity").readSessionActivity())
        "ask_settled" -> ServerEvent.AskSettled(seq, SessionId(str("sessionId")), AskId(str("askId")), req("settled").readAskSettlement())
        "message_returned" -> ServerEvent.MessageReturned(
            seq,
            sessionId = SessionId(str("sessionId")),
            messageId = MessageId(str("messageId")),
            text = str("text"),
            attachments = list("attachments", Limits.ATTACHMENTS) { readAttachmentRef() },
            why = word("why", V.returnedWhy),
            says = str("says"),
        )
        "agent_changed" -> ServerEvent.AgentChanged(seq, req("agent").readAgentOnServer())
        "providers_changed" -> ServerEvent.ProvidersChanged(seq, req("providers").units(50) { readProvider() })
        "signin_changed" -> ServerEvent.SignInChanged(seq, nullable("signIn")?.readSignIn())
        "side_answer" -> ServerEvent.SideAnswer(
            seq,
            sessionId = SessionId(str("sessionId")),
            questionId = str("questionId"),
            state = word("state", V.sideState),
            text = optStr("text"),
            maybeCut = bool("maybeCut"),
        )
        "chat_update" -> ServerEvent.ChatUpdate(
            seq,
            conversation = req("conversation").readConversationRef(),
            epoch = str("epoch"),
            revision = long("revision", 1),
            upserts = req("upserts").readChatEntries(500),
            removed = list("removed", 500) { EntryId(str()) },
            appends = list("appends", 500) { readAppend() },
        )
        "setup_files_changed" -> ServerEvent.SetupFilesChanged(seq, enumWord("agent", V.agent), list("files", 10) { readSetupFile() })
        else -> readEventBody2(type, seq) ?: run {
            // An event only a newer server knows: ignored, but it still counts for `seq`.
            unknownKind("type", type)
            ServerEvent.Unrecognised(seq, type)
        }
    }
}

/** `activity` in a snapshot: per session; one that can't be read is left out. */
private fun Val.readActivityMap(): Map<SessionId, SessionActivity> {
    val o = obj()
    val out = LinkedHashMap<SessionId, SessionActivity>()
    for ((k, v) in o.json.members) {
        val at = Val(v, o.loc.field(k), o.ctx)
        try {
            out[SessionId(k)] = at.readSessionActivity()
        } catch (e: DecodeException) {
            o.ctx.dropped.add(e.failure)
        }
    }
    o.ignoreRest()
    return out
}

internal fun Val.readTerminalFrame(): TerminalFrame = obj {
    when (val type = tag("type")) {
        "terminal.screen" -> {
            val cursor = obj("cursor") { int("row", 0) to int("col", 0) }
            TerminalFrame.Screen(
                cols = int("cols", 1, 1000),
                rows = int("rows", 1, 1000),
                lines = list("lines", 1000) { str() },
                cursorRow = cursor.first,
                cursorCol = cursor.second,
                sizeFrom = word("sizeFrom", V.sizeFrom),
                modes = optObj("modes") {
                    TerminalFrame.Screen.Modes(bool("bracketedPaste"), word("mouse", V3.mouse), bool("mouseSgr"), bool("cursorKeysApp"), bool("otherScreen"), bool("cursorShown"))
                },
                before = opt("before")?.list(Limits.TERMINAL_EARLIER) { str() } ?: emptyList(),
            )
        }
        "terminal.output" -> TerminalFrame.Output(str("data", max = 1_000_000))
        "terminal.session" -> TerminalFrame.Session(SessionId(str("sessionId", max = 128)))
        "terminal.ended" -> TerminalFrame.Ended(word("why", V.terminalEnded))
        "terminal.input" -> TerminalFrame.Input(str("data", max = 10_000))
        "terminal.resize" -> TerminalFrame.Resize(int("cols", Limits.TERMINAL_COLS_MIN, Limits.TERMINAL_COLS_MAX), int("rows", Limits.TERMINAL_ROWS_MIN, Limits.TERMINAL_ROWS_MAX))
        else -> { unknownKind("type", type); TerminalFrame.Unrecognised(type) }
    }
}

// ---- frames an app sends, read back by tests and fakes

internal fun Val.readHelloFrame(): HelloFrame = obj {
    lit("type", "hello")
    litInt("protocol", PROTOCOL_VERSION.toLong())
    obj("app") { HelloFrame(version = str("version", max = 40), versionCode = long("versionCode", 1), platform = word("platform", Known("android", "desktop").words)) }
}

internal fun Val.readTickFrame(): TickFrame = obj {
    lit("type", "tick")
    TickFrame(at("at"))
}
