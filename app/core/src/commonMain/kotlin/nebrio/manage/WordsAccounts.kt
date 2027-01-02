package nebrio.manage

import java.time.ZoneId
import nebrio.home.WordsHome
import nebrio.model.accounts.AccountStanding
import nebrio.model.accounts.AccountHindrance
import nebrio.model.accounts.AccountsOfAgent
import nebrio.model.accounts.AgentOnServer
import nebrio.model.accounts.CodeOutcome
import nebrio.model.accounts.Credit
import nebrio.model.accounts.KeyCheck
import nebrio.model.accounts.ProviderHindrance
import nebrio.model.accounts.Shared
import nebrio.model.accounts.SharedPart
import nebrio.model.accounts.SignIn
import nebrio.model.accounts.SignedIn
import nebrio.model.accounts.SigningIn
import nebrio.model.accounts.WindowKind
import nebrio.model.common.AgentKind
import nebrio.model.common.Confirmation
import nebrio.model.common.LocalAt
import nebrio.platform.*
import nebrio.talk.Visible

/**
 * Who pays, what is left, and what to do when an agent can't work. Whoever reads this has work waiting: so a title is the errand that helps, or the reason,
 * the line under it what comes of that, or that there is nothing to do. LISTS 19.3 and 19.4 have the words.
 */
object WordsAccounts {
    const val billingPage = "https://console.anthropic.com/settings/billing"
    const val openRouterCredits = "https://openrouter.ai/settings/credits"
    const val upgradePage = "https://claude.ai/upgrade"
    const val usagePage = "https://claude.ai/settings/usage"

    /** How long the server lets a sign-in stand without progress. */
    private val SignInLife = java.time.Duration.ofMinutes(15)
    /** Up to two days off the hours say more than the date. */
    private const val SaidInHoursMillis = 2 * DayMillis

    private fun a(agent: AgentKind) = WordsCommon.agent(agent)

    fun window(w: WindowKind): String = when (w) {
        WindowKind.Short -> "5 hours"
        WindowKind.Week -> "7 days"
        WindowKind.Unknown -> "usage limit"
    }

    fun window(w: AccountHindrance.Wait.Window): String = when (w) {
        AccountHindrance.Wait.Window.Short -> window(WindowKind.Short)
        AccountHindrance.Wait.Window.Week -> window(WindowKind.Week)
        AccountHindrance.Wait.Window.Service -> "service"
        AccountHindrance.Wait.Window.Unknown -> window(WindowKind.Unknown)
    }
    private fun maker(agent: AgentKind) = when (agent) { AgentKind.ClaudeCode -> "Anthropic"; AgentKind.Codex -> "OpenAI"; AgentKind.Unknown -> "Its maker" }

    /** The agent's own sentence, always told apart from the app's. */
    private fun quoted(agent: AgentKind, says: String?) = says?.takeIf { it.isNotBlank() }?.let { " ${a(agent)} says: “${Visible.line(it)}”" } ?: ""

    /** What has to happen, or what is the reason (LISTS 19.4), and for which agent; the computer is named, for there may be several. */
    fun troubleTitle(agent: AgentKind, t: AccountHindrance, server: String, end: LocalAt?, now: LocalAt, zone: ZoneId): String {
        val who = "${a(agent)} on $server"
        return when (t) {
            is AccountHindrance.SignIn -> "Sign in to $who"
            is AccountHindrance.Held -> when (t.by) {
                AccountHindrance.Held.By.Organisation -> "Your organisation has turned $who off"
                AccountHindrance.Held.By.PlanOver -> "Renew the plan for $who"
                AccountHindrance.Held.By.Maker, AccountHindrance.Held.By.Unknown -> "Contact ${maker(agent)} about the account for $who"
            }
            is AccountHindrance.Pay -> when (t.errand) {
                AccountHindrance.Pay.Errand.Balance, AccountHindrance.Pay.Errand.Unknown -> "Add to the balance for $who"
                AccountHindrance.Pay.Errand.OwnCap -> "Raise your spending limit for $who"
                AccountHindrance.Pay.Errand.ExtraUse -> "Allow more extra usage for $who"
                AccountHindrance.Pay.Errand.Prepaid -> "Add credit for $who"
            }
            is AccountHindrance.Wait -> when {
                end != null -> "$who: usage limit reached. Resets ${WordsCommon.inSentence(WordsCommon.moment(end, now, zone))}"
                t.window == AccountHindrance.Wait.Window.Service -> "${maker(agent)}'s service doesn't answer $who"
                else -> "$who: usage limit reached. When it resets isn't known"
            }
            AccountHindrance.Other, is AccountHindrance.Unrecognised -> troubleUnknownOn(agent, server)
        }
    }

    /** Under the title: what gets it going again, or that nothing has to be done. */
    fun troubleLines(agent: AgentKind, t: AccountHindrance, says: String?, end: LocalAt?, resumes: LocalAt?, now: LocalAt, zone: ZoneId, codexGoesOn: Boolean): List<String> {
        val lines = ArrayList<String>()
        when (t) {
            is AccountHindrance.SignIn -> {
                lines += "Its sessions continue once you have signed in. " + when (t.why) {
                    AccountHindrance.SignIn.Why.Never -> "Nobody has signed in on this computer yet."
                    AccountHindrance.SignIn.Why.Ended -> "The last sign-in has expired."
                    AccountHindrance.SignIn.Why.Refused -> "${maker(agent)} no longer accepts the last one."
                    AccountHindrance.SignIn.Why.Unknown -> "What happened to the last one isn't known."
                }
                if (t.planMayBeOver) lines += "If signing in doesn't help, check the plan: an expired one refuses a sign-in the same way."
            }
            is AccountHindrance.Held -> {
                lines += when (t.by) {
                    AccountHindrance.Held.By.Organisation -> "Ask your administrator. Signing in again doesn't help."
                    AccountHindrance.Held.By.PlanOver -> "The old sign-in doesn't know of the new plan, so sign in again after that."
                    AccountHindrance.Held.By.Maker -> "They locked it, and only they can unlock it. Signing in again doesn't help."
                    AccountHindrance.Held.By.Unknown -> "Signing in again doesn't help."
                }
                if (t.page != null) lines += "Its page says why, and whom to ask."
            }
            is AccountHindrance.Pay -> lines += when (t.errand) {
                AccountHindrance.Pay.Errand.Balance -> "As soon as there is credit, it replies."
                AccountHindrance.Pay.Errand.OwnCap -> "You set that limit. More credit wouldn't help."
                AccountHindrance.Pay.Errand.ExtraUse -> "Or wait until the plan's limit resets."
                AccountHindrance.Pay.Errand.Prepaid -> "It is billed to an API account: the credit belongs there."
                AccountHindrance.Pay.Errand.Unknown -> quoted(agent, says).trim().ifEmpty { "It didn't say what for." }
            }
            is AccountHindrance.Wait -> if (t.window == AccountHindrance.Wait.Window.Service) lines += "${maker(agent)}'s service doesn't answer. Your account is fine." else {
                lines += "${allowanceOf(t.window)} is reached, for every session with this account." +
                    if (end == null) "" else " Resets ${WordsCommon.countdown(end, now)}."
                if (t.window == AccountHindrance.Wait.Window.Week) lines += "Too long to wait? You can move its sessions to another provider."
            }
            AccountHindrance.Other, is AccountHindrance.Unrecognised -> lines += says?.takeIf { it.isNotBlank() }?.let { quoted(agent, it).trim() } ?: "It gave no reason."
        }
        if (resumes != null && t is AccountHindrance.Wait) lines += "Its sessions continue ${WordsCommon.inSentence(WordsCommon.moment(resumes, now, zone))} by themselves."
        if (codexGoesOn) lines += "Codex has an account of its own and works as before."
        return lines
    }
    private fun allowanceOf(w: AccountHindrance.Wait.Window) = when (w) {
        AccountHindrance.Wait.Window.Short -> "The 5-hour limit"
        AccountHindrance.Wait.Window.Week -> "The 7-day limit"
        else -> "The usage limit"
    }

    fun paidExtraTitle(agent: AgentKind, server: String) = "You pay extra for ${a(agent)} on $server"
    fun paidExtraLine(until: LocalAt?, now: LocalAt, zone: ZoneId) =
        "Replies cost money right now (extra usage). " + if (until != null) "This stops by itself: ${WordsCommon.inSentence(WordsCommon.moment(until, now, zone))}." else "Whether this stops by itself isn't known."

    // ---- actions
    const val signIn = nebrio.home.WordsHome.signIn
    const val moveToProvider = nebrio.talk.WordsTalkFrame.sheetMoveProvider
    const val usage = "View usage"
    const val addCredit = "Add credit"
    const val raiseLimit = "Raise the limit"
    const val addFunds = "Add funds"
    const val renew = "Renew plan"
    const val readMore = "Learn more"
    const val checkAgain = "Refresh"
    const val openAccounts = nebrio.home.WordsHomeFrame.openAccount
    const val copyCommand = "Copy command"
    const val openSession = "Open session"
    const val putAway = WordsHome.putAway
    const val bringBack = WordsHome.bringBack

    // ---- sign-in ending
    fun signInEnding(agent: AgentKind, server: String, earliest: LocalAt, now: LocalAt, zone: ZoneId): String = "Sign in to ${a(agent)} on $server again " + when {
        earliest <= now -> "now: the current sign-in can end at any moment."
        earliest - now < SaidInHoursMillis -> "today if you can: the current sign-in has some ${WordsCommon.plural(maxOf(1, (earliest - now) / 3_600_000L), "hour")} left."
        else -> "before ${WordsCommon.date(earliest, zone, now)}: from then on the current sign-in can end."
    }
    fun signInEndsSetting(earliest: LocalAt, now: LocalAt, zone: ZoneId) =
        if (earliest <= now) "Good for now, but it can end at any moment." else "Good until about ${WordsCommon.date(earliest, zone, now)}. Claude Code names a day up to three days later."

    // ---- the account page
    fun whose(agent: AgentKind, account: AccountStanding): String = when (account) {
        is AccountStanding.Fine -> if (account.viaPlan) "Signed in, with ${account.plan?.let { "the $it plan" } ?: "a plan"}." else "Signed in, billed by usage."
        is AccountStanding.Stopped -> "Its sessions are on hold, for the reason below."
        AccountStanding.Unknown -> "Not checked yet."
        is AccountStanding.Unrecognised -> "Its state needs a newer app."
    }
    fun notReady(agent: AgentKind, n: AgentOnServer.NotReady, server: String): String = n.says.ifBlank { "${a(agent)} can't start on $server yet." }
    fun runCommand(server: String) = "This has to be typed on $server:"
    fun signOutTitle(agent: AgentKind, server: String) = "Sign ${a(agent)} out on $server?"
    const val signOut = "Sign out"
    fun nobodySignedIn(agent: AgentKind) = "${a(agent)} is signed out."
    fun checkedJustNow() = "Up to date."
    fun checkWait() = "Updated less than a minute ago. You can refresh again in a minute."
    fun continueAfterSignIn() = "Resume sessions after a sign-in"
    fun continueAfterSignInDetail() = "Those that stopped because Claude Code was signed out. They resume one after another as soon as it is signed in."
    fun useCodex() = "Use Codex on this computer"
    fun codexInUseDetail() = "Off, Nebrio starts no Codex here. What already runs in it isn't touched."
    fun codexNotLooked() = "Codex isn't used here, so its account isn't checked."
    fun updateWaiting(agent: AgentKind, newest: String) = "${a(agent)} $newest is ready to install."

    // ---- what is left
    /** Beside a meter: it stands under [nebrio.home.WordsHomeFrame.whatIsLeft], so it says that it counts what is used. */
    fun used(percent: Int) = if (percent in NearlyFrom until 100) "$percent% used, nearly at the limit" else "$percent% used"
    /** From here on a tenth is left: what runs may still come to its end, and nothing new should begin. */
    const val NearlyFrom = 90
    fun atLimit(w: WindowKind) = "${window(w)}: limit reached"
    fun startsAgain(end: LocalAt, now: LocalAt, zone: ZoneId) = "resets ${WordsCommon.inSentence(WordsCommon.moment(end, now, zone))}, ${WordsCommon.countdown(end, now)}"
    const val startedAgain = "reset"
    fun pace(day: Int, diff: Int): String = "Day $day of 7: " + when {
        diff in -1..1 -> "on pace."
        diff > 0 -> "$diff% over pace."
        else -> "${-diff}% under pace."
    }
    fun windowShort(w: WindowKind) = window(w).replaceFirstChar { it.uppercase() }
    fun dayOf(day: Int, of: Int) = "Day $day of $of"
    fun paceShort(diff: Int) = when { diff in -1..1 -> "on pace"; diff > 0 -> "$diff% over pace"; else -> "${-diff}% under pace" }
    const val resets = "Resets"
    fun resetsIn(seconds: Long) = "in ${WordsCommon.brief(seconds)}"
    /** The time alone for today, else with its weekday: a limit is never further away than that. */
    fun resetsAt(end: LocalAt, now: LocalAt, zone: ZoneId) = WordsCommon.clock(end, zone).let { t -> if (WordsCommon.daysApart(end, now, zone) == 0L) t else "${WordsCommon.weekday(end, zone).take(3)} $t" }
    /** Beside "7 days", which counts every model: this one counts nothing but [label]. */
    fun weekOfModel(label: String) = "$label, 7 days"
    /** "Claude Code on attic-box". */
    fun on(what: String, server: String) = "$what on $server"
    val nothingYet = nothingYet(AgentKind.ClaudeCode)
    fun nothingYet(agent: AgentKind) = "No usage yet. It shows up once ${a(agent)} replies again."
    fun notMeasurable(agent: AgentKind, why: String) = "No usage for ${a(agent)}" + when (why) {
        "signed_out" -> ": sign in first."
        "held" -> ": ${maker(agent)} has to unlock its account."
        "no_plan" -> ": it is billed by usage, so it has no limit."
        "turned_off" -> ": it isn't used on this computer."
        else -> "."
    }
    /** While the account is closed or signed out: from when there are figures again. */
    fun nothingToMeasure(agent: AgentKind, t: AccountHindrance) = "Usage shows up with ${a(agent)}'s first reply after " + when (t) {
        is AccountHindrance.Held -> when (t.by) {
            AccountHindrance.Held.By.Organisation -> "your organisation has turned it on again."
            AccountHindrance.Held.By.PlanOver -> "the plan is renewed."
            AccountHindrance.Held.By.Maker, AccountHindrance.Held.By.Unknown -> "${maker(agent)} has unlocked its account."
        }
        else -> "you have signed in."
    }
    fun seenLast(at: LocalAt, now: LocalAt, zone: ZoneId) = "As it was ${WordsCommon.inSentence(WordsCommon.moment(at, now, zone))}. There is no connection now."
    fun oldReading(at: LocalAt, now: LocalAt) = "Read ${WordsCommon.ago(at, now)}. More may be used by now."
    fun unknownAllowance(agent: AgentKind) = "The usage of ${a(agent)} needs a newer app."
    fun modelWeeksMissing() = "The limits of single models couldn't be read."
    fun shareNote() = "Shared by every session with this account."
    fun lineShort(agent: AgentKind, percent: Int, w: WindowKind) = "${a(agent)}: $percent% of the ${window(w)}"
    /** In the notification that stands: the agent's name and the figure, and until when that counts. */
    fun standing(agent: AgentKind, percent: Int, ends: LocalAt?, now: LocalAt, zone: ZoneId) = "${a(agent)} $percent%" + (ends?.let { " until ${WordsCommon.moment(it, now, zone)}" } ?: "")
    fun lineSpent(agent: AgentKind, end: LocalAt?, now: LocalAt, zone: ZoneId) = "${a(agent)}: limit reached" + if (end == null) "" else " until ${WordsCommon.moment(end, now, zone)}"
    /** The errand or the reason, as LISTS 19.4 has it for each: its first sentence, for there is room for a line, and nothing the agent wrote. */
    fun lineStopped(agent: AgentKind, t: AccountHindrance) = nebrio.home.WordsHome.trouble(a(agent), t, null) { "" }.substringBefore(". ").removeSuffix(".")

    // ---- sign-in
    fun signInStep(s: SignIn.Step, server: String): String = when (s) {
        SignIn.Step.Starting -> "Claude Code on $server is preparing a sign-in page…"
        is SignIn.Step.Page -> "The page gives you a code at the end. Paste it here to finish."
        SignIn.Step.Checking -> "Checking the code…"
        SignIn.Step.Done -> "Signed in."
        is SignIn.Step.Ended -> endedWhy(s.why, s.says)
        is SignIn.Step.Unrecognised -> "Where this sign-in stands takes a newer app to show."
    }
    fun endedWhy(why: SignIn.Step.Ended.Why, says: String?): String = when (why) {
        SignIn.Step.Ended.Why.Cancelled -> "The sign-in was canceled."
        SignIn.Step.Ended.Why.OutOfTime -> "The sign-in page expired after ${SignInLife.toMinutes()} minutes. Start again for a new one."
        SignIn.Step.Ended.Why.NotAllowed -> "This account may not use Claude Code." + quoted(AgentKind.ClaudeCode, says)
        SignIn.Step.Ended.Why.CodeRefused -> "The code wasn't accepted, and its page has expired." + quoted(AgentKind.ClaudeCode, says)
        SignIn.Step.Ended.Why.ServerRestarted -> "Start again: Nebrio restarted there, which ends a sign-in."
        SignIn.Step.Ended.Why.AgentFailed, SignIn.Step.Ended.Why.Unknown -> "The sign-in failed." + quoted(AgentKind.ClaudeCode, says)
    }
    /** What became of a pasted code; null: it was taken, and the sign-in itself says how it goes on. */
    fun code(o: CodeOutcome): String? = when (o) {
        CodeOutcome.Taken -> null
        CodeOutcome.Incomplete -> "Part of the code is missing. The page still shows the whole."
        CodeOutcome.OldPage -> "That is the code of an earlier page, so it wasn't used. Take the one from the page that is open now."
        // The sign-in ends with it and says so itself, with the way on.
        is CodeOutcome.Refused -> null
        is CodeOutcome.NotAllowed -> "This account may not use Claude Code." + quoted(AgentKind.ClaudeCode, o.says)
        CodeOutcome.Over -> "Start another sign-in: this one closed before the code came."
        is CodeOutcome.Unrecognised -> "The result needs a newer app."
    }
    fun kindChoice(forPlan: Boolean) = if (forPlan) "With a Claude plan" else "With an API account"
    const val forPlanDetail = "Pro or Max, for a fixed price"
    const val forApiDetail = "Anthropic Console, billed by what is used"
    fun replaceTitle(server: String) = "Another account for Claude Code on $server?"
    const val replaceYes = "Sign in with another account"
    fun replacing() = "The current account stays until the new sign-in is completed."
    fun timeLeft(end: LocalAt, now: LocalAt) = "Paste the code within ${WordsCommon.duration(maxOf(0, (end - now) / 1000))}."
    fun gone(server: String) = "Start again: Nebrio restarted on $server, which ends a sign-in."
    const val openPage = "Open page"
    const val pasteCode = "Paste code"
    const val cancel = "Cancel"
    const val onComputer = "Open the page on the Mac"
    fun onComputerOpened(server: String) = "The page is open on $server."
    const val startAgain = "Start again"
    /** After a refused code: a sign-in of the same kind, with a page of its own. */
    const val newPage = "Get a new page"
    fun noCode() = "There is no code in what you copied. The page gives you one at the end."

    // ---- going on with another provider
    const val byAnotherProvider = "Choose another provider"
    fun noOtherYet() = "This server knows no other provider. Once you have added one, the session can move there."
    const val noneStopped = "No session is on hold yet. Choose which of these to move to another provider."
    fun noneToMove(agent: AgentKind) = "No session of ${a(agent)} can be moved right now. For a new one, choose the provider when you start it."
    fun moved(n: Int, provider: String) = if (n == 1) "Moved to $provider." else "${WordsCommon.plural(n.toLong(), "session")} moved to $provider."
    fun movedSome(n: Int, of: Int, provider: String) = "${WordsCommon.count(n.toLong())} of ${WordsCommon.plural(of.toLong(), "session")} moved to $provider."
    /** A move asks for two things, each by itself: what the model costs, and what it would stop. */
    fun moveTitle(kind: Confirmation.Kind, provider: String) = when (kind) {
        Confirmation.Kind.InterruptWork -> "Stop what still runs, and move to $provider?"
        Confirmation.Kind.PaidModel, Confirmation.Kind.PaidProvider -> "Pay $provider for this model?"
        else -> "Move to $provider?"
    }
    fun moveYes(kind: Confirmation.Kind) = when (kind) {
        Confirmation.Kind.InterruptWork -> "Stop it and move"
        Confirmation.Kind.PaidModel, Confirmation.Kind.PaidProvider -> "Pay and move"
        else -> "Move"
    }

    // ---- providers
    fun providerTroubleShort(name: String, t: ProviderHindrance, now: LocalAt, zone: ZoneId, local: (Long) -> LocalAt): String = when (t.kind) {
        ProviderHindrance.Kind.KeyTurnedDown -> "Enter a new key for $name: it doesn't accept the current one."
        ProviderHindrance.Kind.AddressWrong -> "On the site of $name, find the address it gives for this agent, and enter that one."
        ProviderHindrance.Kind.Empty -> "Add credit at $name: there is none left."
        ProviderHindrance.Kind.CapReached -> "Raise the spending limit of the key at $name: it is reached. More credit wouldn't help."
        ProviderHindrance.Kind.Paused -> "$name is rate limiting" + (t.until?.let { " until ${WordsCommon.moment(local(it), now, zone)}." } ?: ". Until when isn't known.")
        ProviderHindrance.Kind.Silent -> "$name doesn't answer."
        ProviderHindrance.Kind.Other -> t.says?.takeIf { it.isNotBlank() }?.let { "$name says: “${Visible.line(it)}”" } ?: "$name has a problem of its own."
        ProviderHindrance.Kind.Unknown -> "What is wrong with $name needs a newer app to show."
    }
    fun providerCardTitle(name: String, server: String) = "$name, on $server"
    fun waiting(n: Int) = "This holds up ${WordsCommon.plural(n.toLong(), "session")}."
    /** In the order in which the next request draws on it: what costs nothing, then what the key may still spend; what is gone already comes last. */
    fun creditLines(c: Credit, now: LocalAt): List<String> = listOfNotNull(
        c.freeRequestsLeftToday?.let { "${WordsCommon.plural(it.toLong(), "free request")} left today" },
        c.keyRemaining?.let { "${WordsCommon.money(it)} left before this key's limit" },
        c.spentToday?.let { "${WordsCommon.money(it)} spent today, by the provider's clock" },
    ).let { if (it.isEmpty()) it else it + "Read ${WordsCommon.ago(c.readAt, now)}." }
    const val subscription = "Claude subscription"
    const val subscriptionDetail = "Comes with Claude Code. Can't be removed."
    fun keyStored(has: Boolean) = if (has) "It has a key." else "It has no key."
    fun sendsTo(address: String?) = if (address == null) "Requests go to Anthropic." else "Requests go to $address."
    fun usesModels(m: nebrio.model.accounts.ProviderPicks): String? = listOfNotNull(
        m.main?.let { "model $it" }, m.large?.let { "large: $it" }, m.middle?.let { "middle: $it" }, m.small?.let { "small: $it" },
    ).takeIf { it.isNotEmpty() }?.joinToString(", ", prefix = "With ")
    fun sessionsUsing(n: Int) = if (n == 0) "No session uses it." else "${WordsCommon.plural(n.toLong(), "session uses", "sessions use")} it."
    fun check(k: KeyCheck): String = when (k) {
        is KeyCheck.Works -> "Ready to use" + when {
            k.credit?.keyRemaining != null -> ": the key may still spend ${WordsCommon.money(k.credit.keyRemaining)}."
            else -> ": the provider accepts this key."
        }
        is KeyCheck.KeyTurnedDown -> "Copy the whole key again, or create a new one at the provider: it doesn't accept this one."
        is KeyCheck.AddressWrong -> "This address belongs to some other service, one Claude Code can't use. Copy it from the provider's page for Claude Code."
        is KeyCheck.Empty -> "Add credit at the provider: it knows this key and has nothing to charge it to."
        is KeyCheck.CapReached -> "Raise this key's limit at the provider: the key is valid, but its limit is reached."
        is KeyCheck.KeyUntried -> when (k.why) {
            KeyCheck.KeyUntried.Why.NoAnswer -> "Check the address: nothing answers there, so the key wasn't tried."
            KeyCheck.KeyUntried.Why.Paused -> "Not tried: the provider is rate limiting" + (k.retryAfterSeconds?.let { " of ${WordsCommon.duration(it.toLong())}." } ?: ".")
            KeyCheck.KeyUntried.Why.ServiceFault, KeyCheck.KeyUntried.Why.Unknown -> "Not tried: the provider has a problem of its own."
        }
        is KeyCheck.Unrecognised -> "The result needs a newer app."
    }
    fun savedUnchecked(k: KeyCheck.KeyUntried) = "Saved. ${check(k)}"
    fun saved() = "Saved."
    const val checking = "Testing the key…"
    fun checkDropped() = "You changed the address or the key meanwhile. Test it again."
    fun nameMissing() = "Enter a name. You choose the provider by it later."
    fun nameTooLong() = "The name has room for ${nebrio.model.common.Limits.PROVIDER_NAME} characters."
    fun addressMissing() = "An address is needed."
    fun addressBad() = "Check the address: a space, a missing part, or something after a ? or #. A whole one looks like https://quaver.example/v1."
    fun addressUserInfo() = "Leave out what stands before the @: a name or password doesn't belong in the address."
    fun addressPlain() = "With http, whoever sits between here and there can read your key. That will do on this computer, at home or inside a VPN; for anywhere else change it to https."
    fun keyBad() = "Copy the key once more: there is a space, a line break or a character in it that no key has."
    fun wantsKey() = "This provider needs a key."
    fun keyForNewHost() = "The key you saved belongs to the old address, so it stays there. For this one, enter the key you got from whoever runs it."
    fun removeTitle(name: String) = "Remove $name?"
    /** What the person decides is when: now, or once its sessions have another provider. So that comes first, and what can't be had back last. */
    fun removeSays(name: String, n: Int) = when (n) {
        0 -> "Nothing here waits for it. "
        1 -> "Open the 1 session with $name first and choose another provider there, if it is to continue without a stop. Otherwise it waits for you to choose: Nebrio doesn't choose for you, not even the subscription. "
        else -> "Open the ${WordsCommon.plural(n.toLong(), "session")} with $name first and choose another provider there, if they are to continue without a stop. Otherwise each waits for you to choose: Nebrio doesn't choose for you, not even the subscription. "
    } + "The key is deleted here, and to add this provider again you will need it."
    const val remove = "Remove"
    fun stale() = "This provider was changed elsewhere. Here is the current version, without what you just entered."
    fun keepTyped() = "Leave empty to keep the stored key."

    // ---- the agent's health and what else stands on a card
    fun healthProblems(server: String, n: Int) = if (n == 1) "Claude Code on $server reports a problem" else "Claude Code on $server reports ${WordsCommon.count(n.toLong())} problems"
    const val openServerPage = nebrio.home.WordsHome.lookCloser

    fun providerGoneTitle(provider: String, server: String) = "$provider was removed on $server"
    const val providerGoneLine = "Choose another provider for each. The subscription isn't used instead."
    const val openProviders = "Open providers"
    fun readTooSoon() = "These figures are already up to date."
    const val removed = "Removed."
    /** The agent's own sign-in runs in its terminal there; no code goes through this page any more. */
    const val onAccountsPage = "Signing in is done under Accounts."
    const val chooseKind = "Account type"
    fun meterEmpty(label: String) = "$label: $startedAgain, nothing used yet."
    fun gaugeAloud(label: String, atLimit: Boolean, percent: Int, ends: String) = if (atLimit) "$label: limit reached, $ends." else "$label: ${used(percent)}, $ends."
    /** Trouble nobody has a word for: that something is the matter, and where, is all that is known. */
    fun troubleUnknownOn(agent: AgentKind, server: String) = "${a(agent)} on $server has a problem, cause not known"
    fun notInstalled(agent: AgentKind, server: String) = "${a(agent)} isn't installed on $server."
}

/** The page of an agent's accounts. Nothing here speaks of a limit (TS-94). */
object WordsAgentAccounts {
    private fun a(agent: AgentKind) = WordsCommon.agent(agent)

    /** DESIGN §10.20, word for word: on the first page and in the settings (TS-96). */
    const val notTheirs = "Nebrio isn't made by, or connected with, Anthropic or OpenAI. Claude Code and Codex are their programs, and your account with them is yours."
    const val about = "About"

    const val title = "Accounts"
    fun intro(agent: AgentKind) = "Each account has a folder of its own, where ${a(agent)} signs in by itself. Nebrio never reads, copies or keeps a sign-in."
    fun notListed(agent: AgentKind, server: String) = "$server didn't say which accounts ${a(agent)} has."
    const val inUse = "In use"
    const val main = "Main"
    const val usual = "Default folder"
    fun usualSays(agent: AgentKind) = "Where ${a(agent)} signs in without Nebrio, too."

    /** An answer that isn't there, or one only a newer server knows, is never "signed out" (TS-17). */
    fun state(s: SignedIn, agent: AgentKind): String = when (s) {
        SignedIn.Yes -> "Signed in"
        SignedIn.No -> "Signed out"
        SignedIn.NotMade -> "Not signed in yet"
        SignedIn.NotKnown, SignedIn.Unknown -> "${a(agent)} didn't say whether it is signed in"
    }
    fun ends(at: String) = "Good until about $at."
    fun asked(agent: AgentKind, at: String) = "As ${a(agent)} said ${WordsCommon.inSentence(at)}."
    fun running(n: Int) = if (n == 0) null else "${WordsCommon.plural(n.toLong(), "session runs", "sessions run")} with it."

    // ---- what an added account shares

    fun part(p: SharedPart): String = when (p) {
        SharedPart.Instructions -> "Instructions (CLAUDE.md)"
        SharedPart.Skills -> "Skills, sub-agents, commands and output styles"
        SharedPart.ToolServers -> "MCP servers"
        SharedPart.Settings -> "Settings"
        SharedPart.Unknown -> WordsHome.newer
    }
    fun means(p: SharedPart): String = when (p) {
        SharedPart.Instructions, SharedPart.Skills -> "Always the same as in your default folder. Change them there, and they change here."
        SharedPart.ToolServers -> "Copied when the account is added, then its own. Those that need a key come without it: you sign in to each again."
        SharedPart.Settings -> "Copied when the account is added, then its own. Keys, commands that fetch one, hooks and the mode “Bypass permissions” aren't copied."
        SharedPart.Unknown -> ""
    }
    fun how(h: Shared.How): String = when (h) {
        Shared.How.Follows -> "same as in your default folder"
        Shared.How.CopiedOnce -> "copied once, its own since"
        Shared.How.Unknown -> "needs a newer app"
    }
    fun leftOut(names: List<String>) = "Not copied: ${names.joinToString(", ")}."
    const val sharesNothing = "It shares nothing with your default folder."
    const val shareTitle = "Shared with your default folder"
    const val shareNote = "What you always deny applies to every account. Plugins stay with the default folder."

    // ---- adding

    const val add = "Add an account"
    const val nameLabel = "Name"
    const val addYes = "Add and sign in"
    fun addAsk(name: String) = "Add “$name”?"
    fun addSays(agent: AgentKind, server: String, shares: List<SharedPart>) = "It gets a folder on $server, and ${a(agent)} signs in there, in a terminal you see here. " +
        if (shares.isEmpty()) sharesNothing else "Shared with your default folder: ${shares.joinToString(", ") { p -> part(p).let { if (p == SharedPart.ToolServers) it else it.replaceFirstChar(Char::lowercase) } }}."
    const val added = "Added. Now sign in to it."
    fun cannotAdd(w: AccountsOfAgent.CannotAdd.Why, agent: AgentKind, server: String) = when (w) {
        AccountsOfAgent.CannotAdd.Why.NotInstalled -> "${a(agent)} isn't installed on $server."
        AccountsOfAgent.CannotAdd.Why.TooOld -> "Update ${a(agent)} on $server first: this one knows only one account."
        AccountsOfAgent.CannotAdd.Why.Managed -> "Whoever manages $server decides which account ${a(agent)} uses."
        AccountsOfAgent.CannotAdd.Why.SetOutside -> "Something else on $server already says which account ${a(agent)} uses, and that wins over a choice made here."
        AccountsOfAgent.CannotAdd.Why.Unknown -> "$server takes no more accounts at the moment."
    }
    const val nameWrong = "The name takes 1 to ${nebrio.model.common.Limits.ACCOUNT_NAME} characters, on one line."
    const val nameTaken = "This name is already in use."
    fun noRoomLeft(n: Long?) = if (n == null) "There is no room for another account." else "Each agent has room for $n accounts, and all are taken."

    // ---- signing in

    const val signIn = nebrio.home.WordsHome.signIn
    const val signInAnew = "Sign in again"
    fun signInAsk(name: String) = "Sign in to “$name”?"
    fun signInSays(agent: AgentKind, server: String, signedIn: Boolean) = "${a(agent)} on $server does it itself, in a terminal you see here." + if (signedIn) " The current sign-in is replaced." else ""
    const val signInStarted = "Its terminal opens now."
    fun otherRuns(agent: AgentKind) = "First finish or stop the other sign-in of ${a(agent)}."
    fun step(s: SigningIn.Step, agent: AgentKind): String = when (s) {
        SigningIn.Step.Starting -> "${a(agent)} is preparing the sign-in."
        is SigningIn.Step.InTerminal -> if (s.page != null) "Sign in on the page. If it shows a code, enter it in this terminal." else "The terminal shows what ${a(agent)} asks."
        SigningIn.Step.Checking -> "Checking whether ${a(agent)} is signed in."
        is SigningIn.Step.Done -> "Signed in."
        is SigningIn.Step.Failed -> when (s.why) {
            SigningIn.Why.TimedOut -> "Closed, since nothing happened for a while. You can start again."
            SigningIn.Why.Stopped -> "Canceled."
            SigningIn.Why.NotAllowed -> "This account may not use ${a(agent)}."
            SigningIn.Why.Closed -> "${a(agent)} closed before it was signed in."
            SigningIn.Why.Other, SigningIn.Why.Unknown -> "The sign-in failed."
        } + quoted(agent, s.says)
        is SigningIn.Step.Unrecognised -> "In progress. This step needs a newer app to name; its terminal shows it."
    }
    private fun quoted(agent: AgentKind, says: String?) = says?.takeIf { it.isNotBlank() }?.let { " ${a(agent)} says: “${Visible.line(it)}”" } ?: ""
    fun timeLeft(seconds: Long) = "Closes by itself in ${WordsCommon.duration(seconds)}."
    fun openPage(host: String) = "Open $host"
    const val openPageSays = "In your browser."
    const val showTerminal = "Show terminal"
    fun terminalAsk(agent: AgentKind) = "Show the terminal where ${a(agent)} signs in?"
    const val terminalAskSays = "This was started elsewhere. Whoever types in it decides whose account it becomes."
    const val terminalNote = "Nothing of this terminal is kept, neither here nor there."
    fun terminalEnded(agent: AgentKind) = "This was the sign-in of ${a(agent)}. It has ended."
    const val terminalLost = "The connection to this terminal was lost. If the sign-in still runs, show its terminal again; your last keys may not have arrived."
    const val terminalOver = "Start another sign-in: this one is closed."
    const val stop = "Cancel"
    const val stopped = "Canceled."

    // ---- using, naming, removing

    const val use = "Use for new sessions"
    fun useAsk(name: String) = "Start new sessions with “$name”?"
    fun useSays(others: Int) = if (others == 0) "No session is with another account now." else
        "${WordsCommon.plural(others.toLong(), "session that runs", "sessions that run")} with another account ${if (others == 1) "stays" else "stay"} with it until restarted."
    const val useYes = "Use"
    const val signInFirst = "Sign in to it first."
    fun used(running: Int) = "New sessions start with it from now on." + if (running == 0) "" else " ${WordsCommon.plural(running.toLong(), "session stays", "sessions stay")} with another account until restarted."
    const val rename = nebrio.home.WordsHome.rename
    const val renamed = "Renamed."
    const val makeMain = "Make main account"
    const val mainNow = "It is the main account now."
    const val remove = "Remove"
    fun removeAsk(name: String) = "Remove “$name”?"
    fun removeSays(agent: AgentKind) = "${a(agent)} signs out of it, and it goes from this list. Your account with the maker stays, and so do the conversations in its folder."
    const val removeYes = "Remove"
    const val removed = "Removed. Its conversations are still in its folder."
    const val removeInUse = "New sessions start with this one. Choose another for them first."
    const val removeRunning = "Sessions run with it. End them first."
    const val removeUsual = "The default folder can't be removed. You can sign out of it."

    // ---- the isolated sessions' own sign-in (TS-88)

    const val isolatedTitle = "Isolated sessions"
    fun isolatedSays(agent: AgentKind) = "They have one sign-in for all of them. ${a(agent)} makes it in a closed folder that Nebrio doesn't look into."
    /** DESIGN §10.21, word for word. */
    const val isolatedWarns = "All isolated sessions share this sign-in. What runs in one can use it, read it, and sign all of them out."
    const val isolatedAsk = "Sign in for the isolated sessions?"
}
