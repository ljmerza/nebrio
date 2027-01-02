/** The open sets of words on the wire, each tied to its enum (or, where the model keeps the raw word, to its known list). */
package nebrio.model.wire

import nebrio.model.accounts.AccountHindrance
import nebrio.model.accounts.Caution
import nebrio.model.accounts.KeptCurrent
import nebrio.model.accounts.KeyCheck
import nebrio.model.accounts.ProviderKind
import nebrio.model.accounts.ProviderHindrance
import nebrio.model.accounts.SignIn
import nebrio.model.accounts.WindowKind
import nebrio.model.asks.AnswerKind
import nebrio.model.asks.RuleScope
import nebrio.model.chat.StepState
import nebrio.model.chat.WorkKind
import nebrio.model.common.AgentKind
import nebrio.model.common.AtStake
import nebrio.model.common.Confirmation
import nebrio.model.common.WontOpen
import nebrio.model.common.Refusal
import nebrio.model.common.SessionMove
import nebrio.model.common.SettledBy
import nebrio.model.common.SettledOutcome
import nebrio.model.connection.AppOffer
import nebrio.model.connection.Battery
import nebrio.model.connection.Feature
import nebrio.model.connection.MachineCan
import nebrio.model.connection.MachineKind
import nebrio.model.connection.Platform
import nebrio.model.connection.ServerUpdate
import nebrio.model.files.Access
import nebrio.model.files.FileEntry
import nebrio.model.sessions.WhatNext
import nebrio.model.sessions.Control
import nebrio.model.sessions.FolderAccess
import nebrio.model.sessions.HelperState
import nebrio.model.sessions.NameSource
import nebrio.model.sessions.Place
import nebrio.model.sessions.PutRightFirst
import nebrio.model.sessions.QueuedMessage
import nebrio.model.sessions.SessionState
import nebrio.model.sessions.SessionSummary
import nebrio.model.sessions.Wall
import nebrio.model.setup.Counts
import nebrio.model.setup.Level
import nebrio.model.setup.Risk
import nebrio.model.setup.SetupFile

/** A known list for a word the model keeps raw (as a String). */
internal class Known(vararg words: String) {
    val words: Words<String> = Words(arrayOf(*words), { it }, "")
}

internal object V {
    // common
    val agent = Words(AgentKind.entries.toTypedArray(), { it.wire }, AgentKind.Unknown)
    val settledBy = Words(SettledBy.entries.toTypedArray(), { it.wire }, SettledBy.Unknown)
    val settledOutcome = Words(SettledOutcome.entries.toTypedArray(), { it.wire }, SettledOutcome.Unknown)
    val stakeNotKnown = Words(AtStake.NotKnown.entries.toTypedArray(), { it.wire }, AtStake.NotKnown.Unknown)
    val safer = Words(AtStake.Safer.entries.toTypedArray(), { it.wire }, AtStake.Safer.Unknown)
    val moveHow = Words(SessionMove.How.entries.toTypedArray(), { it.wire }, SessionMove.How.Unknown)
    val moveOld = Words(SessionMove.Old.entries.toTypedArray(), { it.wire }, SessionMove.Old.Unknown)
    val fileWhy = Words(WontOpen.Why.entries.toTypedArray(), { it.wire }, WontOpen.Why.Unknown)
    val allowIn = Words(WontOpen.AllowIn.entries.toTypedArray(), { it.wire }, WontOpen.AllowIn.Unknown)
    val confirmationKind = Words(Confirmation.Kind.entries.toTypedArray(), { it.wire }, Confirmation.Kind.Unknown)
    val cause = Words(Refusal.Cause.entries.toTypedArray(), { it.wire }, Refusal.Cause.Unknown)
    val retry = Words(Refusal.Retry.entries.toTypedArray(), { it.wire }, Refusal.Retry.Unknown)
    val updateSide = Words(Refusal.UpdateSide.entries.toTypedArray(), { it.wire }, Refusal.UpdateSide.Unknown)
    val limitUnit = Known("accounts", "bytes", "characters", "files", "per_hour", "schedules", "waiting").words

    // connection
    val machine = Words(MachineKind.entries.toTypedArray(), { it.wire }, MachineKind.Unknown)
    val platform = Words(Platform.entries.toTypedArray(), { it.wire }, Platform.Unknown)
    val power = Words(Battery.Reading.Power.entries.toTypedArray(), { it.wire }, Battery.Reading.Power.Unknown)
    val feature = Words(Feature.entries.toTypedArray(), { it.wire }, Feature.Unknown)
    val sealedWhy = Words(MachineCan.Sealed.Impossible.Why.entries.toTypedArray(), { it.wire }, MachineCan.Sealed.Impossible.Why.Unknown)
    val offerSource = Words(AppOffer.Source.entries.toTypedArray(), { it.wire }, AppOffer.Source.Unknown)
    val selfUpdateWhy = Words(ServerUpdate.Switch.Impossible.Why.entries.toTypedArray(), { it.wire }, ServerUpdate.Switch.Impossible.Why.Unknown)
    val updateNow = Words(ServerUpdate.Now.entries.toTypedArray(), { it.wire }, ServerUpdate.Now.Unknown)
    val updateFailureWhy = Known("bad_release", "computer_too_old", "did_not_start", "no_connection", "no_room", "not_permitted").words

    val noticeKind = Known("changed_outside", "internet_off", "newer_version", "not_sent", "set_aside").words

    // sessions
    val needsBy = Words(SessionState.Waiting.By.entries.toTypedArray(), { it.wire }, SessionState.Waiting.By.Unknown)
    val workingBecause = Words(SessionState.Working.Because.entries.toTypedArray(), { it.wire }, SessionState.Working.Because.Unknown)
    val restingOutcome = Words(SessionState.Resting.Outcome.entries.toTypedArray(), { it.wire }, SessionState.Resting.Outcome.Unknown)
    val place = Words(Place.entries.toTypedArray(), { it.wire }, Place.Unknown)
    val control = Words(Control.entries.toTypedArray(), { it.wire }, Control.Unknown)
    val nameSource = Words(NameSource.entries.toTypedArray(), { it.wire }, NameSource.Unknown)
    val folderAccess = Words(FolderAccess.entries.toTypedArray(), { it.wire }, FolderAccess.Unknown)
    val queueWhere = Words(QueuedMessage.Where.entries.toTypedArray(), { it.wire }, QueuedMessage.Where.Unknown)
    val heldBecause = Words(QueuedMessage.HeldBecause.entries.toTypedArray(), { it.wire }, QueuedMessage.HeldBecause.Unknown)
    val modelWallWhy = Words(Wall.Model.Why.entries.toTypedArray(), { it.wire }, Wall.Model.Why.Unknown)
    val sealedNetwork = Words(SessionSummary.Sealed.Network.entries.toTypedArray(), { it.wire }, SessionSummary.Sealed.Network.Unknown)
    val helperState = Words(HelperState.entries.toTypedArray(), { it.wire }, HelperState.Unknown)
    val carryAfter = Words(WhatNext.After.entries.toTypedArray(), { it.wire }, WhatNext.After.Unknown)
    val putRightFirst = Words(PutRightFirst.entries.toTypedArray(), { it.wire }, PutRightFirst.Unknown)
    val pullWhy = Known("changes_asked", "failing_check", "review_not_given").words
    val refusedBy = Known("agent_judgement", "time_ran_out").words
    val ruleList = Known("allow", "ask", "deny").words
    val ruleFrom = Known("managed", "command_line", "session", "local", "project", "user").words
    val rulesNotReadFrom = Known("managed", "local", "project", "user").words
    val ruleIgnored = Known("faulty", "managed_only").words
    val toolServerState = Known("connected", "failed", "needs_sign_in", "off", "pending").words
    val toolServerFrom = Known("managed", "local", "project", "user", "plugin").words
    val commandFrom = Known("agent", "own", "plugin", "project", "tool_server").words
    val historyOutcome = Known("computer_went_down", "done", "failed", "stopped", "taken_off").words
    val speaker = Known("agent", "person").words
    val whySource = Known("agent", "inferred").words
    val goneWhy = Known("deleted", "ended", "moved", "taken_off").words
    val returnedWhy = Known("copy_unwanted", "may_have_arrived", "queue_emptied_by_stop", "refused_by_agent", "rename_not_taken", "session_ended").words
    val sideState = Known("answered", "answered_elsewhere", "answering", "failed").words
    val delivered = Known("agent_queue", "copied", "kept", "later", "typed").words
    val allowManyResult = Known("allowed", "already_settled", "gone", "not_eligible").words

    // asks
    val ruleScope = Words(RuleScope.entries.toTypedArray(), { it.wire }, RuleScope.Unknown)
    val answerKind = Words(AnswerKind.entries.toTypedArray(), { it.wire }, AnswerKind.Unknown)
    val via = Known("app", "desktop", "notification", "widget").words

    // accounts
    val caution = Words(Caution.entries.toTypedArray(), { it.wire }, Caution.Unknown)
    val windowKind = Words(WindowKind.entries.toTypedArray(), { it.wire }, WindowKind.Unknown)
    val providerKind = Words(ProviderKind.entries.toTypedArray(), { it.wire }, ProviderKind.Unknown)
    val providerTrouble = Words(ProviderHindrance.Kind.entries.toTypedArray(), { it.wire }, ProviderHindrance.Kind.Unknown)
    val endsPrecision = Known("minute", "second").words
    val fineVia = Known("api_billing", "plan").words
    val allowanceTrust = Known("fresh", "old").words
    val notMeasurable = Known("held", "no_plan", "signed_out", "turned_off").words
    val notReady = Known("not_installed", "too_old", "turned_off", "unreachable", "signed_out", "held").words
    val updateResult = Known("changed", "failed", "unchanged").words
    val updateStanding = Known("behind", "cannot_tell", "current").words
    val updateHow = Known("elsewhere", "itself", "switch", "tap").words
    val updatesItself = Known("cannot_tell", "no", "yes").words
    val keepCurrentWhy = Known("cannot_tell", "container", "no_updater").words
    val keptCurrent = Words(KeptCurrent.entries.toTypedArray(), { it.wire }, KeptCurrent.Unknown)
    val companion = Known("copilot").words
    val signInWhy = Words(AccountHindrance.SignIn.Why.entries.toTypedArray(), { it.wire }, AccountHindrance.SignIn.Why.Unknown)
    val heldBy = Words(AccountHindrance.Held.By.entries.toTypedArray(), { it.wire }, AccountHindrance.Held.By.Unknown)
    val payErrand = Words(AccountHindrance.Pay.Errand.entries.toTypedArray(), { it.wire }, AccountHindrance.Pay.Errand.Unknown)
    val waitWindow = Words(AccountHindrance.Wait.Window.entries.toTypedArray(), { it.wire }, AccountHindrance.Wait.Window.Unknown)
    val keyNotTried = Words(KeyCheck.KeyUntried.Why.entries.toTypedArray(), { it.wire }, KeyCheck.KeyUntried.Why.Unknown)
    val signInEnded = Words(SignIn.Step.Ended.Why.entries.toTypedArray(), { it.wire }, SignIn.Step.Ended.Why.Unknown)
    val reportPeriod = Known("fortnight", "year").words
    val stepSort = Known("changes", "commands", "reading", "web", "other").words
    val signInKind = Known("api_billing", "plan").words
    val memoryWhy = Known("just_condensed", "not_known").words
    val costUnsaid = Known("codex", "no_price", "other_provider").words

    // chat
    val workKind = Words(WorkKind.entries.toTypedArray(), { it.wire }, WorkKind.Unknown)
    val stepState = Words(StepState.entries.toTypedArray(), { it.wire }, StepState.Unknown)
    val personFrom = Known("desktop", "phone", "scheduled", "terminal").words
    val askKind = Known("outside", "plan", "question", "tool").words
    val helperEntryState = Known("running", "succeeded", "failed", "stopped", "ended_unknown").words
    val eventWhat = Known(
        "account_notice", "condensed", "copied_from", "limit_lifted", "limit_reached", "message_returned",
        "model_changed", "moved_from", "not_sent", "retrying", "set_aside", "started_again", "stopped", "went_back_here",
    ).words
    val eventBy = Known("agent_software", "other_session", "person").words

    // files
    val entryKind = Words(FileEntry.Kind.entries.toTypedArray(), { it.wire }, FileEntry.Kind.Unknown)
    val root = Known("home", "projects").words
    val privateKind = Known("plan", "scratch_picture").words

    // setup
    val counts = Words(Counts.entries.toTypedArray(), { it.wire }, Counts.Unknown)
    val countsRaw = Known("new_sessions", "next_command", "next_update", "now", "restart").words
    val risk = Words(Risk.entries.toTypedArray(), { it.wire }, Risk.Unknown)
    val level = Words(Level.entries.toTypedArray(), { it.wire }, Level.Unknown)
    val levelRaw = Known("managed", "local", "project", "user", "codex_config").words
    val textLevel = Known("local", "project", "user").words
    val fileState = Words(SetupFile.State.entries.toTypedArray(), { it.wire }, SetupFile.State.Unknown)
    val everydayKey = Known("default_caution", "default_model", "effort", "effort_for_model", "folder_freedom", "update_channel", "web_search").words
    val setupToolState = Known("connected", "failed", "needs_sign_in", "not_approved", "off", "pending").words
    val approval = Known("approved", "declined", "waiting").words
    val skillState = Known("name_only", "off", "on", "user_only").words
    val fixedBy = Known("author", "organisation", "plugin").words

    // requests and answers
    val setting = Known("agents_no_internet", "continue_after_signin", "isolated_internet", "newest_model", "sealed", "sealed_command", "sealed_home_network", "self_update", "with_codex").words
    val sealedNet = Known("home_network", "internet_only", "less").words
    val goOnAction = Known("leave_it", "now", "when_clear").words
    val taken = Known("later", "now").words
    val checkKind = Words(arrayOf(ProviderKind.OpenRouter, ProviderKind.AnthropicKey, ProviderKind.AnthropicCompatible), { it.wire }, ProviderKind.Unknown)

    // terminal
    val sizeFrom = Known("computer", "other_device", "this_device").words
    val terminalEnded = Known("closed_unwatched", "device_removed", "server_stopping", "session_ended").words
}
