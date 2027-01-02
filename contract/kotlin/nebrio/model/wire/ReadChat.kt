/** Readers for conversations (`ts/chat.ts`). Built for long chats: one pass, no copies of the text. */
package nebrio.model.wire

import nebrio.model.common.Limits
import nebrio.model.chat.ChatCursor
import nebrio.model.chat.ChatEntry
import nebrio.model.chat.ConversationRef
import nebrio.model.chat.FileChange
import nebrio.model.chat.Output
import nebrio.model.common.EntryId
import nebrio.model.common.HelperId
import nebrio.model.common.MessageId
import nebrio.model.common.SessionId
import nebrio.model.wire.ServerEvent.ChatUpdate.Append

internal fun Val.readConversationRef(): ConversationRef = obj {
    ConversationRef(SessionId(str("sessionId", max = 128)), optStr("helperId", max = 128)?.let(::HelperId))
}

internal fun Val.readOutput(): Output = obj { Output(str("text"), bool("cutAtStart"), optLong("totalChars", 0)) }

internal fun Val.readFileChange(): FileChange = obj {
    FileChange(
        path = str("path"),
        cut = bool("cut"),
        hunks = list("hunks", 500) { obj { FileChange.Hunk(str("header"), list("lines", 2000) { str() }) } },
        added = int("added", 0),
        removed = int("removed", 0),
    )
}

/**
 * Reads one line of the chat. First `id` and `order`, which all have: with them even a kind of a newer server keeps its
 * place and can be replaced, as [ChatEntry.Unrecognised], which the chat doesn't draw.
 */
internal fun Val.readChatEntry(): ChatEntry = obj {
    val k = tag()
    val id = EntryId(str("id", max = 200))
    val order = long("order", 0)
    val stamp = optAt("at")
    when (k) {
        "ask" -> ChatEntry.AskRecord(
            id, order, stamp,
            askId = str("askId"),
            askKind = word("askKind", V.askKind),
            short = req("short").readShortText(),
            settled = opt("settled")?.readAskSettlement(),
            stillOpen = bool("stillOpen"),
        )
        "chart" -> ChatEntry.Chart(id, order, stamp, spec = req("spec").jsonText(), fallback = str("fallback"))
        "command" -> ChatEntry.Command(id, order, stamp, name = str("name"), args = optStr("args"), output = opt("output")?.readOutput())
        "event" -> ChatEntry.Event(
            id, order, stamp,
            what = word("what", V.eventWhat),
            by = optWord("by", V.eventBy),
            says = optStr("says", max = 2000),
        )
        "helper" -> ChatEntry.Helper(
            id, order, stamp,
            helperId = HelperId(str("helperId")),
            purpose = req("purpose").readShortText(),
            state = word("state", V.helperEntryState),
            startedAt = optAt("startedAt"),
            endedAt = optAt("endedAt"),
            report = opt("report")?.readShortText(),
            turnedInto = opt("turnedInto")?.readTurnedInto(),
            helperType = optStr("helperType", max = 120),
            tokens = optLong("tokens", 0),
            toolUses = optLong("toolUses", 0),
        )
        "person" -> ChatEntry.Person(
            id, order, stamp,
            text = str("text"),
            attachments = list("attachments", Limits.ATTACHMENTS) { readAttachmentRef() },
            messageId = optStr("messageId", max = 64)?.let(::MessageId),
            from = word("from", V.personFrom),
            dictated = optBool("dictated"),
        )
        "reply" -> ChatEntry.Reply(id, order, stamp, markdown = str("markdown"), writing = bool("writing"))
        "shell" -> ChatEntry.Shell(id, order, stamp, line = str("line"), output = opt("output")?.readOutput())
        "thinking" -> ChatEntry.Thinking(id, order, stamp, seconds = optInt("seconds", 0))
        "tool" -> {
            val read = optObj("read") { optLong("lines", 0) to optLong("bytes", 0) }
            ChatEntry.Tool(
                id, order, stamp,
                change = opt("change")?.readFileChange(),
                exitCode = optInt("exitCode"),
                failure = opt("failure")?.readShortText(),
                helperId = optStr("helperId")?.let(::HelperId),
                output = opt("output")?.readOutput(),
                path = optStr("path", max = 4096),
                readBytes = read?.second,
                readLines = read?.first,
                seconds = optInt("seconds", 0),
                state = enumWord("state", V.stepState),
                summary = req("summary").readShortText(),
                tool = str("tool"),
                work = enumWord("work", V.workKind),
            )
        }
        "turn_end" -> {
            val cost = optObj("cost") { req("amount").readMoney() to bool("saidByAgent") }
            ChatEntry.TurnOver(id, order, stamp, seconds = optInt("seconds", 0), cost = cost?.first, costSaidByAgent = cost?.second)
        }
        "workflow" -> ChatEntry.Workflow(
            id, order, stamp,
            runId = str("runId"), name = str("name", max = Limits.WORKFLOW_NAME), stage = str("stage", max = 120),
            running = int("running", 0), done = int("done", 0), failed = int("failed", 0),
        )
        else -> { unknownKind("kind", k); ChatEntry.Unrecognised(id, order, stamp, k) }
    }
}

/**
 * An entry of a known kind that can't be read whole is kept as [ChatEntry.Unrecognised] under its id and order (left
 * out, like an unknown kind), so one bad entry doesn't cost the whole page and merging by id stays right.
 */
internal fun Val.readChatEntryFallback(): ChatEntry = obj {
    val k = tag()
    val e = ChatEntry.Unrecognised(EntryId(str("id", max = 200)), long("order", 0), optAt("at"), k)
    ignoreRest()
    e
}

internal fun Val.readChatEntries(max: Int): List<ChatEntry> = units(max, fallback = { readChatEntryFallback() }) { readChatEntry() }

internal fun Val.readAppend(): Append = obj { Append(EntryId(str("id", max = 200)), int("from", 0), str("text")) }

internal fun Val.readChatCursor(): ChatCursor = obj { ChatCursor(str("epoch", max = 64), long("revision", 0), long("lastOrder", 0)) }
