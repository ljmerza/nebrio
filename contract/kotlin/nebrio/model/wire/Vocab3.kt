/** Further open sets of words, each tied to its enum or known list (as [V] and [V2]). */
package nebrio.model.wire

import nebrio.model.accounts.AccountsOfAgent
import nebrio.model.accounts.EntryKind
import nebrio.model.accounts.EntryState
import nebrio.model.accounts.Service
import nebrio.model.accounts.Shared
import nebrio.model.accounts.SharedPart
import nebrio.model.accounts.SignedIn
import nebrio.model.accounts.SigningIn
import nebrio.model.asks.Ask
import nebrio.model.asks.TerminalMenu
import nebrio.model.sealed.AnsweredAlone
import nebrio.model.sealed.BroughtHow
import nebrio.model.sealed.CopyWork
import nebrio.model.sealed.InPlaceOf
import nebrio.model.sealed.IsolatedNote
import nebrio.model.sealed.IsolatedWorkflows
import nebrio.model.sealed.LeftWork
import nebrio.model.sealed.OwnQuestion
import nebrio.model.sealed.PlaceList
import nebrio.model.sealed.PushPlace
import nebrio.model.sealed.Pushed
import nebrio.model.sealed.RealFolderNow
import nebrio.model.sealed.SealedImage
import nebrio.model.sealed.SealedLess
import nebrio.model.sealed.SealedReached
import nebrio.model.sealed.SealedRunMore
import nebrio.model.sealed.SealedTried
import nebrio.model.sealed.TurnedOutcome
import nebrio.model.sealed.SealedWaiting
import nebrio.model.sealed.WaitsFor
import nebrio.model.sealed.WorkMark
import nebrio.model.sessions.BoardRow
import nebrio.model.sessions.AwaitedKind
import nebrio.model.sessions.AwaitedList
import nebrio.model.sessions.AwaitedThing
import nebrio.model.sessions.ToolCallNow
import nebrio.model.speech.SpeechFrame
import nebrio.model.speech.SpeechStatus

internal object V3 {
    // isolated sessions
    val couldNotStart = Words(SealedWaiting.State.CouldNotStart.Why.entries.toTypedArray(), { it.wire }, SealedWaiting.State.CouldNotStart.Why.Unknown)
    val waitsFor = Words(WaitsFor.entries.toTypedArray(), { it.wire }, WaitsFor.Unknown)
    /** An answer names what doesn't pass by itself in a moment. */
    val startWaits = Words(arrayOf(WaitsFor.Memory), { it.wire }, WaitsFor.Unknown)
    val notKept = Words(LeftWork.NotKept.Why.entries.toTypedArray(), { it.wire }, LeftWork.NotKept.Why.Unknown)
    val answeredHow = Words(AnsweredAlone.How.entries.toTypedArray(), { it.wire }, AnsweredAlone.How.Unknown)
    val workMark = Words(WorkMark.Kind.entries.toTypedArray(), { it.wire }, WorkMark.Kind.Unknown)
    /** In a refusal it has changed, so it is never as it was. */
    val realChanged = Words(arrayOf(RealFolderNow.State.MovedOn, RealFolderNow.State.SameFiles, RealFolderNow.State.Gone, RealFolderNow.State.CannotTell), { it.wire }, RealFolderNow.State.Unknown)
    val realState = Words(RealFolderNow.State.entries.toTypedArray(), { it.wire }, RealFolderNow.State.Unknown)
    val broughtHow = Words(BroughtHow.entries.toTypedArray(), { it.wire }, BroughtHow.Unknown)
    val isolatedNote = Words(IsolatedNote.entries.toTypedArray(), { it.wire }, IsolatedNote.Unknown)
    val isolatedWorkflows = Words(IsolatedWorkflows.entries.toTypedArray(), { it.wire }, IsolatedWorkflows.Unknown)
    val turnedOutcome = Words(TurnedOutcome.entries.toTypedArray(), { it.wire }, TurnedOutcome.Unknown)
    val givenHow = Words(InPlaceOf.How.entries.toTypedArray(), { it.wire }, InPlaceOf.How.Unknown)
    val outsideWhat = Words(Ask.Outside.What.entries.toTypedArray(), { it.wire }, Ask.Outside.What.Unknown)
    val outsideNeed = Words(Ask.Outside.Need.entries.toTypedArray(), { it.wire }, Ask.Outside.Need.Unknown)
    val ownQuestion = Words(OwnQuestion.entries.toTypedArray(), { it.wire }, OwnQuestion.Unknown)
    val sealedImage = Words(SealedImage.entries.toTypedArray(), { it.wire }, SealedImage.Unknown)
    val lessNetwork = Words(SealedLess.Network.entries.toTypedArray(), { it.wire }, SealedLess.Network.Unknown)
    val lessClean = Words(SealedLess.Clean.entries.toTypedArray(), { it.wire }, SealedLess.Clean.Unknown)
    val triedKind = Words(SealedTried.Kind.entries.toTypedArray(), { it.wire }, SealedTried.Kind.Unknown)
    val reachedKind = Words(SealedReached.Kind.entries.toTypedArray(), { it.wire }, SealedReached.Kind.Unknown)
    val reachedWhy = Words(SealedReached.Why.entries.toTypedArray(), { it.wire }, SealedReached.Why.Unknown)
    val unusual = Words(SealedReached.Unusual.entries.toTypedArray(), { it.wire }, SealedReached.Unusual.Unknown)
    val overBecause = Words(SealedRunMore.OverBecause.entries.toTypedArray(), { it.wire }, SealedRunMore.OverBecause.Unknown)
    val sealedSignIn = Words(SealedRunMore.SignIn.entries.toTypedArray(), { it.wire }, SealedRunMore.SignIn.Unknown)
    val listKind = Words(PlaceList.Kind.entries.toTypedArray(), { it.wire }, PlaceList.Kind.Unknown)
    val placeHow = Words(PlaceList.How.entries.toTypedArray(), { it.wire }, PlaceList.How.Unknown)
    val placeWarns = Words(PlaceList.Warns.entries.toTypedArray(), { it.wire }, PlaceList.Warns.Unknown)
    val pushOver = Words(PushPlace.Can.Over.entries.toTypedArray(), { it.wire }, PushPlace.Can.Over.Unknown)
    val cannotPush = Words(PushPlace.Cannot.Why.entries.toTypedArray(), { it.wire }, PushPlace.Cannot.Why.Unknown)
    val cannotPull = Words(PushPlace.Pull.Cannot.Why.entries.toTypedArray(), { it.wire }, PushPlace.Pull.Cannot.Why.Unknown)
    val pullWith = Known("gh", "glab").words
    val pushCommits = Known("as_they_are", "one").words
    val moreTimeVia = Known("app", "desktop", "notification").words
    val pullFailed = Words(Pushed.Why.entries.toTypedArray(), { it.wire }, Pushed.Why.Unknown)
    val backHow = Words(CopyWork.Back.How.entries.toTypedArray(), { it.wire }, CopyWork.Back.How.Unknown)

    // sessions
    val callWhere = Words(ToolCallNow.Where.entries.toTypedArray(), { it.wire }, ToolCallNow.Where.Unknown)
    val awaitedKind = Words(AwaitedKind.entries.toTypedArray(), { it.wire }, AwaitedKind.Unknown)
    val awaitedState = Words(AwaitedThing.State.entries.toTypedArray(), { it.wire }, AwaitedThing.State.Unknown)
    val notCounted = Words(AwaitedThing.WhyNot.entries.toTypedArray(), { it.wire }, AwaitedThing.WhyNot.Unknown)
    val agentProgram = Words(AwaitedThing.Program.entries.toTypedArray(), { it.wire }, AwaitedThing.Program.Unknown)
    val cantSee = Words(AwaitedList.CantSee.entries.toTypedArray(), { it.wire }, AwaitedList.CantSee.Unknown)
    val modelFrom = Known("by_hand", "standard").words
    val contextFrom = Known("family", "known").words
    val blockedBy = Words(TerminalMenu.AllowBlocked.By.entries.toTypedArray(), { it.wire }, TerminalMenu.AllowBlocked.By.Unknown)
    val blockedChoice = Words(TerminalMenu.AllowBlocked.Choice.entries.toTypedArray(), { it.wire }, TerminalMenu.AllowBlocked.Choice.Unknown)
    val isolatedState = Words(BoardRow.Isolated.State.entries.toTypedArray(), { it.wire }, BoardRow.Isolated.State.Unknown)

    // accounts
    /** An account in use is always one that is made; only the isolated sessions' sign-in can be missing. */
    val accountState = Words(arrayOf(SignedIn.Yes, SignedIn.No, SignedIn.NotKnown), { it.wire }, SignedIn.Unknown)
    val signedIn = Words(SignedIn.entries.toTypedArray(), { it.wire }, SignedIn.Unknown)
    val sharedPart = Words(SharedPart.entries.toTypedArray(), { it.wire }, SharedPart.Unknown)
    val sharedHow = Words(Shared.How.entries.toTypedArray(), { it.wire }, Shared.How.Unknown)
    val signInFailed = Words(SigningIn.Why.entries.toTypedArray(), { it.wire }, SigningIn.Why.Unknown)
    val cannotAdd = Words(AccountsOfAgent.CannotAdd.Why.entries.toTypedArray(), { it.wire }, AccountsOfAgent.CannotAdd.Why.Unknown)

    val entryKind = Words(EntryKind.entries.toTypedArray(), { it.wire }, EntryKind.Unknown)
    val entryState = Words(EntryState.entries.toTypedArray(), { it.wire }, EntryState.Unknown)
    val serviceKey = Words(Service.Key.entries.toTypedArray(), { it.wire }, Service.Key.Unknown)

    // speech
    val readyBy = Words(SpeechStatus.State.Ready.By.entries.toTypedArray(), { it.wire }, SpeechStatus.State.Ready.By.Unknown)
    val fetchStep = Words(SpeechStatus.State.Fetching.Step.entries.toTypedArray(), { it.wire }, SpeechStatus.State.Fetching.Step.Unknown)
    val fetchFailed = Words(SpeechStatus.State.Failed.Why.entries.toTypedArray(), { it.wire }, SpeechStatus.State.Failed.Why.Unknown)
    val cannotListen = Words(SpeechStatus.State.Cannot.Why.entries.toTypedArray(), { it.wire }, SpeechStatus.State.Cannot.Why.Unknown)
    val takeFailed = Words(SpeechFrame.Failed.Why.entries.toTypedArray(), { it.wire }, SpeechFrame.Failed.Why.Unknown)

    // terminal
    val mouse = Known("all", "drag", "off", "press").words
}
