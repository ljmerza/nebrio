/** Writing the requests of Frames3.kt (called from `writeRequest2`, Writing2.kt) and the speech channel's frames. */
package nebrio.model.wire

import nebrio.model.accounts.SharedPart
import nebrio.model.accounts.SignInPlace
import nebrio.model.common.AgentKind
import nebrio.model.sealed.BringHow
import nebrio.model.sealed.ChoicesChange
import nebrio.model.sealed.IsolatedNote
import nebrio.model.sealed.IsolatedWorkflows
import nebrio.model.sealed.KeptDiscard
import nebrio.model.sealed.OwnQuestion
import nebrio.model.sealed.PresetWhat
import nebrio.model.sealed.RoomChange
import nebrio.model.sealed.RoomSize
import nebrio.model.sealed.SealedFinish
import nebrio.model.sealed.SealedImage
import nebrio.model.sealed.SealedLess
import nebrio.model.sealed.SealedLimit
import nebrio.model.sealed.SealedStartMore
import nebrio.model.sealed.Withdraw
import nebrio.model.speech.SpeechFrame

private fun agent3(a: AgentKind): String {
    if (a == AgentKind.Unknown) throw WireWriteException("a request can't name an agent only a newer server knows")
    return a.wire
}

private fun questionWord(q: OwnQuestion): String {
    if (q == OwnQuestion.Unknown) throw WireWriteException("a question only a newer server knows can't be answered here")
    return q.wire
}

private fun JsonOut.limit(l: SealedLimit) = objField("limit") {
    when (l) {
        is SealedLimit.UpTo -> { str("kind", "up_to"); num("count", l.count) }
        SealedLimit.NoLimit -> str("kind", "no_limit")
        is SealedLimit.Unrecognised -> throw WireWriteException("a limit of a kind only a newer server knows can't be sent")
    }
}

private fun JsonOut.roomSize(s: RoomSize) = when (s) {
    is RoomSize.UpTo -> { str("kind", "up_to"); num("gb", s.gb) }
    RoomSize.NoLimit -> str("kind", "no_limit")
    is RoomSize.Unrecognised -> throw WireWriteException("a size of a kind only a newer server knows can't be sent")
}

/** After `network` in a start's `sealed` (Writing.kt, Writing2.kt). A start is said in one way only: anything else isn't sent. */
internal fun JsonOut.sealedLess(network: String, less: SealedLess?) {
    if ((network == SealedLess.NetworkWord) != (less != null)) throw WireWriteException("network \"less\" and what is left go together")
    if (less == null) return
    if (less.network == SealedLess.Network.Unknown || less.clean == SealedLess.Clean.Unknown) throw WireWriteException("a choice only a newer server knows can't be sent")
    if (!less.takesSomethingAway) throw WireWriteException("a start that takes nothing away is sent as an ordinary one")
    if ((less.network == SealedLess.Network.Places) != (less.places != null)) throw WireWriteException("network \"places\" and the places go together")
    if (less.places != null && less.places.lists.isEmpty() && less.places.names.isEmpty()) throw WireWriteException("a start held to places names at least one")
    objField("less") {
        str("network", less.network.wire); str("clean", less.clean.wire)
        less.places?.let { p -> objField("places") { strings("lists", p.lists); strings("names", p.names) } }
        less.tools?.let { strings("tools", it) }
    }
}

private fun JsonOut.finish(f: SealedFinish) = objField("finish") {
    when (f) {
        is SealedFinish.After -> { str("kind", "after"); num("minutes", f.minutes) }
        SealedFinish.Never -> str("kind", "never")
        is SealedFinish.Unrecognised -> throw WireWriteException("an end of a kind only a newer server knows can't be sent")
    }
}

/** All but the disk: a named choice has none. */
private fun JsonOut.sealedStartCore(m: SealedStartMore?) {
    if (m == null) return
    m.minutes?.let { num("minutes", it) }
    m.finish?.let { finish(it) }
    opt("browser", m.browser)
    opt("presetId", m.presetId)
    m.image?.let { str("image", imageWord(it)) }
}

/** After [sealedLess] in a start's `sealed`. */
internal fun JsonOut.sealedStartMore(m: SealedStartMore?) {
    sealedStartCore(m)
    m?.disk?.let { objField("disk") { roomSize(it) } }
}

internal fun imageWord(i: SealedImage): String {
    if (i == SealedImage.Unknown) throw WireWriteException("an image only a newer server knows can't be asked for")
    return i.wire
}

private fun JsonOut.presetWhat(w: PresetWhat) = objField("what") {
    str("network", w.network); strings("readFolders", w.readFolders); if (w.onCopy) bool("onCopy", true); sealedLess(w.network, w.less)
    sealedStartCore(SealedStartMore(w.minutes, w.finish, w.browser, image = w.image))
}

private fun JsonOut.choicesChange(c: ChoicesChange) = objField("change") {
    when (c) {
        is ChoicesChange.PutPreset -> { str("kind", "put_preset"); str("presetId", c.presetId); str("name", c.name); opt("forFolder", c.forFolder); presetWhat(c.what); bool("agentsMay", c.agentsMay) }
        is ChoicesChange.RemovePreset -> { str("kind", "remove_preset"); str("presetId", c.presetId) }
        is ChoicesChange.PutList -> { str("kind", "put_list"); str("listId", c.listId); str("name", c.name); opt("forFolder", c.forFolder); strings("places", c.places); bool("agentsMay", c.agentsMay) }
        is ChoicesChange.RemoveList -> { str("kind", "remove_list"); str("listId", c.listId) }
        is ChoicesChange.AgentsMostMinutes -> { str("kind", "agents_most_minutes"); num("minutes", c.minutes) }
        is ChoicesChange.OldCopies -> { str("kind", "old_copies"); c.days?.let { num("days", it) } }
    }
}

private fun JsonOut.bringHow(h: BringHow) = objField("how") {
    when (h) {
        is BringHow.OnTop -> { str("kind", "on_top"); strings("leaveOut", h.leaveOut) }
        is BringHow.Branch -> { str("kind", "branch"); str("name", h.name) }
    }
}

internal fun JsonOut.writeRequest3(r: Request3<*>) {
    when (r) {
        is SetSealedLimit -> limit(r.limit)
        is RemoveFromSealedLine -> str("waitId", r.waitId)
        is OpenSealedPatch -> str("sessionId", r.sessionId.value)
        is ReadSealedWork -> str("sessionId", r.sessionId.value)
        is ReadSealedWorkDiff -> { str("sessionId", r.sessionId.value); str("digest", r.digest); str("path", r.path); opt("commit", r.commit) }
        is BringSealedWork -> { str("sessionId", r.sessionId.value); str("digest", r.digest); str("realMark", r.realMark); bringHow(r.how) }
        is DiscardSealedWork -> str("sessionId", r.sessionId.value)
        is GiveMoreTime -> { str("sessionId", r.sessionId.value); num("endsAt", r.endsAt); opt("via", r.via) }
        is ChangeIsolatedChoices -> { str("basedOn", r.basedOn); choicesChange(r.change) }
        is ReadPushProposal -> str("sessionId", r.sessionId.value)
        is PushSealedWork -> {
            str("sessionId", r.sessionId.value); str("digest", r.digest); str("placeMark", r.placeMark); str("branch", r.branch); str("commits", r.commits.wire)
            str("title", r.title); str("text", r.text); strings("leaveOut", r.leaveOut)
            r.pull?.let { p -> objField("pull") { str("base", p.base); bool("draft", p.draft) } }
        }
        is ReadKeptRoom, is ReadIsolatedRoom -> Unit
        is SetIsolatedRoom -> objField("change") {
            when (val c = r.change) {
                is RoomChange.Disk -> { str("kind", "disk"); objField("size") { roomSize(c.size) } }
                is RoomChange.Memory -> { str("kind", "memory"); objField("size") { roomSize(c.size) } }
            }
        }
        is GiveMoreRoom -> { str("sessionId", r.sessionId.value); objField("disk") { roomSize(r.disk) } }
        is DiscardKept -> {
            str("basedOn", r.basedOn)
            objField("what") {
                when (val w = r.what) {
                    is KeptDiscard.Copies -> { str("kind", "copies"); strings("sessionIds", w.sessionIds.map { it.value }) }
                    KeptDiscard.Packages -> str("kind", "packages")
                }
            }
        }
        is SetIsolatedNote -> {
            if (r.note == IsolatedNote.Unknown) throw WireWriteException("a note only a newer server knows can't be sent")
            if (r.workflows == IsolatedWorkflows.Unknown) throw WireWriteException("a word for workflows only a newer server knows can't be sent")
            str("note", r.note.wire)
            opt("workflows", r.workflows?.wire)
        }
        is ReadBoard -> str("sessionId", r.sessionId.value)
        is ReadToolCalls -> str("sessionId", r.sessionId.value)
        is ReadAwaited -> str("sessionId", r.sessionId.value)
        is CountAwaited -> { str("sessionId", r.sessionId.value); str("thingId", r.thingId); bool("counts", r.counts); bool("alike", r.alike) }
        is StopToolCall -> { str("sessionId", r.sessionId.value); str("callId", r.callId) }
        is GiveOwnAnswer -> { str("agent", agent3(r.agent)); str("question", questionWord(r.question)); str("digest", r.digest); opt("choice", r.choice) }
        is TakeBackOwnAnswer -> {
            str("agent", agent3(r.agent))
            objField("what") {
                when (val w = r.what) {
                    is Withdraw.Question -> { str("kind", "question"); str("question", questionWord(w.question)) }
                    is Withdraw.Folder -> { str("kind", "folder"); str("folder", w.folder) }
                    Withdraw.AllFolders -> str("kind", "all_folders")
                }
            }
        }
        is AddAccount -> {
            if (SharedPart.Unknown in r.shares) throw WireWriteException("a part only a newer server knows can't be sent")
            str("agent", agent3(r.agent)); str("name", r.name); strings("shares", r.shares.map { it.wire })
        }
        is SignInToAccount -> {
            str("agent", agent3(r.agent))
            objField("where") {
                when (val w = r.where) {
                    is SignInPlace.Account -> { str("kind", "account"); str("accountId", w.accountId) }
                    SignInPlace.Isolated -> str("kind", "isolated")
                }
            }
        }
        is StopAccountSignIn -> str("attemptId", r.attemptId)
        is UseAccount -> { str("agent", agent3(r.agent)); str("accountId", r.accountId); str("basedOn", r.basedOn) }
        is RenameAccount -> { str("agent", agent3(r.agent)); str("accountId", r.accountId); str("name", r.name) }
        is SetMainAccount -> { str("agent", agent3(r.agent)); str("accountId", r.accountId) }
        is RemoveAccount -> { str("agent", agent3(r.agent)); str("accountId", r.accountId) }
        is UseEntry -> { str("entryId", r.entryId); str("basedOn", r.basedOn) }
        is MoveTo -> { str("sessionId", r.sessionId.value); str("runsOn", r.runsOn); r.trust?.let { t -> objField("trust") { trustGiven(t) } } }
        is ReadServices, is CheckSpeech, is StopFetchingSpeech, is RemoveSpeech, is SpeechPass -> Unit
        is FetchSpeech -> num("bytes", r.bytes)
    }
}

/** `speech.start` and `speech.stop` (the server's are written too, for fakes). */
internal fun writeSpeech(f: SpeechFrame): String = JsonOut().apply {
    obj {
        when (f) {
            is SpeechFrame.Start -> { str("type", "speech.start"); str("takeId", f.takeId); num("rate", SpeechFrame.Rate); opt("language", f.language) }
            is SpeechFrame.Stop -> { str("type", "speech.stop"); str("takeId", f.takeId); bool("keep", f.keep) }
            is SpeechFrame.Ready -> { str("type", "speech.ready"); str("takeId", f.takeId) }
            is SpeechFrame.Words -> { str("type", "speech.words"); str("takeId", f.takeId); num("n", f.n); str("heard", f.heard); str("guess", f.guess) }
            is SpeechFrame.Done -> { str("type", "speech.done"); str("takeId", f.takeId); str("text", f.text) }
            is SpeechFrame.Failed -> { str("type", "speech.failed"); str("takeId", f.takeId); str("why", f.why.wire); str("says", f.says) }
            is SpeechFrame.Unrecognised -> throw WireWriteException("a frame of a type only a newer server knows can't be sent")
        }
    }
}.toString()
