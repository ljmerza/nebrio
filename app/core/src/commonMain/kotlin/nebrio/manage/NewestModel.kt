package nebrio.manage

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.StateFlow
import nebrio.isolated.FormSwitch
import nebrio.model.common.ServerKey
import nebrio.model.wire.ChangeSetting
import nebrio.sending.Announced
import nebrio.talk.Offer

object WordsNewestModel {
    const val saved = "Saved."
    const val newest = "Use the newest model after a restart"
    const val newestSays = "Changing models uses more of your limit: the next message reads the whole conversation again. Sessions whose model you chose yourself keep it."
}

/** The switch for the newest model, with what it costs. Null picture: nothing is known of the server yet. */
class NewestModelScreen internal constructor(private val link: ServerLink, val server: ServerKey, parent: CoroutineScope) : ScreenMind(parent) {
    private val doing = Doing(scope, link, server)
    private val view = link.viewOrNull(server)
    val picture: StateFlow<NewestModelPicture?> = scope.picture(view, doing.presses) { v, _ -> v?.picture?.settings?.newestModel?.let { on -> val doing = doing.still()
        NewestModelPicture(FormSwitch(WordsNewestModel.newest, WordsNewestModel.newestSays, on, if (!v.live) Offer.no(WordsCommon.notConnected(v.name)) else if (doing.of("newest").busy) Offer(false, null) else Offer.Yes), doing.of("newest")) } }
    fun set(on: Boolean) { val p = picture.value ?: return; if (p.switch.offer.can && p.switch.on != on) doing.go("newest", { WordsNewestModel.saved }, { Triple(WordsNewestModel.newest, WordsCommon.turnItOn, WordsCommon.keepAsIs) }) { c -> link.act(server, c) { id, y -> ChangeSetting(id, Announced.NewestModel, on, y) } } }
}
@Immutable data class NewestModelPicture(val switch: FormSwitch, val press: Press)
