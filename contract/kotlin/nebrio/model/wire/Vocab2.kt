/** More open sets of words, each tied to its enum or known list (as [V]). */
package nebrio.model.wire

import nebrio.model.changes.ChangeHow
import nebrio.model.changes.ChangePlace
import nebrio.model.changes.Incomplete
import nebrio.model.schedules.ScheduleRun
import nebrio.model.schedules.ScheduleState
import nebrio.model.sealed.Finding
import nebrio.model.sealed.SealedLook
import nebrio.model.sealed.SealedStatus

internal object V2 {
    // common
    val wouldAsk = Known("confirmation", "own_questions", "trust").words

    // changes
    val changeHow = Words(ChangeHow.entries.toTypedArray(), { it.wire }, ChangeHow.Unknown)
    val placeAccess = Words(ChangePlace.Access.entries.toTypedArray(), { it.wire }, ChangePlace.Access.Unknown)
    val incompleteWhy = Words(Incomplete.Why.entries.toTypedArray(), { it.wire }, Incomplete.Why.Unknown)

    // schedules
    val runResult = Words(ScheduleRun.Result.entries.toTypedArray(), { it.wire }, ScheduleRun.Result.Unknown)
    val dueFor = Words(ScheduleState.Due.WaitingFor.entries.toTypedArray(), { it.wire }, ScheduleState.Due.WaitingFor.Unknown)
    val stoppedWhy = Words(ScheduleState.Stopped.Why.entries.toTypedArray(), { it.wire }, ScheduleState.Stopped.Why.Unknown)
    val endedWhy = Words(ScheduleState.Ended.Why.entries.toTypedArray(), { it.wire }, ScheduleState.Ended.Why.Unknown)

    // sealed
    val containerState = Words(SealedStatus.Container.State.entries.toTypedArray(), { it.wire }, SealedStatus.Container.State.Unknown)
    val imageState = Words(SealedStatus.Image.State.entries.toTypedArray(), { it.wire }, SealedStatus.Image.State.Unknown)
    val tokenState = Words(SealedStatus.SignIn.State.entries.toTypedArray(), { it.wire }, SealedStatus.SignIn.State.Unknown)
    val findingKind = Words(Finding.Kind.entries.toTypedArray(), { it.wire }, Finding.Kind.Unknown)
    val lookWhy = Words(SealedLook.Incomplete.Why.entries.toTypedArray(), { it.wire }, SealedLook.Incomplete.Why.Unknown)

    // setup
    val toolServerScope = Known("local", "project", "user").words
    val pluginScope = Known("project", "user").words
    val transport = Known("http", "sse").words
    val detailsWhy = Known("failed", "no_running_session", "not_approved", "off").words
    val signInFailedWhy = Known("cancelled", "refused", "timed_out", "wrong_address", "other").words

    // requests
    val notesOf = Known("app", "server").words
}
