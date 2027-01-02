/**
 * How much an isolated session may reach (`ts/reach.ts`; PROTOCOL.md §11.12): the two choices that take reach
 * away, and what a session tried to reach and couldn't.
 */
package nebrio.model.sealed

import androidx.compose.runtime.Immutable
import nebrio.model.common.At
import nebrio.model.common.ShortText

/** What is left to one that reaches less. Never changes while it runs, nor when it is started again. */
@Immutable
data class SealedLess(
    val network: Network, val clean: Clean,
    /** There exactly when [network] is [Network.Places]. */
    val places: SealedPlaces? = null,
    /** Only these of the person's connected tools; null: as ever. */
    val tools: List<String>? = null,
) {
    enum class Network(val wire: String) { MakerOnly("maker_only"), Places("places"), InternetOnly("internet_only"), HomeNetwork("home_network"), Unknown("") }
    enum class Clean(val wire: String) { No("no"), OwnLeftOut("own_left_out"), ProjectLeftOutToo("project_left_out_too"), Unknown("") }

    val noInternet: Boolean get() = network == Network.MakerOnly
    /** An ordinary start is said without [SealedLess]: a form with neither choice sends none. */
    val takesSomethingAway: Boolean get() = network == Network.MakerOnly || network == Network.Places || clean != Clean.No || tools != null

    companion object {
        /** The `network` of every start and session that has a [SealedLess]. Alone, it is shown as "reaches less than usual". */
        const val NetworkWord = "less"
    }
}

/** [times]: every try that was seen; 0: none was. [places]: the most tried, at most 20; names are the session's words, never links. */
@Immutable
data class SealedTried(val times: Int, val places: List<Place>) {
    @Immutable data class Place(val kind: Kind, val name: ShortText, val times: Int)
    enum class Kind(val wire: String) { Address("address"), MakersWeb("makers_web"), Unknown("") }
}

/** [lists]: ids of [PlaceList]s, all of each. [names]: `name` or `name:port`, each by itself. */
@Immutable
data class SealedPlaces(val lists: List<String>, val names: List<String>)

/** When it ends by itself after its last word. */
sealed interface SealedFinish {
    data class After(val minutes: Int) : SealedFinish
    data object Never : SealedFinish
    data class Unrecognised(val kind: String) : SealedFinish
}

/** What stands ready inside (`isolated_images`). */
enum class SealedImage(val wire: String) { Small("small"), WithTools("with_tools"), Unknown("") }

/** What a start says besides (`isolated_choices`; [browser]: `isolated_browser`). null: not said. [presetId]: for its name only. */
@Immutable
data class SealedStartMore(val minutes: Int? = null, val finish: SealedFinish? = null, val browser: Boolean? = null, val presetId: String? = null, val image: SealedImage? = null, /** With `isolated_room`. null: as the server is set. */ val disk: RoomSize? = null)

/** What is said of a session that runs or ran. [moreMinutes] null: it has no end by time, or has ended. */
@Immutable
data class SealedRunMore(
    val finish: SealedFinish? = null, val finishesAt: At? = null, val moreMinutes: Int? = null, val browser: Boolean? = null, val preset: String? = null,
    val mayReach: List<String>? = null, val reached: SealedReached? = null, val overBecause: OverBecause? = null, val signIn: SignIn? = null, val image: SealedImage? = null,
    val room: SealedRoom? = null, /** It reaches its maker alone, and what it says there isn't read. */ val makerUnread: Boolean? = null,
    /** Names of the project's settings it runs without. null: none. */ val heldOff: List<String>? = null,
) {
    /** [Box]: what runs inside can use the sign-in. [KeyOutside]: the person's own API key, put on outside. null: not said. */
    enum class SignIn(val wire: String) { Box("box"), KeyOutside("key_outside"), Unknown("") }
    enum class OverBecause(val wire: String) {
        Finished("finished"), TimeUp("time_up"), Stopped("stopped"), NobodyWaited("nobody_waited"), Broke("broke"),
        RoomUsedUp("room_used_up"), ComputerFull("computer_full"), MemoryUsedUp("memory_used_up"), GaveWay("gave_way"), Unknown("");
        /** Shown and written to like one that waits for a word: sending picks it up first (DESIGN.md §10.34). */
        val asIfItWaited: Boolean get() = this == GaveWay
    }
}

/** The unusual first. [complete] false: "at least". Names are the session's words, never links. */
@Immutable
data class SealedReached(val places: List<Place>, val placesTotal: Int, val sentBytes: Long, val refusedTimes: Int, val complete: Boolean, val at: At) {
    @Immutable
    data class Place(
        val kind: Kind, val name: ShortText, val times: Int, val refused: Int, val sentBytes: Long, val gotBytes: Long, val why: Why?, val unusual: List<Unusual>,
    )
    enum class Kind(val wire: String) { Address("address"), Maker("maker"), Package("package"), Place("place"), Unknown("") }
    enum class Why(val wire: String) {
        AnotherName("another_name"), MakersWeb("makers_web"), NameHidden("name_hidden"), NoInternet("no_internet"),
        NotOnList("not_on_list"), NotOnlyFetching("not_only_fetching"), PrivateAddress("private_address"),
        SignInElsewhere("sign_in_elsewhere"), ThisComputer("this_computer"), Unknown("")
    }
    /** One only a newer server knows still puts its place first. */
    enum class Unusual(val wire: String) { ByAddress("by_address"), MuchSent("much_sent"), NeverBefore("never_before"), OddName("odd_name"), OftenRefused("often_refused"), Unknown("") }
}
