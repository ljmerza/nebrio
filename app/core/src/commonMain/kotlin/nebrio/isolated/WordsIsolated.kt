package nebrio.isolated

import nebrio.home.WordsHome
import nebrio.manage.WordsCommon
import nebrio.model.common.AgentKind
import nebrio.model.common.LocalAt
import nebrio.model.sealed.*
import nebrio.model.sessions.SessionSummary.Sealed

/**
 * Isolated sessions: work done in a box of its own, that the person gives a reach, looks at, and brings over or throws away. Each sentence here
 * helps with one of those; what the box can't promise is said where the reach is chosen, never folded away.
 */
object WordsIsolated {
    const val session = "Isolated session"
    const val noInternet = "no internet"
    const val less = "limited network"
    const val setByNewer = "Set by a newer app"

    // ---- headings and fields of the form, the page and the settings
    const val boardTitle = "Agents"
    const val workFirst = "Needs a look"
    const val branchLabel = "Branch name"
    const val staysBehind = "Not applied:"
    const val pushTitleLabel = "Title"
    const val pushTextLabel = "Text"
    const val pullInto = "Base branch"
    const val pushDraft = "Create as draft"
    const val pullShow = "View pull request"
    /** Only on a phone: a computer asks the owner in words. */
    const val ownerCannot = "Only you may do this, and this phone has no way to tell who holds it. Give it a screen lock in Android's settings, a fingerprint too if you like."
    const val reachTitle = "Network access"
    const val aloneTitle = "Answered without you"
    const val presetLine = "Preset"
    const val presetNone = "None"
    const val howLong = "Time limit"
    const val mayReach = "Network access"
    const val placeName = "Site name"
    const val placeAdd = "Add site"
    const val toolsTitle = "MCP servers"
    const val finishTitle = "When its work is done"
    const val imageTitle = "Runs in"
    const val readFolder = "Other folder"
    const val addFolder = "Add folder"
    fun placesOf(n: Int) = WordsCommon.plural(n.toLong(), "site")
    const val noPresets = "No presets yet."
    const val newPreset = "New preset"
    const val changePreset = "Edit preset"
    const val listsSay = "With a list, a session can reach only the sites on it. Whatever it can read, it can send to any of them."
    const val listsFull = "${IsolatedLimits.LISTS_IN_A_START} lists is the most for one session. Remove one first."
    const val newList = "New list"
    const val changeList = "Edit list"
    const val oneProject = "Only for the project in this folder"
    const val oneProjectHelp = "Left empty, it is for all projects."
    const val folderWhole = "Enter the full path, starting with /."
    const val placesHelp = "docs.example.org stands for itself. *.example.org stands for all names under it, but not for example.org."
    const val copiesReading = "Comparing each copy with its project…"

    /** Beside a helper that another helper called for. */
    fun under(helper: String?) = if (helper == null) "under a sub-agent that isn't shown" else "under “${nebrio.talk.Visible.line(helper)}”"

    // ---- how far it reaches

    /** The parts, in the order they are said. A word only a newer server knows is "limited network", never the internet. */
    fun reach(network: Sealed.Network, l: SealedLess?): List<String> = when (network) {
        Sealed.Network.InternetOnly -> listOf("the internet")
        Sealed.Network.HomeNetwork -> listOf("the internet and your home network")
        Sealed.Network.Unknown -> listOf("network access a newer app can show")
        Sealed.Network.Less -> if (l == null) listOf(less) else parts(l)
    }
    /** What was taken away, as the line and the board say it; empty: nothing. */
    /** The same as small as it goes, on a card and in a box: "isolated" stands before it. */
    fun reachShort(network: Sealed.Network, l: SealedLess?): String = when (network) {
        Sealed.Network.InternetOnly -> "Internet only"
        Sealed.Network.HomeNetwork -> "Internet and home network"
        Sealed.Network.Unknown -> "Network needs a newer app"
        Sealed.Network.Less -> when (l?.network) {
            SealedLess.Network.MakerOnly -> "No internet"; SealedLess.Network.Places -> "Only listed sites"
            SealedLess.Network.HomeNetwork -> "Internet and home network"; SealedLess.Network.InternetOnly -> "Internet only"; else -> "Limited network"
        }
    }
    const val isolatedSmall = "isolated"
    fun parts(l: SealedLess?): List<String> {
        if (l == null) return emptyList()
        val unknown = l.network == SealedLess.Network.Unknown || l.clean == SealedLess.Clean.Unknown
        return listOfNotNull(
            when (l.network) { SealedLess.Network.MakerOnly -> noInternet; SealedLess.Network.Places -> "only sites on its list"
                SealedLess.Network.HomeNetwork -> "the internet and your home network"; SealedLess.Network.InternetOnly, SealedLess.Network.Unknown -> null },
            when (l.clean) { SealedLess.Clean.OwnLeftOut -> "without your own instructions"; SealedLess.Clean.ProjectLeftOutToo -> "without your instructions and the project's"; else -> null },
            l.tools?.let { if (it.isEmpty()) "none of your MCP servers" else "not all of your MCP servers" },
            less.takeIf { unknown },
        )
    }
    fun mark(s: Sealed): String = (listOf("Isolated") + reach(s.network, s.less)).joinToString(", ")
    fun card(s: Sealed): String = (listOf("Isolated") + listOfNotNull(asHelper.takeIf { s.inPlaceOf != null }) + (if (s.network == Sealed.Network.InternetOnly) emptyList() else reach(s.network, s.less)) + listOfNotNull(s.more.preset?.let { preset(it) })).joinToString(", ")
    fun preset(name: String) = "preset “${nebrio.talk.Visible.line(name)}”"
    fun clean(s: Sealed): String? = parts(s.less?.copy(network = SealedLess.Network.InternetOnly, tools = null)).firstOrNull()
    /** Beside every start, whatever is chosen: never folded away (TS-58; DESIGN §10.15, word for word). What a newer server knows counts as the widest. */
    fun sends(network: SealedLess.Network): String = when (network) {
        SealedLess.Network.MakerOnly -> "The agent's maker gets to see what the session reads, since its model has to answer. Nobody else does."
        SealedLess.Network.Places -> "What the session can read, it can send to these places."
        SealedLess.Network.InternetOnly, SealedLess.Network.HomeNetwork, SealedLess.Network.Unknown -> "What the session can read, it can send anywhere."
    }
    fun sends(s: Sealed?): String = sends(when (s?.network) {
        Sealed.Network.Less -> s.less?.network ?: SealedLess.Network.Unknown
        Sealed.Network.HomeNetwork -> SealedLess.Network.HomeNetwork
        else -> SealedLess.Network.InternetOnly
    })
    const val neighbours = "Some sites share one address with many others, and Nebrio can't always tell them apart. They are marked on their list."

    // ---- whose sign-in (TS-88)

    /** On a card. What only a newer server knows is "may be able to", never "can't". */
    fun signInShort(w: SealedRunMore.SignIn): String = when (w) {
        SealedRunMore.SignIn.Box -> "Can read the isolated sessions' sign-in"
        SealedRunMore.SignIn.KeyOutside -> "Your API key stays outside"
        SealedRunMore.SignIn.Unknown -> "May be able to read a sign-in of yours"
    }
    /** On its page and in the form, whole. */
    fun signIn(w: SealedRunMore.SignIn): String = when (w) {
        SealedRunMore.SignIn.Box -> nebrio.manage.WordsAgentAccounts.isolatedWarns
        SealedRunMore.SignIn.KeyOutside -> "Your API key never gets inside: it is added outside the container, where the session can't read it."
        SealedRunMore.SignIn.Unknown -> "A newer app can say whose sign-in it works with. Until then assume it can read yours."
    }
    fun signInFirst(agent: nebrio.model.common.AgentKind) = "Sign in to ${WordsCommon.agent(agent)} for isolated sessions first, under Accounts. Once is enough for all of them."
    /** Under the reach in the form, by what is chosen (DESIGN §10.16, word for word); only with the isolated sessions' own sign-in. null: a reach a newer app made. */
    fun signInWith(network: SealedLess.Network): String? = when (network) {
        SealedLess.Network.InternetOnly, SealedLess.Network.HomeNetwork -> "What runs inside can read its sign-in, and could send it away."
        SealedLess.Network.Places -> "What runs inside can read its sign-in; it can go only to these places."
        SealedLess.Network.MakerOnly -> "What runs inside can read its sign-in, but can't send it away."
        SealedLess.Network.Unknown -> null
    }
    /** An agent whose way to its maker can't be looked into (PROTOCOL §11.19). */
    fun makerUnread(agent: AgentKind): String = "Nebrio limits it to ${maker(agent)}'s addresses but can't read what it sends there."
    private fun maker(agent: AgentKind) = when (agent) { AgentKind.ClaudeCode -> "Anthropic"; AgentKind.Codex -> "OpenAI"; AgentKind.Unknown -> "its maker" }

    // ---- the internet only when allowed (PROTOCOL §11.19)
    const val internetTitle = "Internet for isolated sessions"
    const val internetSays = "While this is off, they can reach only the maker of their agent. Packages that Nebrio keeps are still available."
    /** Beside a reach that can't be chosen, and as the refusal. */
    fun internetOff(server: String) = "Off for isolated sessions on $server"
    const val internetTurnOn = "Turn on…"
    const val internetOnAsk = "Allow the internet for isolated sessions?"
    const val internetOnYes = "Allow"
    /** The other switches while the internet is off: they keep what they say. */
    const val internetFirst = "Applies again once the internet is on."
    /** After it was turned off: those that have it go on until somebody ends them. */
    fun internetStillHave(names: List<String>) = (if (names.size == 1) "Still has the internet: " else "Still have the internet: ") + WordsHome.names(names.map(nebrio.talk.Visible::line)) + "."
    const val internetEndThem = "End them"
    const val internetLetThem = "Let them finish"
    /** A message to one that had the internet, while the switch is off. */
    const val startWithout = "Start without the internet"
    const val goWithout = "Continue without the internet"
    const val goWithoutSays = "It won't get the internet back, even when it is turned on again. The message stays in the message box until you choose."

    // ---- in place of a helper (PROTOCOL §11.3)

    /** Under the form, while a list is asked for and none is chosen. */
    const val placesMissing = "Choose a list of sites, or add a site."
    const val providerNeedsInternet = "Without the internet it can reach only the agent's own maker. Choose the agent's own account, or allow more."
    /** On a card and a line, after "Isolated". */
    const val asHelper = "in place of a sub-agent"
    const val inPlaceTitle = "In place of a sub-agent"
    fun asker(session: String?, helper: Boolean) = (if (helper) "A sub-agent of " else "The agent of ") + (session?.let { "“$it”" } ?: "a session that isn't on the list") + " asked for this:"
    fun helperType(name: String) = "Sub-agent type: $name"
    const val runsForYou = "It works for you now; the agent that asked has moved on."
    fun nobodyWaitsAny(clock: String) = "Nobody waits for its result. It ends at $clock."
    const val runsForUnknown = "A newer app can say for whom it works."
    const val keepRunning = "Keep it running"
    /** What goes to it as the person's message: that alone makes it theirs. */
    const val keepMessage = "Please finish this task. I want its result."
    const val kept = "It works for you now."
    const val stop = "Stop"
    /** What the agent that asked was told. Only [TurnedOutcome.Finished] is ever said as done. */
    fun given(o: TurnedOutcome) = "The agent that asked was told: " + when (o) {
        TurnedOutcome.Finished -> "it is completed."; TurnedOutcome.Failed -> "it failed, the work isn't completed."; TurnedOutcome.OutOfTime -> "it ran out of time, the work isn't completed."
        TurnedOutcome.Stopped -> "somebody stopped it."; TurnedOutcome.NobodyWaited -> "nobody waited any more, the work isn't completed."; TurnedOutcome.Asks -> "it waits for your answer."
        TurnedOutcome.StillRuns -> "it is working."; TurnedOutcome.Refused -> "none could be started."; TurnedOutcome.NotStarted -> "it never started."
        TurnedOutcome.NotKnown -> "how it ended isn't known."; TurnedOutcome.Unknown -> "something only a newer app can show. Don't take it for completed."
    }
    const val beside = "The sub-agent said something else. This is what happened."
    const val toCome = "It is told at its next step."
    const val givenHowUnknown = "A newer app can say how it was told."
    /** A helper's entry in a chat: where its work is, or why there is no session. */
    fun turnedSays(t: TurnedInto): String = if (t.sessionId != null) "In an isolated session" else when (t.outcome) {
        null, TurnedOutcome.StillRuns, TurnedOutcome.Asks -> "Waiting to start as an isolated session"
        TurnedOutcome.Refused -> "Not done: no isolated session could be started"
        TurnedOutcome.NotStarted -> "Not done: its isolated session never started"
        else -> "Its isolated session isn't there any more"
    }
    fun turnedState(o: TurnedOutcome?, working: Boolean): String = when (o) {
        null -> if (working) "working" else "state not known"
        TurnedOutcome.Finished -> "completed"; TurnedOutcome.Asks -> "needs input"; TurnedOutcome.StillRuns -> "working"; TurnedOutcome.Stopped -> "stopped"; TurnedOutcome.NobodyWaited -> "stopped, nobody waited for it"
        TurnedOutcome.OutOfTime -> "out of time"; TurnedOutcome.Failed -> "failed"
        TurnedOutcome.Refused, TurnedOutcome.NotStarted -> "not started"
        TurnedOutcome.NotKnown, TurnedOutcome.Unknown -> "ended, without saying how"
    }

    // ---- its end
    fun endsIn(at: LocalAt, now: LocalAt) = if (at <= now) "ends now" else "ends ${WordsCommon.countdown(at, now)}"
    /** It waits for the person: what it had left when it began to. */
    fun standsStill(minutes: Int) = if (minutes <= 0) "its time is paused, and is up once you have answered" else "its time is paused: ${WordsCommon.plural(minutes.toLong(), "minute")} left once you have answered"
    fun finishesIn(at: LocalAt, now: LocalAt) = if (at <= now) "ends now" else "ends ${WordsCommon.countdown(at, now)}, unless you write to it"
    fun finish(f: SealedFinish?): String? = when (f) { null -> null; is SealedFinish.After -> "Ends ${WordsCommon.plural(f.minutes.toLong(), "minute")} after its last message"
        SealedFinish.Never -> "Stays open for more messages until its time is up"; is SealedFinish.Unrecognised -> "When it ends, a newer app can say" }
    fun endSaid(e: SealedRunMore.OverBecause?): String? = when (e) {
        // One that gave way is shown as at rest: nothing is said of an end (DESIGN §10.34).
        null, SealedRunMore.OverBecause.GaveWay -> null
        SealedRunMore.OverBecause.Finished -> "Completed"
        SealedRunMore.OverBecause.TimeUp -> "Ended: out of time"
        SealedRunMore.OverBecause.Stopped -> "Stopped"
        SealedRunMore.OverBecause.Broke -> "Failed"
        SealedRunMore.OverBecause.NobodyWaited -> "Ended: nobody waited for its answer"
        SealedRunMore.OverBecause.RoomUsedUp -> "Ended: it reached its disk limit"
        SealedRunMore.OverBecause.ComputerFull -> "Ended: the computer's disk was nearly full"
        SealedRunMore.OverBecause.MemoryUsedUp -> "Ended: it reached its memory limit"
        SealedRunMore.OverBecause.Unknown -> "Ended. A newer app can say why"
    }
    fun moreTime(minutes: Int) = "${WordsCommon.plural(minutes.toLong(), "more minute", "more minutes")}"
    fun moreGiven(clock: String) = "Now it ends at $clock."
    const val noMoreTime = "No more time can be added."
    fun tenLeft(minutes: String) = "Ends $minutes. It was told to wrap up."
    const val moreStale = "No time was added: its end has changed since you looked."
    const val moreEnded = "It has ended already."

    // ---- the line
    const val lineTitle = "Waiting to start"
    fun places(running: Int, limit: SealedLimit?): String = "$running running" + when (limit) { null -> ""; is SealedLimit.UpTo -> " of at most ${limit.count}"; SealedLimit.NoLimit -> ", no limit"; is SealedLimit.Unrecognised -> "" }
    fun waits(place: Int?) = if (place == null) "Waiting for a free place" else if (place == 1) "Next in line" else "${ordinal(place)} in line"
    private fun ordinal(n: Int) = "$n" + when { n % 100 in 11..13 -> "th"; n % 10 == 1 -> "st"; n % 10 == 2 -> "nd"; n % 10 == 3 -> "rd"; else -> "th" }
    /** One that waits for something else than a place (PROTOCOL §11.19, §11.20). [place] null: it holds none. */
    fun waitsFor(w: WaitsFor, place: Int?): String = when (w) {
        WaitsFor.Place -> waits(place)
        WaitsFor.Memory -> "Waiting for memory"
        WaitsFor.Room -> "Waiting for disk space"
        WaitsFor.Internet -> "Waiting for the internet"
        WaitsFor.Unknown -> "Waiting"
    }
    const val beginning = "Starting"
    fun couldNotStart(w: SealedWaiting.State.CouldNotStart.Why): String = when (w) {
        SealedWaiting.State.CouldNotStart.Why.FolderGone -> "Not started: its folder isn't there any more"
        SealedWaiting.State.CouldNotStart.Why.TurnedOff -> "Not started: starting by command was turned off"
        SealedWaiting.State.CouldNotStart.Why.AskerGone -> "Not started: whoever asked for it is gone"
        SealedWaiting.State.CouldNotStart.Why.NotReady -> "Not started: isolated sessions weren't ready on the computer"
        SealedWaiting.State.CouldNotStart.Why.InternetOff -> "Not started: it needs the internet, and may not have it"
        SealedWaiting.State.CouldNotStart.Why.NotShut -> "Not started: Nebrio couldn't make sure that the internet stays blocked"
        SealedWaiting.State.CouldNotStart.Why.ChoiceGone -> "Not started: a preset or list it needs is gone, or isn't for agents any more"
        SealedWaiting.State.CouldNotStart.Why.AnswerInApp -> "Not started: the agent has a question for you first. It is in the settings of isolated sessions"
        SealedWaiting.State.CouldNotStart.Why.Other, SealedWaiting.State.CouldNotStart.Why.Unknown -> "Not started"
    }
    const val lineUnknown = WordsHome.newer
    const val takeOut = "Cancel"
    const val takenOut = "Canceled. It won't start."
    const val begun = "Too late to cancel: it is running."
    const val starting = "Too late to cancel: it is starting."
    const val nobodyWaits = "Nothing is waiting."

    // ---- what it left, reached, tried
    fun left(l: LeftWork): String = when (l) {
        LeftWork.NothingLeft -> "All its changes are committed"
        is LeftWork.Kept -> "${WordsCommon.plural(l.files.toLong(), "file")} it hadn't committed, kept as a patch of ${WordsCommon.size(l.bytes)}" + leftOut(l.leftOut)
        is LeftWork.InFolder -> "${WordsCommon.plural(l.files.toLong(), "file")} it hadn't committed, still in the folder"
        is LeftWork.NotKept -> when (l.why) { LeftWork.NotKept.Why.TooLarge -> "No patch was kept: what it left is too large for one"; LeftWork.NotKept.Why.Unreadable -> "No patch was kept: what it left couldn't be read"
            LeftWork.NotKept.Why.DiskFull -> "No patch was kept: the disk was full"; LeftWork.NotKept.Why.Unknown -> "No patch was kept of what it left" }
        is LeftWork.Unrecognised -> "A newer app can show what it left"
    }
    // ---- the two images (PROTOCOL §11.16)
    fun image(i: nebrio.model.sealed.SealedImage): String = when (i) { nebrio.model.sealed.SealedImage.WithTools -> "With tools"; nebrio.model.sealed.SealedImage.Small -> "Small"; nebrio.model.sealed.SealedImage.Unknown -> WordsHome.newer }
    fun imageSays(i: nebrio.model.sealed.SealedImage, one: nebrio.model.sealed.SealedStatus.OfTwo?): String = WordsCommon.sentences(
        if (i == nebrio.model.sealed.SealedImage.Small) "The agent and the essentials" else "With compilers and package tools, so it can build and test",
        one?.tools?.takeIf { it.isNotEmpty() }?.let { "It has " + it.joinToString(", ", transform = nebrio.talk.Visible::line) }, one?.bytes?.let { "${WordsCommon.size(it)} on the disk" })
    fun imageUnusual(i: nebrio.model.sealed.SealedImage?): String? = if (i == nebrio.model.sealed.SealedImage.Small) "in the small image" else null
    fun imageOf(i: nebrio.model.sealed.SealedImage): String = when (i) { nebrio.model.sealed.SealedImage.WithTools -> "In the image with tools"; nebrio.model.sealed.SealedImage.Small -> "In the small image"; nebrio.model.sealed.SealedImage.Unknown -> "In an image a newer app can name" }
    const val imageNotMade = "Its image has to be made first, in the settings of isolated sessions."

    /** Closed files that aren't in the patch, by name: they are lost with the copy unless somebody looks. */
    private fun leftOut(paths: List<String>): String = if (paths.isEmpty()) "" else paths.take(LEFT_OUT_NAMED).joinToString(", ") { nebrio.talk.Visible.line(it) }.let { names ->
        val more = paths.size - LEFT_OUT_NAMED
        ". Missing from it, since they are closed: " + names + if (more > 0) " and $more more" else "" }
    /** So many names fit two lines of a phone; the rest is a number. */
    private const val LEFT_OUT_NAMED = 5
    /** A restart or picking up that couldn't take the conversation itself along. */
    const val handedOver = "It continued by reading the conversation so far."
    const val trustOnlyIsolated = "Trusting applies to isolated sessions in this folder. The others still ask."
    fun tried(t: SealedTried) = if (t.times == 0) "No blocked requests seen" else "At least ${WordsCommon.plural(t.times.toLong(), "blocked request")}"
    const val makersWeb = "the maker's own web search"
    fun reached(r: SealedReached) = (if (r.complete) "" else "At least ") + "${WordsCommon.plural(r.placesTotal.toLong(), "site")}, ${WordsCommon.size(r.sentBytes)} sent" + (if (r.refusedTimes > 0) ", blocked ${WordsCommon.plural(r.refusedTimes.toLong(), "time")}" else "")
    fun kind(k: SealedReached.Kind) = when (k) { SealedReached.Kind.Maker -> "the agent's maker"; SealedReached.Kind.Package -> "a package"; SealedReached.Kind.Address -> "an address instead of a name"; SealedReached.Kind.Place, SealedReached.Kind.Unknown -> null }
    fun why(w: SealedReached.Why): String = when (w) {
        SealedReached.Why.NoInternet -> "it has no internet"; SealedReached.Why.NotOnList -> "isn't on its list"; SealedReached.Why.PrivateAddress -> "leads into a private network"
        SealedReached.Why.ThisComputer -> "leads to the computer it runs on"; SealedReached.Why.AnotherName -> "gave a false name"; SealedReached.Why.NameHidden -> "kept its name hidden"
        SealedReached.Why.SignInElsewhere -> "a sign-in was on its way to a stranger"
        SealedReached.Why.NotOnlyFetching -> "may fetch there, not send"; SealedReached.Why.MakersWeb -> makersWeb; SealedReached.Why.Unknown -> "a newer app can say why"
    }
    fun unusual(u: SealedReached.Unusual): String = when (u) {
        SealedReached.Unusual.MuchSent -> "a lot was sent there"; SealedReached.Unusual.NeverBefore -> "new for this project"; SealedReached.Unusual.OftenRefused -> "tried again and again, always blocked"
        SealedReached.Unusual.OddName -> "its name resembles a known one"; SealedReached.Unusual.ByAddress -> "an address instead of a name"; SealedReached.Unusual.Unknown -> "worth a look"
    }
    fun answered(a: AnsweredAlone) = when (a.how) { AnsweredAlone.How.Beforehand -> "Decided beforehand"; AnsweredAlone.How.AfterWaiting -> "Nobody answered, so the safe choice was taken"; AnsweredAlone.How.Unknown -> "Answered without you" }
    fun answersItself(at: LocalAt, now: LocalAt, choice: String?) = "${choice?.let { "“$it”" } ?: "The safe choice"} is taken ${WordsCommon.countdown(at, now)}, unless you answer"

    // ---- its page
    const val notListed = "This session isn't on the list any more."
    const val ordinary = "This is an ordinary session, not an isolated one."
    const val yes = "Yes"
    fun keptUntil(date: String) = "Kept until $date"
    fun pushedTo(host: String, branch: String, pull: Int?) = "Pushed to $host as “$branch”" + (pull?.let { ", pull request $it" } ?: "")
    const val reachedTitle = "Sites it reached"
    const val triedTitle = "Blocked"
    fun sent(size: String) = "$size sent"
    fun keptOut(times: Int, why: String?) = "blocked ${WordsCommon.plural(times.toLong(), "time")}" + (why?.let { ": $it" } ?: "")
    const val broughtBranch = "Applied to your project, on a branch"
    const val broughtFolder = "Applied to your project's folder"

    // ---- the board
    const val boardReading = nebrio.home.WordsHomeFrame.askingWhatWaits
    const val boardNone = "No agents running."
    fun asItWas(ago: String) = "As it was $ago"
    const val noPrice = "price unknown"
    const val helper = "Sub-agent"
    /** What kind of sub-agent, as the agent calls it: "Explore agent". Its everyday kind has no word of its own. */
    fun agentKind(type: String?): String = type?.let { nebrio.talk.Visible.line(it) }?.takeIf { it.isNotBlank() && it != "general-purpose" }?.let { if (it.lowercase().endsWith("agent")) it else "$it agent" }?.replaceFirstChar { it.uppercase() } ?: helper
    const val toolUses = "Tool uses"
    const val workflowKind = "Workflow"
    const val sessionsTitle = "Isolated sessions"
    fun active(n: Int) = "$n active"
    const val working = "working"
    const val yourTurn = "needs input"
    const val done = "completed"
    const val failed = "failed"
    const val stopped = "stopped"
    const val timeUp = "out of time"
    const val endedSomehow = "ended, without saying how"
    const val stateUnknown = "its state needs a newer app"
    const val rowUnknown = "needs a newer app"

    // ---- its work
    const val work = "Changes"
    const val readAgain = "Refresh"
    const val changedNothing = "No changes."
    const val withCutText = "Refresh: only part of its changes came through, and a part can't be applied."
    const val pastReading = "Too many files to go through one by one. Create a branch with all of it, or leave it."
    const val waitsForEnd = "Its changes can be reviewed once it is completed."
    const val picture = "A picture its browser took"
    fun marksOf(m: WorkMark): String = when (m.kind) {
        WorkMark.Kind.Protected -> "on the project's own list of protected files" + (m.rule?.let { " (${nebrio.talk.Visible.line(it)})" } ?: ""); WorkMark.Kind.RunsByItself -> "your tools run it without asking"
        WorkMark.Kind.AgentsRead -> "agents follow it as instructions"; WorkMark.Kind.MoreRights -> "it may do more than before"; WorkMark.Kind.LinkOut -> "it leads out of the folder"
        WorkMark.Kind.RunsAtThePlace -> "runs by itself once it is pushed"; WorkMark.Kind.PictureTaken -> picture; WorkMark.Kind.Unknown -> "a newer app can say why it is marked"
    }
    fun protection(p: ProtectedList) = when (p) { is ProtectedList.Read -> "The project protects files by ${WordsCommon.plural(p.rules.toLong(), "rule")}"; ProtectedList.None -> "The project has no list of protected files"
        is ProtectedList.Unreadable -> "Look at each file: the project's list of protected files couldn't be read"; is ProtectedList.Unrecognised -> "Look at each file: only a newer app can read the project's list of protected files" }
    fun real(r: RealFolderNow): String = when (r.state) {
        RealFolderNow.State.AsItWas -> "Your folder is as it was when this began"
        RealFolderNow.State.MovedOn -> "Your folder has moved on" + (r.commitsSince?.takeIf { it > 0 }?.let { " by ${WordsCommon.plural(it.toLong(), "commit")}" } ?: "") + ", in other files than these"
        RealFolderNow.State.SameFiles -> "Create a branch instead: ${WordsCommon.plural(r.sameFilesTotal.toLong(), "file")} changed in your folder, too"
        RealFolderNow.State.Gone -> "Your folder isn't there any more"
        RealFolderNow.State.CannotTell, RealFolderNow.State.Unknown -> "Create a branch instead: the state of your folder isn't known"
    }
    const val onTop = "Apply to the folder"
    const val onTopSays = "The files as they are, not committed. Marked ones are left out until you add them."
    const val branch = "Create a branch"
    const val branchSays = "With everything, the marked files too. Nothing in your folder is touched."
    const val bringAsk = "Apply these changes?"
    const val bringYes = "Apply"
    const val discard = "Discard changes"
    const val discardAsk = "Discard these changes?"
    const val discardYes = "Discard"
    const val discarded = "Discarded."
    fun brought(b: Brought) = (if (b.branch != null) "It is in the branch “${nebrio.talk.Visible.line(b.branch)}” now" else "It is in your folder now") + ": ${WordsCommon.plural(b.files.toLong(), "file")}" +
        (if (b.notBrought.isEmpty()) "." else ". Not applied: " + b.notBrought.joinToString(", ") { nebrio.talk.Visible.line(it) } + ".")
    const val nothingChosen = "No file is chosen."
    const val branchName = "Enter a branch name."
    const val onlyAsBranch = "Create a branch instead: more files are marked than fit on this list."
    const val leftOut = "left out"
    const val sinceStart = "Since it started"
    fun inCommit(short: String) = "What commit $short did"
    fun isNew(path: String) = "New: $path"
    fun noLonger(path: String) = "No longer changed: $path"
    fun isOther(path: String) = "Changed further: $path"
    fun moreCommits(n: Int) = WordsCommon.plural(n.toLong(), "more commit", "more commits")
    const val fewerCommits = "It has fewer commits now"
    const val sameLines = "Some files read differently, with as many lines as before"
    const val differs = "Nothing was applied: it has changed since you looked. This is new:"
    const val sameAgain = "Loaded again, and it looks the same. Decide again."
    fun more(n: Int) = "${WordsCommon.count(n.toLong())} more"

    // ---- the patch
    const val patch = "Save as patch"
    const val patchWrong = "The patch was damaged while downloading and wasn't kept. Try again."
    const val patchReady = "The patch is saved."
    const val patchNowhere = "No app on this device can open a patch."
    const val patchCut = "The download was interrupted. Try again."

    // ---- pushing
    const val push = "Push"
    const val pushTitle = "Push changes"
    const val pushOwner = "Push these changes to the project's remote?"
    const val pushYes = "Push"
    const val draft = "Drafted from the session's own words. What is here when you push is what is sent."
    const val runsThere = "These run by themselves as soon as they arrive there:"
    const val hidden = "Invisible characters were removed from the text; ⟨…⟩ marks each spot."
    const val names = "With @ or # in front, these may notify somebody or link to something there:"
    const val changedSincePlace = "Check where it goes: the remote has changed since the session started."
    fun pushCannot(w: PushPlace.Cannot.Why): String = when (w) { PushPlace.Cannot.Why.NoPlace -> "The project has no remote."; PushPlace.Cannot.Why.AddressNotAllowed -> "Nebrio doesn't push to an address like the project's."
        PushPlace.Cannot.Why.NoGit -> "There is no git on the computer."; PushPlace.Cannot.Why.CannotTell -> "The project's remote couldn't be found out."; PushPlace.Cannot.Why.Unknown -> pushUnknown }
    const val pushUnknown = "A newer app may be able to push this."
    fun pullCannot(w: PushPlace.Pull.Cannot.Why): String = when (w) { PushPlace.Pull.Cannot.Why.NoTool -> "For a pull request the computer needs gh or glab, and has neither."; PushPlace.Pull.Cannot.Why.NotSignedIn -> "For a pull request, sign in to gh or glab on the computer first."
        PushPlace.Pull.Cannot.Why.HostNotKnown -> "Open the pull request on the site itself: Nebrio can do it only where gh or glab can."; PushPlace.Pull.Cannot.Why.Unknown -> pullUnknown }
    const val pullUnknown = "A newer app may be able to open a pull request here."
    const val pushTitleMissing = "Enter a title."
    const val asTheyAre = "Its own commits, as they are"
    const val one = "One commit, with your title and text"
    const val asTheyAreLeaveOut = "Its own commits go whole. To leave a file out, choose one commit."
    fun pushed(p: Pushed) = "It is at ${nebrio.talk.Visible.line(p.host)} now, as “${nebrio.talk.Visible.line(p.branch)}”." + (p.pull?.let { " So is pull request ${it.number}." } ?: "") + (p.pullFailed?.let { " " + pullFailed(it.why) } ?: "")
    fun pullFailed(w: Pushed.Why) = when (w) { Pushed.Why.Refused -> "The pull request wasn't taken there; the branch was."; Pushed.Why.NoAnswer -> "Check there whether the pull request was created; no answer arrived."
        Pushed.Why.Other, Pushed.Why.Unknown -> "The branch arrived, the pull request didn't." }
    const val pushNotKnown = "It may have arrived or not. Look there first; it isn't sent twice by itself."
    const val pushReading = "Checking what would be pushed…"
    fun author(who: String) = "Author: $who"
    const val pullOpen = "Open a pull request"
    fun pushGoes(place: String, branch: String) = "$place, as “$branch”"
    const val pushAsk = "Push these changes?"
    const val pushing = "Pushing. You can leave this page."

    // ---- room
    const val keptTitle = "Copies and packages"
    // ---- the copies, in two groups (DESIGN §10.33): judged by where their work is, never by age
    const val copiesDone = "Applied to your folders"
    const val copiesOnly = "Changes that are nowhere else"
    /** Neither of the two yet: their sessions still work in them. */
    const val copiesInUse = "Still in use"
    fun throwAll(n: Int, bytes: Long?) = (if (n == 1) "Delete this one" else "Delete all $n") + (bytes?.let { ", ${WordsCommon.size(it)}" } ?: "")
    fun diskFree(free: Long, kept: Long) = "${WordsCommon.size(free)} free on the disk. The computer keeps ${WordsCommon.size(kept)} of it for itself."
    /** After an end whose work was brought over: offered once. */
    const val copyDone = "Its changes are in your folder now. The copy isn't needed any more."
    const val throwCopy = "Delete the copy"
    const val keepCopy = "Keep for now"
    const val throwAsk = "Delete these copies?"
    const val throwYes = "Delete"
    fun freed(d: KeptDiscarded) = "${WordsCommon.size(d.freedBytes)} freed." + (if (d.left > 0) " ${WordsCommon.plural(d.left.toLong(), "copy", "copies")} kept: in use, or not applied after all." else "")
    fun copyWork(w: CopyWork): String = when (w) {
        CopyWork.Running -> "Its session is still there"; CopyWork.NothingChanged -> "Nothing was changed in it"
        is CopyWork.Back -> when (w.how) { CopyWork.Back.How.Committed -> "Applied and committed"; CopyWork.Back.How.InFiles -> "Applied, in your files"; CopyWork.Back.How.Unknown -> "Applied" }
        is CopyWork.NotBack -> "Not applied: ${WordsCommon.plural(w.files.toLong(), "file")}, ${WordsCommon.plural(w.commits.toLong(), "commit")}" + if (w.pushed) ", but pushed" else ""
        is CopyWork.CannotTell -> "May not be applied: not known"; is CopyWork.Unrecognised -> WordsHome.newer
    }
    const val emptyPackages = "Delete kept packages"
    fun oldCopies(days: Int?) = if (days == null) "Kept until you delete them" else "Kept ${WordsCommon.plural(days.toLong(), "day")} after their changes were applied"
    fun onlyIn(folder: String) = "Only for $folder"

    // ---- how much disk and memory (PROTOCOL §11.20)
    const val roomTitle = "Disk and memory"
    const val roomDisk = "Disk limit for each"
    const val roomMemory = "Memory limit for each"
    const val roomDiskSays = "Counts all it writes. When it is reached, the session ends and its work is kept."
    const val roomMemorySays = "Applies from the next start."
    const val roomOwnMachine = "The total memory is set in Docker."
    fun size(s: RoomSize): String = when (s) { is RoomSize.UpTo -> "${s.gb} GB"; RoomSize.NoLimit -> "No limit"; is RoomSize.Unrecognised -> setByNewer }
    /** Beside a size of memory: how many that fill it are possible at once. */
    fun fits(n: Int) = if (n == 0) "More than this computer has" else "$n at once"
    fun memoryFree(m: IsolatedRoom.Memory) = "${WordsCommon.size(m.freeBytes)} of ${WordsCommon.size(m.totalBytes)} memory are free."
    /** In the form: what the server is set to, unless this one gets another size. */
    fun diskAsSet(s: RoomSize) = "Default (${size(s)})"
    /** "7.3 of 10 GB". Not counted yet is said as that, never as nothing. */
    fun used(r: SealedRoom): String = when (val b = r.usedBytes) {
        null -> "Not counted yet"
        else -> (r.disk as? RoomSize.UpTo)?.let { "${gigabytes(b)} of ${it.gb} GB" } ?: "${WordsCommon.size(b)} on the disk"
    }
    private fun gigabytes(b: Long): String = (b / GB).let { if (it < 0.05) "0" else String.format(java.util.Locale.UK, "%.1f", it).removeSuffix(".0") }
    private const val GB = 1024.0 * 1024 * 1024
    const val sessionRoomTitle = "Disk and memory"
    const val roomMost = "Largest"
    fun memoryStops(m: SealedRoom.MemoryStops): String = "It ran short of memory${if (m.times > 1) " ${WordsCommon.plural(m.times.toLong(), "time")}, last" else ""} with ${nebrio.talk.Visible.line(m.program.text)}, which was stopped"
    fun heldOff(names: List<String>) = "Runs without ${WordsCommon.plural(names.size.toLong(), "setting")} of the project: ${WordsHome.names(names.map(nebrio.talk.Visible::line))}"
    const val moreRoom = "Raise the limit"
    fun memoryOf(s: RoomSize) = if (s == RoomSize.NoLimit) "No limit on its memory" else "Memory: ${size(s)}"
    fun moreRoomGiven(s: RoomSize) = if (s == RoomSize.NoLimit) "It has no disk limit now. Resume it to continue." else "Its limit is ${size(s)} now. Resume it to continue."
    const val moreRoomSays = "Then resume it: it continues in the same copy."
    /** A start or a pick-up that has to wait first: it is in the line, with the task or the message it was given. */
    fun startWaits(w: StartWaits): String = waitsFor(w.waitsFor, null) + ". It starts by itself, with your task."
}
