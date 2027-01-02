/** Readers for the shared building blocks (`ts/common.ts`). */
package nebrio.model.wire

import nebrio.model.common.AskSettlement
import nebrio.model.common.AtStake
import nebrio.model.common.Confirmation
import nebrio.model.common.Done
import nebrio.model.common.WontOpen
import nebrio.model.common.Money
import nebrio.model.common.Refusal
import nebrio.model.common.SessionId
import nebrio.model.common.SessionMove
import nebrio.model.common.ShortText
import nebrio.model.common.TerminalWords
import nebrio.model.common.TrustQuestion

internal fun Val.readShortText(): ShortText = obj {
    ShortText(text = str("text"), cut = bool("cut"), covered = bool("covered"), cleaned = bool("cleaned"))
}

internal fun Val.readMoney(): Money = obj { Money(long("microUsd")) }

internal fun Val.readAskSettlement(): AskSettlement = obj {
    AskSettlement(
        outcome = enumWord("outcome", V.settledOutcome),
        by = enumWord("by", V.settledBy),
        deviceName = optStr("deviceName", max = 72),
        at = at("at"),
    )
}

internal fun Val.readSessionMove(): SessionMove = obj {
    SessionMove(to = SessionId(str("to")), how = enumWord("how", V.moveHow), old = enumWord("old", V.moveOld), at = at("at"))
}

internal fun Val.readAtStake(): AtStake = obj {
    AtStake(
        optInt("uncommittedFiles", 0), optInt("unpushedCommits", 0), optBool("noRepository") ?: false,
        list("pushesTo", 5) { str(max = 200) }, list("signedIn", 20) { str(max = 40) },
        list("notKnown", 4) { enumWord(V.stakeNotKnown) }, list("safer", 4) { enumWord(V.safer) },
    )
}

internal fun Val.readConfirmation(): Confirmation = obj {
    val kindRaw = req("kind").word(V.confirmationKind)
    Confirmation(
        id = str("id", max = 128),
        kind = V.confirmationKind.of(kindRaw) ?: Confirmation.Kind.Unknown,
        kindRaw = kindRaw,
        says = str("says"),
        command = optStr("command"),
        warning = optStr("warning"),
        atStake = opt("atStake")?.readAtStake(),
        expiresAt = at("expiresAt"),
    )
}

internal fun Val.readTrustQuestion(): TrustQuestion = obj {
    TrustQuestion(id = str("id"), folder = str("folder"), words = str("words"), digest = str("digest"), sessionId = optStr("sessionId")?.let(::SessionId))
}

internal fun Val.readTerminalWords(): TerminalWords = obj { TerminalWords(text = str("text"), digest = str("digest")) }

internal fun Val.readWontOpen(): WontOpen = obj {
    WontOpen(
        why = enumWord("why", V.fileWhy),
        allowIn = optEnumWord("allowIn", V.allowIn),
        size = optLong("size", 0),
        limit = optLong("limit", 0),
        keptDays = optInt("keptDays", 0),
    )
}

internal fun Val.readRefusal(): Refusal = obj {
    val causeRaw = req("cause").word(V.cause)
    Refusal(
        cause = V.cause.of(causeRaw) ?: Refusal.Cause.Unknown,
        causeRaw = causeRaw,
        says = str("says", max = 2000),
        retry = enumWord("retry", V.retry),
        retryAfterSeconds = optInt("retryAfterSeconds", 0),
        limit = optLong("limit", 0),
        limitUnit = optWord("limitUnit", V.limitUnit),
        size = optLong("size", 0),
        update = optEnumWord("update", V.updateSide),
        settled = opt("settled")?.readAskSettlement(),
        moved = opt("moved")?.readSessionMove(),
        confirmation = opt("confirmation")?.readConfirmation(),
        trust = opt("trust")?.readTrustQuestion(),
        terminalWords = opt("terminalWords")?.readTerminalWords(),
        howAtTerminal = optStr("howAtTerminal"),
        file = opt("file")?.readWontOpen(),
        field = optStr("field", max = 80),
        wouldAsk = optWord("wouldAsk", V2.wouldAsk),
        realFolder = optObj("realFolder") { Refusal.RealFolder(enumWord("state", V3.realChanged), list("files", 20) { str(max = 4096) }) },
    )
}

internal fun Val.readDone(): Done = obj {
    litTrue("done")
    Done(already = bool("already"))
}
