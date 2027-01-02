/**
 * Readers for `ts/sealed-work.ts`, `ts/agent-accounts.ts`, `ts/speech.ts`, `ts/board.ts` and further parts
 * of `ts/frames.ts`. Same tolerance as everywhere (Decoding.kt).
 */
package nebrio.model.wire

import nebrio.model.accounts.AccountsOfAgent
import nebrio.model.accounts.AgentAccount
import nebrio.model.accounts.IsolatedSignIn
import nebrio.model.accounts.RunsOn
import nebrio.model.accounts.RunsOnEntry
import nebrio.model.accounts.Service
import nebrio.model.accounts.Shared
import nebrio.model.accounts.SignInPlace
import nebrio.model.accounts.SigningIn
import nebrio.model.changes.Incomplete
import nebrio.model.common.Done
import nebrio.model.common.HelperId
import nebrio.model.common.RequestId
import nebrio.model.common.SessionId
import nebrio.model.sealed.AnsweredAlone
import nebrio.model.sealed.BringHow
import nebrio.model.sealed.Brought
import nebrio.model.sealed.ChoicesChange
import nebrio.model.sealed.CopyWork
import nebrio.model.sealed.InPlaceOf
import nebrio.model.sealed.IsolatedChoices
import nebrio.model.sealed.IsolatedPreset
import nebrio.model.sealed.IsolatedRoom
import nebrio.model.sealed.KeptCopy
import nebrio.model.sealed.KeptDiscard
import nebrio.model.sealed.KeptDiscarded
import nebrio.model.sealed.KeptRoom
import nebrio.model.sealed.LeftWork
import nebrio.model.sealed.MoreTime
import nebrio.model.sealed.OwnAnswers
import nebrio.model.sealed.OwnQuestionAsked
import nebrio.model.sealed.PatchTicket
import nebrio.model.sealed.PlaceList
import nebrio.model.sealed.PresetWhat
import nebrio.model.sealed.ProtectedList
import nebrio.model.sealed.PullRequest
import nebrio.model.sealed.PushCommits
import nebrio.model.sealed.PushPlace
import nebrio.model.sealed.PushProposal
import nebrio.model.sealed.Pushed
import nebrio.model.sealed.RealFolderNow
import nebrio.model.sealed.RoomChange
import nebrio.model.sealed.RoomSettings
import nebrio.model.sealed.RoomSize
import nebrio.model.sealed.SealedCopy
import nebrio.model.sealed.SealedFinish
import nebrio.model.sealed.SealedLess
import nebrio.model.sealed.SealedLimit
import nebrio.model.sealed.SealedLineState
import nebrio.model.sealed.SealedPlaces
import nebrio.model.sealed.SealedReached
import nebrio.model.sealed.SealedRoom
import nebrio.model.sealed.SealedRunMore
import nebrio.model.sealed.SealedStartMore
import nebrio.model.sealed.SealedTried
import nebrio.model.sealed.StartWaits
import nebrio.model.sealed.WaitsFor
import nebrio.model.sealed.TurnedInto
import nebrio.model.sealed.SealedWaiting
import nebrio.model.sealed.SealedWork
import nebrio.model.sealed.Withdraw
import nebrio.model.sealed.TrustedFolder
import nebrio.model.sealed.WorkFile
import nebrio.model.sealed.WorkMark
import nebrio.model.sessions.Board
import nebrio.model.sessions.BoardRow
import nebrio.model.sessions.BoardUse
import nebrio.model.sessions.AwaitedList
import nebrio.model.sessions.AwaitedThing
import nebrio.model.sessions.ToolCallNow
import nebrio.model.sessions.ToolCallsList
import nebrio.model.speech.SpeechFrame
import nebrio.model.speech.SpeechStatus

// ---------------------------------------------------------------------------------------------------------------------
// Isolated sessions

internal fun Val.readSealedLimit(): SealedLimit = obj {
    when (val k = tag()) {
        "up_to" -> SealedLimit.UpTo(int("count", 1, 1000))
        "no_limit" -> SealedLimit.NoLimit
        else -> { unknownKind("kind", k); SealedLimit.Unrecognised(k) }
    }
}

/** Both fields are needed: half a choice is a broken frame, never an ordinary session. */
internal fun Val.readSealedLess(): SealedLess = obj {
    SealedLess(
        enumWord("network", V3.lessNetwork), enumWord("clean", V3.lessClean),
        optObj("places") { SealedPlaces(list("lists", 10) { str(min = 1, max = 64) }, list("names", 50) { str(min = 4, max = 260) }) },
        opt("tools")?.list(100) { str(min = 1, max = 200) },
    )
}

internal fun Val.readSealedFinish(): SealedFinish = obj {
    when (val k = tag()) {
        "after" -> SealedFinish.After(int("minutes", 1, 60))
        "never" -> SealedFinish.Never
        else -> { unknownKind("kind", k); SealedFinish.Unrecognised(k) }
    }
}

/** Of a start's `sealed`, read back by tests and fakes. null: none of it was said. */
internal fun Obj.readSealedStartMore(): SealedStartMore? =
    SealedStartMore(optInt("minutes", 1, 240), opt("finish")?.readSealedFinish(), optBool("browser"), optStr("presetId", min = 1, max = 64), optEnumWord("image", V3.sealedImage), opt("disk")?.readRoomSize()).takeIf { it != SealedStartMore() }

private fun Val.readSealedReached(): SealedReached = obj {
    SealedReached(
        list("places", 50) {
            obj {
                SealedReached.Place(
                    enumWord("kind", V3.reachedKind), req("name").readShortText(), int("times", 0), int("refused", 0), long("sentBytes", 0), long("gotBytes", 0),
                    optEnumWord("why", V3.reachedWhy), list("unusual", 8) { enumWord(V3.unusual) },
                )
            }
        },
        int("placesTotal", 0), long("sentBytes", 0), int("refusedTimes", 0), bool("complete"), at("at"),
    )
}

internal fun Val.readInPlaceOf(): InPlaceOf = obj {
    InPlaceOf(
        req("askedAs").readShortText(), optStr("helperType", max = 120), optStr("askedBy", max = 128)?.let(::HelperId), opt("waits")?.readWaitsForIt(),
        optObj("given") { InPlaceOf.Given(enumWord("outcome", V3.turnedOutcome), at("at"), enumWord("how", V3.givenHow)) },
    )
}

internal fun Val.readWaitsForIt(): InPlaceOf.Waits = obj {
    when (val k = tag()) {
        "asker" -> InPlaceOf.Waits.Asker
        "person" -> InPlaceOf.Waits.Person(at("since"))
        "nobody" -> InPlaceOf.Waits.Nobody(at("endsAt"))
        else -> { unknownKind("kind", k); InPlaceOf.Waits.Unrecognised(k) }
    }
}

internal fun Val.readTurnedInto(): TurnedInto = obj {
    TurnedInto(optStr("sessionId", max = 128)?.let(::SessionId), optEnumWord("outcome", V3.turnedOutcome))
}

internal fun Obj.readSealedRunMore(): SealedRunMore = SealedRunMore(
    opt("finish")?.readSealedFinish(), optAt("finishesAt"), optInt("moreMinutes", 0, 240), optBool("browser"), optStr("preset", min = 1, max = 36),
    opt("mayReach")?.list(500) { str(max = 260) }, opt("reached")?.readSealedReached(), optEnumWord("overBecause", V3.overBecause),
    optEnumWord("signIn", V3.sealedSignIn), optEnumWord("image", V3.sealedImage),
    opt("room")?.readSealedRoom(), optBool("makerUnread"), opt("heldOff")?.list(50) { str(max = 200) },
)

internal fun Val.readRoomSize(): RoomSize = obj {
    when (val k = tag()) {
        "up_to" -> RoomSize.UpTo(int("gb", 1, 1000))
        "no_limit" -> RoomSize.NoLimit
        else -> { unknownKind("kind", k); RoomSize.Unrecognised(k) }
    }
}

internal fun Val.readRoomSettings(): RoomSettings = obj { RoomSettings(req("disk").readRoomSize(), req("memory").readRoomSize()) }

private fun Val.readSealedRoom(): SealedRoom = obj {
    SealedRoom(
        req("disk").readRoomSize(), req("memory").readRoomSize(), bool("near"), list("most", 5) { obj { SealedRoom.Most(req("where").readShortText(), long("bytes", 0)) } },
        optLong("usedBytes", 0), optAt("countedAt"), optObj("memoryStops") { SealedRoom.MemoryStops(int("times", 1), req("program").readShortText(), at("at")) },
    )
}

private fun Val.readIsolatedRoom(): IsolatedRoom = obj {
    IsolatedRoom(
        at("readAt"),
        obj("disk") { IsolatedRoom.Disk(long("freeBytes", 0), long("keptFreeBytes", 0), optLong("takenBytes", 0)) },
        obj("memory") {
            IsolatedRoom.Memory(
                long("totalBytes", 0), long("freeBytes", 0), long("takenBytes", 0), bool("ownMachine"),
                list("sizes", 10) { obj { IsolatedRoom.Fits(int("gb", 1, 1000), int("fits", 0)) } },
            )
        },
        bool("roomForOne"), str("says", max = 500),
    )
}

/** Read back only by tests and fakes: an app sends it, never receives it. */
private fun Val.readRoomChange(): RoomChange = obj {
    when (tag()) {
        "disk" -> RoomChange.Disk(req("size").readRoomSize())
        "memory" -> RoomChange.Memory(req("size").readRoomSize())
        else -> fail(DecodeFailure.Kind.BadValue, loc, "a change this app never sends")
    }
}

internal fun Val.readStartWaits(): StartWaits = obj { StartWaits(str("waitId", min = 1, max = 64), enumWord("for", V3.startWaits)) }

internal fun Val.readSealedTried(): SealedTried = obj {
    SealedTried(int("times", 0), list("places", 20) { obj { SealedTried.Place(enumWord("kind", V3.triedKind), req("name").readShortText(), int("times", 1)) } })
}

private fun Val.readSealedWaiting(): SealedWaiting = obj {
    SealedWaiting(
        waitId = str("waitId", min = 1, max = 64),
        place = optInt("place", 1),
        name = req("name").readShortText(),
        folder = str("folder", max = 4096),
        minutes = optInt("minutes", 1, 240),
        onCopy = bool("onCopy"),
        startedBy = req("startedBy").readStartedBy(),
        joinedAt = at("joinedAt"),
        state = req("state").obj {
            when (val k = tag()) {
                "waiting" -> optEnumWord("for", V3.waitsFor)?.takeIf { it != WaitsFor.Place }?.let { SealedWaiting.State.WaitingFor(it) } ?: SealedWaiting.State.Waiting
                "starting" -> SealedWaiting.State.Starting(at("since"), optStr("sessionId", max = 128)?.let(::SessionId))
                "could_not_start" -> SealedWaiting.State.CouldNotStart(enumWord("why", V3.couldNotStart), str("says", max = 500), at("at"))
                else -> { unknownKind("kind", k); SealedWaiting.State.Unrecognised(k) }
            }
        },
        less = opt("less")?.readSealedLess(),
    )
}

internal fun Val.readSealedLineState(): SealedLineState = obj {
    SealedLineState(int("running", 0), req("waiting").units(100) { readSealedWaiting() })
}

internal fun Val.readSealedCopy(): SealedCopy = obj {
    SealedCopy(
        real = str("real", max = 4096),
        beganAtCommit = str("beganAtCommit", min = 40, max = 64),
        beganOnBranch = optStr("beganOnBranch", max = 255),
        keptUntil = optAt("keptUntil"),
        brought = optObj("brought") { SealedCopy.Brought(at("at"), enumWord("how", V3.broughtHow), optStr("branch", max = 255)) },
        pushed = optObj("pushed") { SealedCopy.Pushed(at("at"), str("host", max = 260), str("branch", max = 255), str("commit", min = 40, max = 64), opt("pull")?.readPullRequest()) },
    )
}

internal fun Val.readLeftWork(): LeftWork = obj {
    when (val k = tag()) {
        "nothing_left" -> LeftWork.NothingLeft
        "kept" -> LeftWork.Kept(int("files", 1), long("bytes", 1), at("at"), at("keptUntil"), opt("leftOut")?.list(50) { str(max = 4096) } ?: emptyList())
        "in_folder" -> LeftWork.InFolder(int("files", 1))
        "not_kept" -> LeftWork.NotKept(enumWord("why", V3.notKept), str("says", max = 500))
        else -> { unknownKind("kind", k); LeftWork.Unrecognised(k) }
    }
}

internal fun Val.readAnsweredAlone(): AnsweredAlone = obj {
    AnsweredAlone(req("question").readShortText(), req("choice").readShortText(), at("at"), enumWord("how", V3.answeredHow))
}

private fun Val.readWorkFile(): WorkFile = obj {
    WorkFile(
        path = str("path", max = 4096),
        how = enumWord("how", V2.changeHow),
        from = optStr("from", max = 4096),
        added = optInt("added", 0),
        removed = optInt("removed", 0),
        binary = bool("binary"),
        closed = bool("closed"),
        committed = bool("committed"),
        marks = list("marks", 8) { obj { WorkMark(enumWord("kind", V3.workMark), str("says", max = 300), optStr("rule", max = 500)) } },
    )
}

internal fun Val.readSealedWork(): SealedWork = obj {
    SealedWork(
        sessionId = SessionId(str("sessionId", max = 128)),
        readAt = at("readAt"),
        copy = req("copy").readSealedCopy(),
        commits = list("commits", 200) { readCommitItem() },
        commitsTotal = int("commitsTotal", 0),
        // Not `units`: a file left out in silence would be brought unseen.
        files = list("files", 2000) { readWorkFile() },
        filesTotal = int("filesTotal", 0),
        protectedList = req("protectedList").obj {
            when (val k = tag()) {
                "read" -> ProtectedList.Read(int("rules", 0))
                "none" -> ProtectedList.None
                "unreadable" -> ProtectedList.Unreadable(str("says", max = 300))
                else -> { unknownKind("kind", k); ProtectedList.Unrecognised(k) }
            }
        },
        real = obj("real") {
            RealFolderNow(
                str("folder", max = 4096), enumWord("state", V3.realState), optStr("branch", max = 255), optInt("commitsSince", 0),
                list("sameFiles", 100) { str(max = 4096) }, int("sameFilesTotal", 0), str("mark", min = 1, max = 128),
            )
        },
        digest = str("digest", min = 64, max = 64),
        incomplete = optObj("incomplete") { Incomplete(enumWord("why", V2.incompleteWhy), str("says", max = 500), optInt("leftOut", 0)) },
    )
}

/** Read back only by tests and fakes: an app sends it, never receives it. */
private fun Val.readBringHow(): BringHow = obj {
    when (tag()) {
        "on_top" -> BringHow.OnTop(list("leaveOut", 2000) { str(max = 4096) })
        "branch" -> BringHow.Branch(str("name", min = 1, max = 200))
        else -> fail(DecodeFailure.Kind.BadValue, loc, "a way of bringing this app never sends")
    }
}

private fun Val.readBrought(): Brought = obj {
    Brought(enumWord("how", V3.broughtHow), optStr("branch", max = 255), int("files", 0), int("commits", 0), list("notBrought", 100) { str(max = 4096) }, at("at"))
}

// ---------------------------------------------------------------------------------------------------------------------
// Easier to live with

private fun Val.readPresetWhat(): PresetWhat = obj {
    PresetWhat(
        word("network", V.sealedNet), list("readFolders", 8) { str(max = 4096) }, optBool("onCopy") ?: false, opt("less")?.readSealedLess(),
        optInt("minutes", 1, 240), opt("finish")?.readSealedFinish(), optBool("browser"), optEnumWord("image", V3.sealedImage),
    )
}

private fun Val.readIsolatedPreset(): IsolatedPreset = obj {
    IsolatedPreset(
        str("presetId", min = 1, max = 64), str("name", min = 1, max = 36), optStr("forFolder", max = 4096), req("what").readPresetWhat(), bool("agentsMay"),
        req("setBy").readStartedBy(), at("at"), optStr("broken", max = 300),
    )
}

private fun Val.readPlaceList(): PlaceList = obj {
    PlaceList(
        str("listId", min = 1, max = 64), str("name", min = 1, max = 36), enumWord("kind", V3.listKind), optStr("forFolder", max = 4096),
        // Not `units`: a place left out in silence would be reached unseen.
        list("places", 100) { obj { PlaceList.Place(str("name", min = 4, max = 260), enumWord("how", V3.placeHow), list("warns", 8) { enumWord(V3.placeWarns) }) } },
        bool("agentsMay"), opt("setBy")?.readStartedBy(), optAt("at"),
    )
}

internal fun Val.readIsolatedChoices(): IsolatedChoices = obj {
    IsolatedChoices(
        str("revision", min = 1, max = 64), req("presets").units(50) { readIsolatedPreset() }, list("lists", 30) { readPlaceList() },
        int("agentsMostMinutes", 1, 240), optInt("oldCopiesAfterDays", 1, 365),
    )
}

/** Read back only by tests and fakes: an app sends it, never receives it. */
private fun Val.readChoicesChange(): ChoicesChange = obj {
    fun preset() = str("presetId", min = 1, max = 64)
    fun listId() = str("listId", min = 1, max = 64)
    fun name() = str("name", min = 1, max = 36)
    when (tag()) {
        "put_preset" -> ChoicesChange.PutPreset(preset(), name(), optStr("forFolder", max = 4096), req("what").readPresetWhat(), bool("agentsMay"))
        "remove_preset" -> ChoicesChange.RemovePreset(preset())
        "put_list" -> ChoicesChange.PutList(listId(), name(), optStr("forFolder", max = 4096), list("places", 100) { str(min = 4, max = 260) }, bool("agentsMay"))
        "remove_list" -> ChoicesChange.RemoveList(listId())
        "agents_most_minutes" -> ChoicesChange.AgentsMostMinutes(int("minutes", 1, 240))
        "old_copies" -> ChoicesChange.OldCopies(optInt("days", 1, 365))
        else -> fail(DecodeFailure.Kind.BadValue, loc, "a change this app never sends")
    }
}

private fun Val.readPullRequest(): PullRequest = obj { PullRequest(int("number", 1), str("url", max = 2000)) }

private fun Val.readPushPlace(): PushPlace = obj {
    when (val k = tag()) {
        "can" -> PushPlace.Can(
            str("host", min = 1, max = 260), str("path", min = 1, max = 500), enumWord("over", V3.pushOver), str("base", min = 1, max = 255), bool("changedSince"),
            str("mark", min = 1, max = 128),
            req("pull").obj {
                when (val p = tag()) {
                    "can" -> PushPlace.Pull.Can(word("with", V3.pullWith))
                    "cannot" -> PushPlace.Pull.Cannot(enumWord("why", V3.cannotPull), str("says", max = 500))
                    else -> { unknownKind("kind", p); PushPlace.Pull.Unrecognised(p) }
                }
            },
        )
        "cannot" -> PushPlace.Cannot(enumWord("why", V3.cannotPush), str("says", max = 500))
        else -> { unknownKind("kind", k); PushPlace.Unrecognised(k) }
    }
}

private fun Val.readPushProposal(): PushProposal = obj {
    PushProposal(
        SessionId(str("sessionId", max = 128)), str("digest", min = 64, max = 64), req("place").readPushPlace(), str("branch", max = 200), str("title", max = 256),
        str("text", max = 60_000), optStr("author", max = 300), list("messages", 200) { obj { PushProposal.Message(str("id", min = 40, max = 64), req("message").readShortText()) } },
        int("files", 0), list("marked", 2000) { str(max = 4096) }, list("closed", 100) { str(max = 4096) },
    )
}

private fun Val.readPushed(): Pushed = obj {
    Pushed(
        at("at"), str("host", max = 260), str("path", max = 500), str("branch", max = 200), str("commit", min = 40, max = 64), opt("pull")?.readPullRequest(),
        optObj("pullFailed") { Pushed.PullFailed(enumWord("why", V3.pullFailed), str("says", max = 500)) },
    )
}

private fun Val.readKeptCopy(): KeptCopy = obj {
    KeptCopy(
        SessionId(str("sessionId", max = 128)), req("name").readShortText(), str("real", max = 4096), long("bytes", 0), optAt("endedAt"),
        req("work").obj {
            when (val k = tag()) {
                "running" -> CopyWork.Running
                "nothing_changed" -> CopyWork.NothingChanged
                "back" -> CopyWork.Back(enumWord("how", V3.backHow))
                "not_back" -> CopyWork.NotBack(int("files", 0), int("commits", 0), bool("pushed"))
                "cannot_tell" -> CopyWork.CannotTell(str("says", max = 300))
                else -> { unknownKind("kind", k); CopyWork.Unrecognised(k) }
            }
        },
    )
}

private fun Val.readKeptRoom(): KeptRoom = obj {
    KeptRoom(
        at("readAt"), str("revision", min = 1, max = 64), req("copies").units(500) { readKeptCopy() }, int("copiesTotal", 0), long("copiesBytes", 0),
        obj("packages") { KeptRoom.Packages(int("count", 0), long("bytes", 0), long("mostBytes", 0)) },
    )
}

/** Read back only by tests and fakes. */
private fun Val.readKeptDiscard(): KeptDiscard = obj {
    when (tag()) {
        "copies" -> KeptDiscard.Copies(list("sessionIds", 500) { SessionId(str(max = 128)) })
        "packages" -> KeptDiscard.Packages
        else -> fail(DecodeFailure.Kind.BadValue, loc, "something to throw away this app never sends")
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// The board

private fun Obj.use(): BoardUse? = optObj("use") { BoardUse(long("tokens", 0), optLong("microUsd", 0)) }

private fun Val.readBoardRow(): BoardRow = obj {
    when (val k = tag()) {
        "helper" -> BoardRow.Helper(
            HelperId(str("helperId", max = 128)), req("name").readShortText(), optStr("parent", max = 128)?.let(::HelperId), enumWord("state", V.helperState),
            optAt("startedAt"), optAt("endedAt"), opt("last")?.readShortText(), use(),
        )
        "isolated" -> BoardRow.Isolated(
            SessionId(str("sessionId", max = 128)), req("name").readShortText(), enumWord("state", V3.isolatedState),
            at("startedAt"), optAt("endedAt"), opt("last")?.readShortText(), use(), opt("less")?.readSealedLess(),
        )
        "waiting" -> BoardRow.Waiting(str("waitId", max = 64), req("name").readShortText(), int("place", 1), at("joinedAt"), opt("less")?.readSealedLess())
        else -> { unknownKind("kind", k); BoardRow.Unrecognised(k) }
    }
}

private fun Val.readBoard(): Board = obj {
    Board(SessionId(str("sessionId", max = 128)), at("readAt"), req("rows").units(200) { readBoardRow() }, int("total", 0))
}

// ---------------------------------------------------------------------------------------------------------------------
// Calls to MCP servers, and the agent's own questions

private fun Val.readToolCallsList(): ToolCallsList = obj {
    ToolCallsList(
        list("calls", 50) {
            obj {
                ToolCallNow(
                    str("callId", min = 1, max = 64), req("server").readShortText(), req("tool").readShortText(), at("startedAt"), enumWord("where", V3.callWhere),
                    optStr("helperId", max = 128)?.let(::HelperId), bool("canStop"), optAt("stopAskedAt"),
                )
            }
        },
        int("total", 0), at("readAt"),
    )
}

private fun Val.readAwaitedList(): AwaitedList = obj {
    AwaitedList(
        req("things").units(200) {
            obj {
                AwaitedThing(
                    str("thingId", min = 1, max = 64), enumWord("kind", V3.awaitedKind), req("name").readShortText(), enumWord("state", V3.awaitedState),
                    optAt("startedAt"), optAt("endedAt"), opt("last")?.readShortText(), optAt("lastAt"),
                    optObj("progress") { AwaitedThing.Progress(int("done", 0), int("of", 1)) },
                    bool("counts"), optEnumWord("whyNot", V3.notCounted), bool("canSay"), opt("alike")?.readShortText(),
                    optStr("under", min = 1, max = 64), optEnumWord("program", V3.agentProgram),
                    optStr("helperId", max = 128)?.let(::HelperId), optStr("sessionId", max = 128)?.let(::SessionId), optStr("callId", min = 1, max = 64),
                )
            }
        },
        int("total", 0), at("readAt"), req("cantSee").list(8) { enumWord(V3.cantSee) },
    )
}

internal fun Val.readOwnAnswers(): OwnAnswers = obj {
    OwnAnswers(
        enumWord("agent", V.agent), optStr("version", max = 40),
        // Not `units`: a question left out in silence would look answered.
        list("questions", 10) {
            obj {
                OwnQuestionAsked(
                    enumWord("question", V3.ownQuestion), str("says", max = 500), str("words", min = 1, max = 8000),
                    opt("choices")?.list(20) { obj { OwnQuestionAsked.Choice(str("id", min = 1, max = 40), str("label", min = 1, max = 200)) } } ?: emptyList(),
                    str("digest", min = 64, max = 64),
                    optObj("answered") { OwnQuestionAsked.Answered(at("at"), req("by").readStartedBy(), optStr("choice", min = 1, max = 40)) },
                )
            }
        },
        list("folders", 100) { obj { TrustedFolder(str("folder", max = 4096), at("at"), req("by").readStartedBy()) } },
        int("foldersTotal", 0),
    )
}

/** Read back only by tests and fakes. */
private fun Val.readTakeBack(): Withdraw = obj {
    when (tag()) {
        "question" -> Withdraw.Question(enumWord("question", V3.ownQuestion))
        "folder" -> Withdraw.Folder(str("folder", min = 1, max = 4096))
        "all_folders" -> Withdraw.AllFolders
        else -> fail(DecodeFailure.Kind.BadValue, loc, "something to take back this app never sends")
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Accounts

private fun Val.readSigningIn(): SigningIn = obj {
    SigningIn(
        str("attemptId", min = 1, max = 64), at("startedAt"), at("endsAt"),
        req("step").obj {
            when (val k = tag()) {
                "starting" -> SigningIn.Step.Starting
                "in_terminal" -> SigningIn.Step.InTerminal(optStr("page", max = 4000))
                "checking" -> SigningIn.Step.Checking
                "done" -> SigningIn.Step.Done(at("at"))
                "failed" -> SigningIn.Step.Failed(enumWord("why", V3.signInFailed), optStr("says", max = 500))
                else -> { unknownKind("kind", k); SigningIn.Step.Unrecognised(k) }
            }
        },
    )
}

private fun Val.readAgentAccount(): AgentAccount = obj {
    AgentAccount(
        accountId = str("accountId", min = 1, max = 64), name = str("name", min = 1, max = 36), usual = bool("usual"), main = bool("main"), inUse = bool("inUse"),
        state = enumWord("state", V3.accountState), whose = optStr("whose", max = 120), plan = optStr("plan", max = 80), endsAt = optAt("endsAt"), askedAt = optAt("askedAt"),
        says = optStr("says", max = 300), running = int("running", 0), folder = str("folder", max = 4096),
        shares = list("shares", 10) { obj { Shared(enumWord("part", V3.sharedPart), enumWord("how", V3.sharedHow), opt("leftOut")?.list(100) { str(max = 200) } ?: emptyList()) } },
        addedAt = optAt("addedAt"), latestUseAt = optAt("latestUseAt"), signingIn = opt("signingIn")?.readSigningIn(),
    )
}

internal fun Val.readRunsOnEntry(): RunsOnEntry = obj {
    RunsOnEntry(
        entryId = str("entryId", min = 1, max = 64), name = str("name", min = 1, max = 36), kind = enumWord("kind", V3.entryKind), serviceId = optStr("serviceId", max = 40),
        paid = str("paid", max = 300), forNew = bool("forNew"), state = enumWord("state", V3.entryState), says = optStr("says", max = 500), running = int("running", 0),
        notIsolated = obj("isolated") { if (flag("possible")) null else str("says", max = 300) },
    )
}

internal fun Val.readRunsOn(): RunsOn = obj { RunsOn(str("revision", min = 1, max = 64), req("entries").units(100) { readRunsOnEntry() }) }

internal fun Val.readService(): Service = obj {
    Service(
        serviceId = str("serviceId", min = 1, max = 40), name = str("name", min = 1, max = 40),
        addresses = list("addresses", 10) { obj { Service.Address(str("address", max = 2000), optStr("where", max = 40)) } },
        key = enumWord("key", V3.serviceKey), sees = str("sees", max = 300), paid = str("paid", max = 300), notes = list("notes", 10) { str(max = 300) },
    )
}

internal fun Val.readAccountsOfAgent(): AccountsOfAgent = obj {
    AccountsOfAgent(
        agent = enumWord("agent", V.agent),
        revision = str("revision", min = 1, max = 64),
        accounts = req("accounts").units(50) { readAgentAccount() },
        isolated = optObj("isolated") {
            IsolatedSignIn(
                enumWord("state", V3.signedIn), optStr("whose", max = 120), optStr("plan", max = 80), optAt("endsAt"), optAt("askedAt"), optStr("says", max = 300),
                opt("signingIn")?.readSigningIn(),
            )
        },
        cannotAdd = obj("canAdd") { if (flag("possible")) null else AccountsOfAgent.CannotAdd(enumWord("why", V3.cannotAdd), str("says", max = 300)) },
    )
}

/** Read back only by tests and fakes. */
private fun Val.readSignInPlace(): SignInPlace = obj {
    when (tag()) {
        "account" -> SignInPlace.Account(str("accountId", min = 1, max = 64))
        "isolated" -> SignInPlace.Isolated
        else -> fail(DecodeFailure.Kind.BadValue, loc, "a place to sign in this app never sends")
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Speech

internal fun Val.readSpeechStatus(): SpeechStatus = obj {
    SpeechStatus(
        state = req("state").obj {
            when (val k = tag()) {
                "ready" -> SpeechStatus.State.Ready(enumWord("by", V3.readyBy))
                "can_fetch" -> SpeechStatus.State.CanFetch(long("bytes", 1))
                "fetching" -> SpeechStatus.State.Fetching(long("got", 0), long("bytes", 1), enumWord("step", V3.fetchStep))
                "failed" -> SpeechStatus.State.Failed(enumWord("why", V3.fetchFailed), str("says", max = 500), at("at"), long("bytes", 1))
                "cannot" -> SpeechStatus.State.Cannot(enumWord("why", V3.cannotListen), str("says", max = 500))
                else -> { unknownKind("kind", k); SpeechStatus.State.Unrecognised(k) }
            }
        },
        languages = list("languages", 200) { str(max = 35) },
        ownBytes = optLong("ownBytes", 0),
        checkedAt = at("checkedAt"),
        credit = optStr("credit", max = 500),
    )
}

internal fun Val.readSpeechFrame(): SpeechFrame = obj {
    fun take() = str("takeId", min = 1, max = 64)
    when (val type = tag("type")) {
        "speech.start" -> { litInt("rate", 16_000); SpeechFrame.Start(take(), optStr("language", max = 35)) }
        "speech.stop" -> SpeechFrame.Stop(take(), bool("keep"))
        "speech.ready" -> SpeechFrame.Ready(take())
        "speech.words" -> SpeechFrame.Words(take(), int("n", 1), str("heard", max = 40_000), str("guess", max = 40_000))
        "speech.done" -> SpeechFrame.Done(take(), str("text", max = 40_000))
        "speech.failed" -> SpeechFrame.Failed(take(), enumWord("why", V3.takeFailed), str("says", max = 300))
        else -> { unknownKind("type", type); SpeechFrame.Unrecognised(type) }
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Events, answers and requests (called from Read2.kt)

/** `session.restart`: done, the model it moved to when it was on the standard one and that is another now, and the session it goes on as with another account. */
internal fun Val.readRestarted(): Done = obj {
    litTrue("done")
    Done(already = bool("already"), modelNow = opt("modelNow")?.readModelRef(), goesOnAs = optStr("sessionId", max = 128)?.let(::SessionId), handedOver = optBool("handedOver") ?: false)
}

/** null: not one of these either; the caller treats it as an event it doesn't know. */
internal fun Obj.readEventBody3(type: String, seq: Long): ServerEvent? = when (type) {
    "sealed_line_changed" -> SealedLineChanged(seq, req("line").readSealedLineState())
    "accounts_changed" -> AccountsChanged(seq, req("accounts").list(8) { readAccountsOfAgent() }, optStr("changedBy", max = 72))
    "runs_on_changed" -> RunsOnChanged(seq, req("runsOn").readRunsOn(), optStr("changedBy", max = 72))
    "speech_changed" -> SpeechChanged(seq, req("speech").readSpeechStatus())
    "isolated_choices_changed" -> IsolatedChoicesChanged(seq, req("choices").readIsolatedChoices(), optStr("changedBy", max = 72))
    "isolated_answers_changed" -> IsolatedAnswersChanged(seq, req("answers").list(8) { readOwnAnswers() }, optStr("changedBy", max = 72))
    else -> null
}

internal fun resultOf3(request: Request3<*>, v: Val): Any? = when (request) {
    is SetSealedLimit, is RemoveFromSealedLine, is DiscardSealedWork, is SetIsolatedNote -> v.readDone()
    is OpenSealedPatch -> v.obj { PatchTicket(str("ticket", min = 32, max = 128), str("name", max = 255), long("bytes", 1), str("sha256", min = 64, max = 64)) }
    is ReadSealedWork -> v.readSealedWork()
    is ReadSealedWorkDiff -> v.readDiffView()
    is BringSealedWork -> v.readBrought()
    is ReadBoard -> v.readBoard()
    is ReadToolCalls -> v.readToolCallsList()
    is ReadAwaited -> v.readAwaitedList()
    is CountAwaited, is StopToolCall, is GiveOwnAnswer, is TakeBackOwnAnswer -> v.readDone()
    is GiveMoreTime -> v.obj { MoreTime(at("endsAt"), int("moreMinutes", 0, 240)) }
    is ChangeIsolatedChoices -> v.readDone()
    is ReadPushProposal -> v.readPushProposal()
    is PushSealedWork -> v.readPushed()
    is ReadIsolatedRoom -> v.readIsolatedRoom()
    is SetIsolatedRoom, is GiveMoreRoom -> v.readDone()
    is ReadKeptRoom -> v.readKeptRoom()
    is DiscardKept -> v.obj { KeptDiscarded(long("freedBytes", 0), int("left", 0)) }
    is AddAccount -> v.obj { AddAccount.Result(str("accountId", min = 1, max = 64), str("attemptId", min = 1, max = 64)) }
    is SignInToAccount -> v.obj { SignInToAccount.Result(str("attemptId", min = 1, max = 64)) }
    is UseAccount -> v.obj { litTrue("done"); UseAccount.Result(bool("already"), int("running", 0)) }
    is StopAccountSignIn, is RenameAccount, is SetMainAccount, is RemoveAccount -> v.readDone()
    is ReadServices -> v.obj { list("services", 50) { readService() } }
    is UseEntry -> v.obj { litTrue("done"); UseEntry.Result(bool("already"), int("running", 0)) }
    is MoveTo -> v.obj { MoveTo.Result(SessionId(str("sessionId", max = 128)), optBool("handedOver") == true) }
    is CheckSpeech -> v.readSpeechStatus()
    is FetchSpeech, is StopFetchingSpeech, is RemoveSpeech -> v.readDone()
    is SpeechPass -> v.obj { SpeechPass.Result(str("pass", min = 32, max = 128), at("expiresAt")) }
}

/** null: not one of these; the caller fails as for any request it never sends. */
internal fun Obj.readRequest3(type: String, rid: RequestId, confirmed: List<String>): Request<*>? {
    fun sid() = SessionId(str("sessionId", max = 128))
    fun agent() = enumWord("agent", V.agent)
    fun account() = str("accountId", min = 1, max = 64)
    fun attempt() = str("attemptId", min = 1, max = 64)
    fun digest() = str("digest", min = 64, max = 64)
    return when (type) {
        "sealed.limit.set" -> SetSealedLimit(rid, req("limit").readSealedLimit(), confirmed)
        "sealed.line.remove" -> RemoveFromSealedLine(rid, str("waitId", min = 1, max = 64), confirmed)
        "sealed.patch.open" -> OpenSealedPatch(rid, sid(), confirmed)
        "sealed.work.read" -> ReadSealedWork(rid, sid(), confirmed)
        "sealed.work.diff" -> ReadSealedWorkDiff(rid, sid(), digest(), str("path", min = 1, max = 4096), optStr("commit", min = 40, max = 64), confirmed)
        "sealed.work.bring" -> BringSealedWork(rid, sid(), digest(), str("realMark", min = 1, max = 128), req("how").readBringHow(), confirmed)
        "sealed.work.discard" -> DiscardSealedWork(rid, sid(), confirmed)
        "sealed.more_time" -> GiveMoreTime(rid, sid(), at("endsAt"), optWord("via", V3.moreTimeVia), confirmed)
        "isolated_choices.change" -> ChangeIsolatedChoices(rid, str("basedOn", min = 1, max = 64), req("change").readChoicesChange(), confirmed)
        "sealed.work.proposal" -> ReadPushProposal(rid, sid(), confirmed)
        "sealed.work.push" -> PushSealedWork(
            rid, sid(), digest(), str("placeMark", min = 1, max = 128), str("branch", min = 1, max = 200),
            if (word("commits", V3.pushCommits) == "one") PushCommits.One else PushCommits.AsTheyAre,
            str("title", min = 1, max = 256), str("text", max = 60_000), list("leaveOut", 2000) { str(max = 4096) },
            optObj("pull") { PushSealedWork.Pull(str("base", min = 1, max = 255), bool("draft")) }, confirmed,
        )
        "isolated_room.read" -> ReadIsolatedRoom(rid, confirmed)
        "isolated_room.set" -> SetIsolatedRoom(rid, req("change").readRoomChange(), confirmed)
        "sealed.more_room" -> GiveMoreRoom(rid, SessionId(str("sessionId", max = 128)), req("disk").readRoomSize(), confirmed)
        "sealed.kept.read" -> ReadKeptRoom(rid, confirmed)
        "sealed.kept.discard" -> DiscardKept(rid, str("basedOn", min = 1, max = 64), req("what").readKeptDiscard(), confirmed)
        "isolated_note.set" -> SetIsolatedNote(rid, enumWord("note", V3.isolatedNote), optEnumWord("workflows", V3.isolatedWorkflows), confirmed)
        "session.board" -> ReadBoard(rid, sid(), confirmed)
        "session.tool_calls" -> ReadToolCalls(rid, sid(), confirmed)
        "session.awaited" -> ReadAwaited(rid, sid(), confirmed)
        "session.awaited.count" -> CountAwaited(rid, sid(), str("thingId", min = 1, max = 64), bool("counts"), bool("alike"), confirmed)
        "session.tool_call.stop" -> StopToolCall(rid, sid(), str("callId", min = 1, max = 64), confirmed)
        "isolated_answers.give" -> GiveOwnAnswer(rid, agent(), enumWord("question", V3.ownQuestion), digest(), optStr("choice", min = 1, max = 40), confirmed)
        "isolated_answers.take_back" -> TakeBackOwnAnswer(rid, agent(), req("what").readTakeBack(), confirmed)
        "accounts.add" -> AddAccount(rid, agent(), str("name", min = 1, max = 36), list("shares", 10) { enumWord(V3.sharedPart) }, confirmed)
        "accounts.signin" -> SignInToAccount(rid, agent(), req("where").readSignInPlace(), confirmed)
        "accounts.signin.stop" -> StopAccountSignIn(rid, attempt(), confirmed)
        "accounts.use" -> UseAccount(rid, agent(), account(), str("basedOn", min = 1, max = 64), confirmed)
        "accounts.rename" -> RenameAccount(rid, agent(), account(), str("name", min = 1, max = 36), confirmed)
        "accounts.set_main" -> SetMainAccount(rid, agent(), account(), confirmed)
        "accounts.remove" -> RemoveAccount(rid, agent(), account(), confirmed)
        "runs_on.services" -> ReadServices(rid, confirmed)
        "runs_on.use" -> UseEntry(rid, str("entryId", min = 1, max = 64), str("basedOn", min = 1, max = 64), confirmed)
        "session.move_to" -> MoveTo(rid, sid(), str("runsOn", min = 1, max = 64), optObj("trust") { StartSession.Trust(str("questionId"), str("digest", min = 64, max = 64)) }, confirmed)
        "speech.check" -> CheckSpeech(rid, confirmed)
        "speech.fetch" -> FetchSpeech(rid, long("bytes", 1), confirmed)
        "speech.fetch.stop" -> StopFetchingSpeech(rid, confirmed)
        "speech.remove" -> RemoveSpeech(rid, confirmed)
        "speech.pass" -> SpeechPass(rid, confirmed)
        else -> null
    }
}
