package nebrio.sending

import nebrio.model.accounts.KeptCurrent
import nebrio.model.asks.MenuPress
import nebrio.model.common.Refusal
import nebrio.model.connection.Feature
import nebrio.model.schedules.ScheduleWhat
import nebrio.model.sealed.ChoicesChange
import nebrio.model.sealed.SealedLess
import nebrio.model.sealed.SealedStartMore
import nebrio.model.wire.AllowFolder
import nebrio.model.wire.ChangeIsolatedChoices
import nebrio.model.wire.ChangeSetting
import nebrio.model.wire.CheckAgentUpdate
import nebrio.model.wire.SetIsolatedNote
import nebrio.model.wire.StartAgentUpdate
import nebrio.model.wire.ChooseInMenu
import nebrio.model.wire.PutSchedule
import nebrio.model.wire.Request
import nebrio.model.wire.Request2
import nebrio.model.wire.StartSession
import nebrio.model.wire.TakeBackFolder

/**
 * The one gate: what a server must have announced (`features`) before a request, or a part of one, is sent to it
 * (PROTOCOL.md §7 and §10). Screens hide what isn't announced; this makes sure of it for every sender at once.
 */
object Announced {
    /** The feature [r] needs; null for what every server takes. */
    fun needs(r: Request<*>): Feature? = when (r) {
        is Request2<*> -> r.feature
        is ChangeSetting -> ofSetting(r.setting)
        is AllowFolder, is TakeBackFolder -> Feature.AllowedFolders
        else -> null
    }

    /**
     * Everything [r] needs: what [needs] says, and what one of its fields needs besides.
     * A field is never left out to get the rest through: without it the start would reach more, or the press mean another thing
     * (PROTOCOL.md §7, §11.12), so the whole request stays here.
     */
    fun needsAll(r: Request<*>): Set<Feature> = buildSet {
        needs(r)?.let(::add)
        when (r) {
            is StartSession -> r.sealed?.let { ofSealed(it.network, it.less, it.more) }
            is PutSchedule -> (r.what as? ScheduleWhat.Start)?.sealed?.let { ofSealed(it.network, it.less, it.more) }
            is ChangeIsolatedChoices -> (r.change as? ChoicesChange.PutPreset)?.what?.let { ofSealed(it.network, it.less, SealedStartMore(it.minutes, it.finish, it.browser, image = it.image)) }
            is CheckAgentUpdate -> if (r.agent == KeptCurrent.Copilot) add(Feature.Copilot)
            is StartAgentUpdate -> if (r.agent == KeptCurrent.Copilot) add(Feature.Copilot)
            is SetIsolatedNote -> if (r.workflows != null) add(Feature.IsolatedByItself)
            is nebrio.model.wire.PickUp -> if (r.noInternet) add(Feature.IsolatedInternet)
            is ChooseInMenu -> if (r.press is MenuPress.Allow) add(Feature.AfterTurnPrompts)
            else -> {}
        }
    }

    private fun MutableSet<Feature>.ofSealed(network: String, less: SealedLess?, more: SealedStartMore?) {
        if (network == SealedLess.NetworkWord || less != null) add(Feature.SealedLess)
        if (less?.places != null || less?.network == SealedLess.Network.Places || less?.tools != null) add(Feature.IsolatedChoices)
        if (more?.minutes != null || more?.finish != null || more?.presetId != null) add(Feature.IsolatedChoices)
        if (more?.browser != null) add(Feature.IsolatedBrowser)
        if (more?.disk != null) add(Feature.IsolatedRoom)
    }

    fun ofSetting(setting: String): Feature? = when (setting) {
        AgentsNoInternet -> Feature.SealedLess
        IsolatedInternet -> Feature.IsolatedInternet
        else -> null
    }

    /** What the sender gets instead of an answer: nothing left this app. */
    fun refusal(): Refusal = Refusal(Refusal.Cause.ServerTooOld, Refusal.Cause.ServerTooOld.wire, "", Refusal.Retry.No, null, null, null, null,
        Refusal.UpdateSide.Server, null, null, null, null, null, null, null, null)

    const val Sealed = "sealed"
    const val SealedHomeNetwork = "sealed_home_network"
    const val SealedCommand = "sealed_command"
    const val NewestModel = "newest_model"
    const val AgentsNoInternet = "agents_no_internet"
    const val IsolatedInternet = "isolated_internet"
}
