/** Readers for accounts, allowance, providers, sign-in, models, use, reports and health (`ts/accounts.ts`). */
package nebrio.model.wire

import nebrio.model.common.Limits
import nebrio.model.accounts.AccountStanding
import nebrio.model.accounts.AccountHindrance
import nebrio.model.accounts.ActivityReport
import nebrio.model.accounts.AgentOnServer
import nebrio.model.accounts.AgentUpdateState
import nebrio.model.accounts.Allowance
import nebrio.model.accounts.AllowanceWindow
import nebrio.model.accounts.CodeOutcome
import nebrio.model.accounts.CompanionStatus
import nebrio.model.accounts.Credit
import nebrio.model.accounts.HealthReport
import nebrio.model.accounts.KeyCheck
import nebrio.model.accounts.ModelChoice
import nebrio.model.accounts.ModelsToPick
import nebrio.model.accounts.ModelOut
import nebrio.model.accounts.ModelRef
import nebrio.model.accounts.PerModel
import nebrio.model.accounts.ModelAllowance
import nebrio.model.accounts.Provider
import nebrio.model.accounts.ProviderPicks
import nebrio.model.accounts.ProviderHindrance
import nebrio.model.accounts.SessionUse
import nebrio.model.accounts.SignIn
import nebrio.model.common.AttemptId
import nebrio.model.common.ProviderId

internal fun Val.readModelRef(): ModelRef = obj { ModelRef(id = str("id", max = 200), label = str("label", max = 120)) }

internal fun Val.readAccountHindrance(): AccountHindrance = obj {
    when (val k = tag()) {
        "sign_in" -> AccountHindrance.SignIn(enumWord("why", V.signInWhy), optBool("planMayBeOver") ?: false)
        "held" -> AccountHindrance.Held(enumWord("by", V.heldBy), optStr("page", max = 2000))
        "pay" -> AccountHindrance.Pay(enumWord("errand", V.payErrand), optStr("page", max = 2000))
        "wait" -> AccountHindrance.Wait(enumWord("window", V.waitWindow), optAt("endsAt"))
        "other" -> AccountHindrance.Other
        else -> { unknownKind("kind", k); AccountHindrance.Unrecognised(k) }
    }
}

internal fun Val.readAccountStanding(): AccountStanding = obj {
    when (val s = tag("state")) {
        "unknown" -> AccountStanding.Unknown
        "fine" -> AccountStanding.Fine(
            viaPlan = word("via", V.fineVia) == "plan",
            plan = optStr("plan", max = 80),
            paidExtra = optObj("paidExtra") { AccountStanding.Fine.PaidExtra(optAt("until")) },
        )
        "stopped" -> AccountStanding.Stopped(
            trouble = req("trouble").readAccountHindrance(),
            since = at("since"),
            occurrence = str("occurrence", max = 128),
            says = optStr("says", max = 500),
            resumesAt = optAt("resumesAt"),
        )
        else -> { unknownKind("state", s); AccountStanding.Unrecognised(s) }
    }
}

internal fun Val.readModelOut(): ModelOut = obj { ModelOut(req("model").readModelRef(), optAt("endsAt")) }

internal fun Val.readAllowanceWindow(): AllowanceWindow = obj {
    AllowanceWindow(
        which = enumWord("which", V.windowKind),
        lengthMinutes = int("lengthMinutes", 1),
        usedPercent = int("usedPercent", 0, 100),
        resetsAt = at("resetsAt"),
        atLimit = bool("atLimit"),
    )
}

internal fun Val.readModelAllowance(): ModelAllowance = obj {
    ModelAllowance(req("model").readModelRef(), int("usedPercent", 0, 100), at("resetsAt"), bool("atLimit"))
}

internal fun Val.readAllowance(): Allowance = obj {
    when (val s = tag("state")) {
        "nothing_yet" -> Allowance.NothingYet
        "not_measurable" -> Allowance.NotMeasurable(word("why", V.notMeasurable))
        "read" -> Allowance.Read(
            windows = list("windows", 8) { readAllowanceWindow() },
            readAt = at("readAt"),
            // Only "fresh" is trusted; "old" and any word only a newer server knows are shown as old.
            old = word("trust", V.allowanceTrust) != "fresh",
            perModel = obj("perModel") {
                when (val w = tag("state")) {
                    "read" -> PerModel.Read(list("models", 16) { readModelAllowance() }, at("readAt"))
                    "missing" -> PerModel.Missing
                    else -> { unknownKind("state", w); PerModel.Unrecognised(w) }
                }
            },
        )
        else -> { unknownKind("state", s); Allowance.Unrecognised(s) }
    }
}

internal fun Val.readAgentUpdateState(): AgentUpdateState = obj {
    AgentUpdateState(
        standing = word("standing", V.updateStanding),
        newest = optStr("newest", max = 40),
        checkedAt = optAt("checkedAt"),
        notFromPhone = obj("fromPhone") {
            if (flag("possible")) null else AgentUpdateState.NotFromPhone(command = optStr("command"), says = str("says"))
        },
        switch = optObj("switch") {
            if (flag("possible")) AgentUpdateState.Switch.Possible(bool("on"), optStr("onBy", max = 72))
            else AgentUpdateState.Switch.Impossible(word("why", V.keepCurrentWhy), str("says", max = 500), optStr("command", max = 500))
        },
        itself = word("itself", V.updatesItself),
        waiting = optObj("waiting") { AgentUpdateState.Waiting(at("since"), optAt("toldAt")) },
        running = optObj("running") { AgentUpdateState.Running(from = str("from", max = 40), startedAt = at("startedAt")) },
        history = list("history", 20) {
            obj { AgentUpdateState.Past(str("from", max = 40), str("to", max = 40), at("at"), word("how", V.updateHow), word("result", V.updateResult), optStr("says", max = 500)) }
        },
        gaveUpOn = optStr("gaveUpOn", max = 40),
    )
}

internal fun Val.readCompanionStatus(): CompanionStatus = obj {
    CompanionStatus(word("program", V.companion), optStr("version", max = 40), req("update").readAgentUpdateState())
}

internal fun Val.readAgentOnServer(): AgentOnServer = obj {
    AgentOnServer(
        agent = enumWord("agent", V.agent),
        version = optStr("version", max = 40),
        notReady = obj("readiness") {
            if (flag("ready")) null
            else AgentOnServer.NotReady(why = word("why", V.notReady), says = str("says"), command = optStr("command"))
        },
        account = req("account").readAccountStanding(),
        modelsOut = list("modelsOut", 16) { readModelOut() },
        allowance = req("allowance").readAllowance(),
        signInEnds = optObj("signInEnds") { AgentOnServer.SignInEnds(reported = at("reported"), earliest = at("earliest")) },
        usualCaution = enumWord("usualCaution", V.caution),
        update = req("update").readAgentUpdateState(),
        health = optObj("health") { AgentOnServer.HealthSummary(readAt = at("readAt"), canReport = bool("canReport"), problems = int("problems", 0)) },
        jobsBehind = int("jobsBehind", 0),
    )
}

internal fun Val.readProviderHindrance(): ProviderHindrance = obj {
    ProviderHindrance(
        kind = enumWord("kind", V.providerTrouble),
        since = at("since"),
        until = optAt("until"),
        sessionsWaiting = int("sessionsWaiting", 0),
        occurrence = str("occurrence"),
        says = optStr("says", max = 500),
    )
}

internal fun Val.readCredit(): Credit = obj {
    Credit(
        readAt = at("readAt"),
        freeRequestsLeftToday = optInt("freeRequestsLeftToday", 0),
        keyRemaining = opt("keyRemaining")?.readMoney(),
        spentToday = opt("spentToday")?.readMoney(),
    )
}

internal fun Val.readProviderPicks(): ProviderPicks = obj {
    ProviderPicks(main = optStr("main", max = 200), large = optStr("large", max = 200), middle = optStr("middle", max = 200), small = optStr("small", max = 200))
}

internal fun Val.readProvider(): Provider = obj {
    Provider(
        address = optStr("address", max = 2000),
        hasKey = bool("hasKey"),
        models = req("models").readProviderPicks(),
        name = str("name", max = Limits.PROVIDER_NAME),
        kind = enumWord("kind", V.providerKind),
        credit = opt("credit")?.readCredit(),
        sessionsUsing = int("sessionsUsing", 0),
        trouble = opt("trouble")?.readProviderHindrance(),
        id = ProviderId(str("id", max = 64)),
        revision = str("revision", max = 64),
        serviceId = optStr("serviceId", max = 40),
    )
}

internal fun Val.readKeyCheck(): KeyCheck = obj {
    fun says() = optStr("says", max = 500)
    fun credit() = opt("credit")?.readCredit()
    when (val r = tag("result")) {
        "works" -> KeyCheck.Works(credit(), opt("models")?.list(2000) { readModelRef() }, optBool("noList") == true)
        "key_refused" -> KeyCheck.KeyTurnedDown(says())
        "address_wrong" -> KeyCheck.AddressWrong(says())
        "empty" -> KeyCheck.Empty(says(), credit())
        "cap_reached" -> KeyCheck.CapReached(says(), credit())
        "not_tried" -> KeyCheck.KeyUntried(enumWord("why", V.keyNotTried), says(), optInt("retryAfterSeconds", 0))
        else -> { unknownKind("result", r); KeyCheck.Unrecognised(r) }
    }
}

internal fun Val.readSignIn(): SignIn = obj {
    val kind = word("kind", V.signInKind)
    SignIn(
        attemptId = AttemptId(str("attemptId", max = 64)),
        forPlan = kind == "plan",
        startedAt = at("startedAt"),
        endsAt = at("endsAt"),
        replacing = bool("replacing"),
        step = req("step").readSignInStep(),
    )
}

private fun Val.readSignInStep(): SignIn.Step = obj {
    when (val k = tag("at")) {
        "starting" -> SignIn.Step.Starting
        "page" -> SignIn.Step.Page(str("address", max = 8000), bool("windowPossible"))
        "checking" -> SignIn.Step.Checking
        "done" -> SignIn.Step.Done
        "ended" -> SignIn.Step.Ended(enumWord("why", V.signInEnded), optStr("says", max = 500))
        else -> { unknownKind("at", k); SignIn.Step.Unrecognised(k) }
    }
}

internal fun Val.readCodeOutcome(): CodeOutcome = obj {
    when (val k = tag()) {
        "taken" -> CodeOutcome.Taken
        "incomplete" -> CodeOutcome.Incomplete
        "old_page" -> CodeOutcome.OldPage
        "refused" -> CodeOutcome.Refused(str("says", max = 500))
        "not_allowed" -> CodeOutcome.NotAllowed(str("says", max = 500))
        "over" -> CodeOutcome.Over
        else -> { unknownKind("kind", k); CodeOutcome.Unrecognised(k) }
    }
}

internal fun Val.readModelChoice(): ModelChoice = obj {
    val price = optObj("price") { req("in").readMoney() to req("out").readMoney() }
    val week = optObj("week") { int("usedPercent", 0, 100) to bool("atLimit") }
    ModelChoice(
        model = req("model").readModelRef(),
        purpose = optStr("purpose", max = 200),
        contextTokens = optLong("contextTokens", 0),
        priceIn = price?.first,
        priceOut = price?.second,
        free = bool("free"),
        weekUsedPercent = week?.first,
        weekAtLimit = week?.second,
        hasNewer = bool("hasNewer"),
        efforts = opt("efforts")?.list(10) { str(max = 20) },
        contextFrom = optWord("contextFrom", V3.contextFrom),
        priceAbove = optObj("priceAbove") { ModelChoice.PriceAbove(long("tokens", 1), req("in").readMoney(), req("out").readMoney()) },
    )
}

internal fun Val.readModelsToPick(): ModelsToPick = obj {
    ModelsToPick(
        usual = req("usual").readModelRef(),
        models = list("models", 2000) { readModelChoice() },
        efforts = list("efforts", 10) { str(max = 20) },
        readAt = at("readAt"),
        usualEffort = optStr("usualEffort", max = 20),
        gap = optStr("gap", max = 200),
    )
}

internal fun Val.readTokens(): SessionUse.Tokens = obj {
    SessionUse.Tokens(fresh = long("fresh", 0), written = long("written", 0), reread = long("reread", 0), output = long("output", 0))
}

internal fun Val.readSessionUse(): SessionUse = obj {
    SessionUse(
        memory = obj("memory") {
            when (val k = tag()) {
                "share" -> SessionUse.Memory.Share(int("percent", 0, 100), bool("certain"))
                "unknown" -> SessionUse.Memory.Unknown(word("why", V.memoryWhy))
                // How full it is can't be read from a kind only a newer server knows. That is "not known", never 0 %, and the kind stays as the reason.
                else -> { unknownKind("kind", k); SessionUse.Memory.Unknown(k) }
            }
        },
        tokens = opt("tokens")?.readTokens(),
        cost = optObj("cost") { SessionUse.Cost(req("amount").readMoney(), bool("saidByAgent"), bool("partlyUnpriced")) },
        costUnsaid = optWord("costUnsaid", V.costUnsaid),
        usesPlanWindows = bool("usesPlanWindows"),
        readAt = at("readAt"),
    )
}

internal fun Val.readActivityReport(): ActivityReport = obj {
    fun Obj.day(name: String) = str(name, min = 10, max = 10)
    ActivityReport(
        period = word("period", V.reportPeriod),
        readAt = at("readAt"),
        timeZone = str("timeZone", max = 64),
        from = day("from"),
        to = day("to"),
        countedFrom = day("countedFrom"),
        worked = obj("worked") { ActivityReport.Worked(int("sessions", 0), long("seconds", 0)) },
        stretches = list("when", 52) { obj { ActivityReport.Stretch(day("from"), long("seconds", 0)) } },
        weeksBefore = list("weeksBefore", 12) { long(0) },
        where = obj("where") {
            ActivityReport.Where(
                projects = list("projects", 20) { obj { ActivityReport.Project(str("name", max = 200), str("folder", max = 4096), long("seconds", 0)) } },
                otherProjects = optObj("otherProjects") { ActivityReport.Others(int("count", 1), long("seconds", 0)) },
                kinds = list("kinds", 8) { obj { ActivityReport.Steps(word("kind", V.stepSort), long("steps", 0)) } },
                helperSteps = long("helperSteps", 0),
            )
        },
        agents = list("agents", 8) { obj { ActivityReport.OfAgent(enumWord("agent", V.agent), long("seconds", 0), int("limitTimes", 0), long("limitSeconds", 0)) } },
        tokens = obj("tokens") { ActivityReport.Tokens(long("read", 0), long("written", 0)) },
        you = obj("you") { ActivityReport.You(int("messages", 0), int("waits", 0), long("waitedSeconds", 0)) },
    )
}

internal fun Val.readHealthReport(): HealthReport = obj {
    HealthReport(
        readAt = at("readAt"),
        version = str("version", max = 40),
        canReport = bool("canReport"),
        problems = list("problems", 50) { obj { HealthReport.Problem(file = optStr("file"), says = str("says", max = 1000)) } },
        moreProblems = int("moreProblems", 0),
        signIn = optStr("signIn", max = 200),
        model = optStr("model", max = 120),
        settingsInForce = list("settingsInForce", 10) { obj { str("level") to str("path") } },
        toolServers = list("toolServers", 100) { obj { str("name") to word("state", V.toolServerState) } },
    )
}
