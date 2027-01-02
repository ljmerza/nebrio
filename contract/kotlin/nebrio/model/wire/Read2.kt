/**
 * Readers for `ts/changes.ts`, `ts/schedules.ts`, `ts/sealed.ts`, and parts of `ts/setup.ts` and `ts/frames.ts`. Same tolerance as everywhere (Decoding.kt): unknown fields ignored, unknown
 * words → `Unknown`, unknown variants → `Unrecognised`.
 */
package nebrio.model.wire

import nebrio.model.common.Limits
import nebrio.model.changes.ChangePlace
import nebrio.model.changes.ChangesTarget
import nebrio.model.changes.ChangesView
import nebrio.model.changes.CommitItem
import nebrio.model.changes.DiffHunk
import nebrio.model.changes.DiffSide
import nebrio.model.changes.DiffView
import nebrio.model.changes.Incomplete
import nebrio.model.changes.PictureSide
import nebrio.model.changes.RepoFacts
import nebrio.model.changes.SessionFileChange
import nebrio.model.changes.UncommittedFile
import nebrio.model.common.DeviceId
import nebrio.model.common.MessageId
import nebrio.model.common.RequestId
import nebrio.model.common.SessionId
import nebrio.model.schedules.Schedule
import nebrio.model.schedules.ScheduleRun
import nebrio.model.schedules.ScheduleState
import nebrio.model.schedules.ScheduleWhat
import nebrio.model.schedules.ScheduleWhen
import nebrio.model.sealed.Finding
import nebrio.model.sealed.SealedLook
import nebrio.model.sealed.SealedStatus
import nebrio.model.sealed.StartedBy
import nebrio.model.setup.ToolInfo
import nebrio.model.setup.ToolServerDetails
import nebrio.model.setup.ToolServerForm
import nebrio.model.setup.ToolServerSignIn
import nebrio.model.updates.ReleaseNote
import nebrio.model.updates.ReleaseNotes

// ---------------------------------------------------------------------------------------------------------------------
// What changed

internal fun Val.readChangesTarget(): ChangesTarget = obj {
    when (val k = tag()) {
        "session" -> ChangesTarget.Session(SessionId(str("sessionId", max = 128)))
        "folder" -> ChangesTarget.Folder(str("folder", max = 4096))
        else -> { unknownKind("kind", k); ChangesTarget.Unrecognised(k) }
    }
}

internal fun Val.readRepoFacts(): RepoFacts = obj {
    val lines = optObj("uncommittedLines") { int("added", 0) to int("removed", 0) }
    RepoFacts(
        branch = optStr("branch", max = 255),
        head = str("head", max = 64),
        isMain = bool("isMain"),
        worktree = bool("worktree"),
        upstream = optObj("upstream") { RepoFacts.Upstream(str("name", max = 255), int("ahead", 0), int("behind", 0)) },
        uncommittedAdded = lines?.first,
        uncommittedRemoved = lines?.second,
    )
}

private fun Val.readSessionFileChange(): SessionFileChange = obj {
    SessionFileChange(
        str("path", max = 4096), enumWord("how", V2.changeHow), optStr("from", max = 4096), optInt("added", 0), optInt("removed", 0),
        bool("closed"), bool("certain"),
    )
}

private fun Val.readUncommittedFile(): UncommittedFile = obj {
    UncommittedFile(
        str("path", max = 4096), enumWord("how", V2.changeHow), optStr("from", max = 4096), optInt("added", 0), optInt("removed", 0),
        bool("binary"), bool("closed"),
    )
}

internal fun Val.readCommitItem(): CommitItem = obj {
    CommitItem(str("id", min = 40, max = 64), str("short", max = 16), req("firstLine").readShortText(), at("at"), int("files", 0), int("added", 0), int("removed", 0), opt("paths")?.list(100) { str(max = 4096) })
}

private fun Val.readChangePlace(): ChangePlace = obj {
    ChangePlace(
        folder = str("folder", max = 4096),
        access = enumWord("access", V2.placeAccess),
        repoKnown = has("repo"),
        repo = (optNullable("repo") as? Val)?.readRepoFacts(),
        whoChanged = opt("whoChanged")?.units(500) { readSessionFileChange() },
        bySessionTotal = optInt("bySessionTotal", 0),
        uncommitted = opt("uncommitted")?.units(2000) { readUncommittedFile() },
        uncommittedTotal = optInt("uncommittedTotal", 0),
        commits = opt("commits")?.units(200) { readCommitItem() },
        incomplete = optObj("incomplete") { Incomplete(enumWord("why", V2.incompleteWhy), str("says", max = 500), optInt("leftOut", 0)) },
    )
}

internal fun Val.readChangesView(): ChangesView = obj {
    ChangesView(req("target").readChangesTarget(), at("readAt"), list("places", 16) { readChangePlace() })
}

private fun Val.readPictureSide(): PictureSide = obj { PictureSide(str("ticket", min = 32, max = 128), str("mime", max = 100), long("size", 0)) }

internal fun Val.readDiffView(): DiffView = obj {
    fun path() = str("path", max = 4096)
    when (val k = tag()) {
        "text" -> DiffView.Text(
            enumWord("how", V2.changeHow), path(), optStr("from", max = 4096), bool("cut"), optInt("totalLines", 0),
            list("hunks", 1000) { obj { DiffHunk(int("oldStart", 0), int("newStart", 0), list("lines", 5000) { str() }) } },
            int("added", 0), int("removed", 0),
        )
        "picture" -> DiffView.Picture(path(), enumWord("how", V2.changeHow), opt("before")?.readPictureSide(), opt("after")?.readPictureSide())
        "binary" -> DiffView.Binary(path(), enumWord("how", V2.changeHow), optStr("mime", max = 100), optLong("sizeBefore", 0), optLong("sizeAfter", 0))
        "closed" -> DiffView.Closed(path(), enumWord("how", V2.changeHow), enumWord("why", V.fileWhy))
        "too_big" -> DiffView.OverLimit(path(), enumWord("how", V2.changeHow), optLong("sizeBefore", 0), optLong("sizeAfter", 0), long("limit", 0))
        "unchanged" -> DiffView.Unchanged(path())
        else -> {
            val path = (json["path"] as? JsonString)?.value ?: ""
            unknownKind("kind", k)
            DiffView.Unrecognised(k, path)
        }
    }
}

private fun Val.readDiffSide(): DiffSide = obj {
    when (tag()) {
        "session" -> DiffSide.Session
        "uncommitted" -> DiffSide.Uncommitted
        "commit" -> DiffSide.Commit(str("commit", min = 40, max = 64))
        else -> fail(DecodeFailure.Kind.BadValue, loc, "a side of a kind this app never sends")
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Later

private fun Obj.time() = str("time", min = 5, max = 5)

internal fun Val.readScheduleWhen(): ScheduleWhen = obj {
    when (val k = tag()) {
        "at" -> ScheduleWhen.AtTime(at("at"))
        "limit_lifts" -> ScheduleWhen.LimitLifts(enumWord("agent", V.agent))
        "daily" -> ScheduleWhen.Daily(time())
        "weekdays" -> ScheduleWhen.Weekdays(time())
        "days" -> ScheduleWhen.Days(list("days", 7) { int(1, 7) }, time())
        else -> { unknownKind("kind", k); ScheduleWhen.Unrecognised(k) }
    }
}

internal fun Val.readScheduleWhat(): ScheduleWhat = obj {
    when (val k = tag()) {
        "message" -> ScheduleWhat.Message(SessionId(str("sessionId", max = 128)), str("text", min = 1, max = 100_000), list("attachments", Limits.ATTACHMENTS) { readAttachmentRef() })
        "start" -> {
            val first = obj("firstMessage") { str("text", min = 1, max = 100_000) to list("attachments", Limits.ATTACHMENTS) { readAttachmentRef() } }
            val before = ctx.notKnown()
            val sealed = optObj("sealed") {
                ScheduleWhat.Start.Sealed(word("network", V.sealedNet), list("readFolders", 8) { str() }, opt("writeFolders")?.list(4) { str() } ?: emptyList(), optBool("onCopy") ?: false, opt("less")?.readSealedLess(), readSealedStartMore())
            }?.let { if (ctx.notKnown() > before) it.copy(notAllKnown = true) else it }
            ScheduleWhat.Start(
                folder = str("folder", max = 4096),
                agent = enumWord("agent", V.agent),
                caution = enumWord("caution", V.caution),
                providerId = optStr("providerId", max = 64),
                model = optStr("model", max = 200),
                effort = optStr("effort", max = 20),
                firstText = first.first,
                firstAttachments = first.second,
                sealed = sealed,
                runsOn = optStr("runsOn", min = 1, max = 64),
            )
        }
        else -> { unknownKind("kind", k); ScheduleWhat.Unrecognised(k) }
    }
}

internal fun Val.readScheduleRun(): ScheduleRun = obj {
    ScheduleRun(at("at"), enumWord("result", V2.runResult), optStr("says", max = 500), optStr("sessionId", max = 128)?.let(::SessionId), optStr("messageId", max = 64)?.let(::MessageId))
}

private fun Val.readScheduleState(): ScheduleState = obj {
    when (val k = tag()) {
        "waiting" -> ScheduleState.Waiting
        "due" -> ScheduleState.Due(at("since"), enumWord("waitingFor", V2.dueFor))
        "stopped" -> ScheduleState.Stopped(enumWord("why", V2.stoppedWhy), at("at"), str("says", max = 500))
        "ended" -> ScheduleState.Ended(enumWord("why", V2.endedWhy), at("at"), str("says", max = 500))
        else -> { unknownKind("kind", k); ScheduleState.Unrecognised(k) }
    }
}

internal fun Val.readSchedule(): Schedule = obj {
    val setBy = obj("setBy") { DeviceId(str("deviceId", max = 64)) to str("deviceName", max = 72) }
    Schedule(
        id = str("id", max = 64),
        revision = str("revision", max = 64),
        what = req("what").readScheduleWhat(),
        `when` = req("when").readScheduleWhen(),
        paused = bool("paused"),
        nextAt = optAt("nextAt"),
        state = req("state").readScheduleState(),
        last = opt("last")?.readScheduleRun(),
        failuresInRow = int("failuresInRow", 0),
        setByDeviceId = setBy.first,
        setByDeviceName = setBy.second,
        setAt = at("setAt"),
    )
}

// ---------------------------------------------------------------------------------------------------------------------
// Sealed

internal fun Val.readSealedStatus(): SealedStatus = obj {
    SealedStatus(
        container = obj("container") { SealedStatus.Container(enumWord("state", V2.containerState), optStr("version", max = 40), str("says", max = 500), optAt("since")) },
        signIn = obj("signIn") { SealedStatus.SignIn(enumWord("state", V2.tokenState), optAt("endsAt")) },
        canStart = bool("canStart"),
        checkedAt = at("checkedAt"),
        images = list("images", 10) {
            obj {
                SealedStatus.OfTwo(
                    enumWord("image", V3.sealedImage),
                    SealedStatus.Image(
                        enumWord("state", V2.imageState), optAt("builtAt"),
                        optObj("progress") { SealedStatus.Image.Progress(int("step", 0), int("of", 1), str("says", max = 200)) }, optStr("says", max = 500),
                    ),
                    optLong("bytes", 0), opt("tools")?.list(60) { str(min = 1, max = 40) } ?: emptyList(),
                )
            }
        },
    )
}

private fun Val.readFinding(): Finding = obj {
    Finding(enumWord("kind", V2.findingKind), str("path", max = 4096), str("says", max = 300), optStr("fileId", max = 64))
}

internal fun Val.readSealedLook(): SealedLook = obj {
    when (val k = tag()) {
        "looking" -> SealedLook.Looking(at("since"))
        "found" -> SealedLook.Found(list("findings", 500) { readFinding() }, at("at"))
        "nothing_found" -> SealedLook.NothingFound(at("at"))
        "incomplete" -> SealedLook.Incomplete(enumWord("why", V2.lookWhy), list("findings", 500) { readFinding() }, at("at"))
        else -> { unknownKind("kind", k); SealedLook.Unrecognised(k) }
    }
}

internal fun Val.readStartedBy(): StartedBy = obj {
    when (val k = tag()) {
        "device" -> StartedBy.Device(DeviceId(str("deviceId", max = 64)), str("deviceName", max = 72))
        "computer" -> StartedBy.Computer
        "session" -> StartedBy.Session(SessionId(str("sessionId", max = 128)))
        "schedule" -> StartedBy.Schedule(str("scheduleId", max = 64))
        else -> { unknownKind("kind", k); StartedBy.Unrecognised(k) }
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Setup

/** Read back only by tests and fakes: an app sends forms, never receives them. */
internal fun Val.readToolServerForm(): ToolServerForm = obj {
    fun Obj.pairs(name: String, max: Int) = list(name, max) { obj { str("name", min = 1, max = 200) to str("value", max = 10000) } }
    when (tag()) {
        "address" -> ToolServerForm.Address(str("url", min = 1, max = 2000), word("transport", V2.transport), pairs("headers", 50))
        "command" -> ToolServerForm.Command(str("command", min = 1, max = 1000), list("args", 100) { str(max = 2000) }, pairs("env", 100))
        else -> fail(DecodeFailure.Kind.BadValue, loc, "a form of a kind this app never sends")
    }
}

private fun Val.readToolInfo(): ToolInfo = obj {
    ToolInfo(str("name", max = 200), opt("description")?.readShortText(), optStr("takes", max = 500), optBool("readOnly"), optBool("destructive"))
}

internal fun Val.readToolServerDetails(): ToolServerDetails = obj {
    if (flag("known")) ToolServerDetails.Known(
        name = str("name"),
        state = word("state", V.setupToolState),
        learntIn = str("learntIn", max = 128),
        readAt = at("readAt"),
        tools = list("tools", 500) { readToolInfo() },
        prompts = list("prompts", 200) { obj { ToolServerDetails.Known.Prompt(str("name", max = 200), opt("description")?.readShortText()) } },
        resources = list("resources", 500) {
            obj { ToolServerDetails.Known.Resource(str("name", max = 200), optStr("uri", max = 2000), opt("description")?.readShortText()) }
        },
        instructions = opt("instructions")?.readShortText(),
    ) else ToolServerDetails.NotKnown(str("name"), word("why", V2.detailsWhy))
}

internal fun Val.readToolServerSignIn(): ToolServerSignIn = obj {
    ToolServerSignIn(
        attemptId = str("attemptId", max = 64),
        agent = enumWord("agent", V.agent),
        name = str("name", max = 200),
        startedAt = at("startedAt"),
        endsAt = at("endsAt"),
        step = req("step").obj {
            when (val k = tag()) {
                "starting" -> ToolServerSignIn.Step.Starting
                "open_page" -> ToolServerSignIn.Step.OpenPage(str("url", max = 4000), optStr("catchPrefix", max = 200))
                "checking" -> ToolServerSignIn.Step.Checking
                "done" -> ToolServerSignIn.Step.Done(at("at"))
                "failed" -> ToolServerSignIn.Step.Failed(word("why", V2.signInFailedWhy), optStr("says", max = 500))
                else -> { unknownKind("kind", k); ToolServerSignIn.Step.Unrecognised(k) }
            }
        },
    )
}

private fun Val.readReleaseNotes(): ReleaseNotes = obj {
    ReleaseNotes(
        list("notes", 20) { obj { ReleaseNote(str("version", max = 40), optAt("at"), str("markdown", max = 20_000), bool("cut")) } },
        at("readAt"),
        optStr("unavailable", max = 500),
    )
}

// ---------------------------------------------------------------------------------------------------------------------
// Events, answers and requests (called from ReadEvents.kt, ReadAnswers.kt, ReadRequests.kt)

/** null: not one of these either; the caller treats it as an event it doesn't know. */
internal fun Obj.readEventBody2(type: String, seq: Long): ServerEvent? = when (type) {
    "changes_changed" -> ChangesChanged(seq, req("target").readChangesTarget(), req("view").readChangesView())
    "schedules_changed" -> SchedulesChanged(seq, req("schedules").units(200) { readSchedule() }, optInt("lost", 0))
    "sealed_status_changed" -> SealedStatusChanged(seq, req("status").readSealedStatus())
    "toolserver_signin_changed" -> ToolServerSignInChanged(seq, nullable("signIn")?.readToolServerSignIn())
    "companions_changed" -> CompanionsChanged(seq, list("companions", 8) { readCompanionStatus() })
    else -> readEventBody3(type, seq) // Read3.kt
}

internal fun resultOf2(request: Request2<*>, v: Val): Any? = when (request) {
    is FollowChanges -> v.readChangesView()
    is UnfollowChanges -> v.readDone()
    is ReadDiff -> v.readDiffView()
    is PutSchedule -> v.obj { PutSchedule.Result(req("schedule").readSchedule()) }
    is PauseSchedule, is RemoveSchedule -> v.readDone()
    is RunScheduleNow -> v.obj { RunScheduleNow.Result(req("run").readScheduleRun()) }
    is ReadSealedStatus -> v.readSealedStatus()
    is BuildSealedImage -> v.readDone()
    is ReadToolServerDetails -> v.readToolServerDetails()
    is StartToolServerSignIn, is FinishToolServerSignIn -> v.readToolServerSignIn()
    is CancelToolServerSignIn, is SwitchSessionToolServer -> v.readDone()
    is SwitchAgentUpkeep, is SwitchOwnUpdater -> v.readDone()
    is ReadReleaseNotes -> v.readReleaseNotes()
    is Request3<*> -> resultOf3(request, v) // Read3.kt
}

/** null: not one of these; the caller fails as for any request it never sends. */
internal fun Obj.readRequest2(type: String, rid: RequestId, confirmed: List<String>): Request<*>? {
    fun sid() = SessionId(str("sessionId", max = 128))
    return when (type) {
        "changes.follow" -> FollowChanges(rid, req("target").readChangesTarget(), confirmed)
        "changes.unfollow" -> UnfollowChanges(rid, req("target").readChangesTarget(), confirmed)
        "changes.diff" -> ReadDiff(rid, req("target").readChangesTarget(), str("folder", max = 4096), str("path", max = 4096), req("side").readDiffSide(), confirmed)
        "schedule.put" -> PutSchedule(
            rid, str("scheduleId", min = 8, max = 64), req("what").readScheduleWhat(), req("when").readScheduleWhen(),
            optStr("basedOn", max = 64), optBool("paused"), confirmed,
        )
        "schedule.pause" -> PauseSchedule(rid, str("scheduleId", max = 64), bool("paused"), confirmed)
        "schedule.remove" -> RemoveSchedule(rid, str("scheduleId", max = 64), confirmed)
        "schedule.run_now" -> RunScheduleNow(rid, str("scheduleId", max = 64), confirmed)
        "sealed.status" -> ReadSealedStatus(rid, bool("refresh"), confirmed)
        "sealed.image.build" -> BuildSealedImage(rid, confirmed, optEnumWord("image", V3.sealedImage))
        "toolserver.details" -> ReadToolServerDetails(rid, enumWord("agent", V.agent), str("name", max = 200), optStr("folder"), optStr("sessionId", max = 128)?.let(::SessionId), confirmed)
        "toolserver.signin.start" -> StartToolServerSignIn(rid, enumWord("agent", V.agent), str("name", max = 200), optStr("folder"), confirmed)
        "toolserver.signin.finish" -> FinishToolServerSignIn(rid, str("attemptId", max = 64), str("address", min = 1, max = 8000), confirmed)
        "toolserver.signin.cancel" -> CancelToolServerSignIn(rid, str("attemptId", max = 64), confirmed)
        "session.tool_server.switch" -> SwitchSessionToolServer(rid, sid(), str("name", max = 200), bool("on"), bool("keepForNewSessions"), confirmed)
        "agent.update.switch" -> SwitchAgentUpkeep(rid, enumWord("agent", V.keptCurrent), bool("on"), confirmed)
        "agent.update.own" -> SwitchOwnUpdater(rid, enumWord("agent", V.keptCurrent), bool("on"), confirmed)
        "release.notes" -> ReadReleaseNotes(rid, word("of", V2.notesOf), optStr("since", max = 40), confirmed)
        else -> readRequest3(type, rid, confirmed) // Read3.kt
    }
}
