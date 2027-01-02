package nebrio.isolated

import nebrio.manage.WordsCommon
import nebrio.model.sealed.PlaceList
import nebrio.model.sealed.RoomSize

/** The form of an isolated start, and a preset's, which is the same: each line says what a choice gives and what it keeps away. */
object WordsIsolatedForm {
    const val internet = "The internet"
    const val internetSays = "Any site. Your home network stays blocked."
    const val places = "Chosen sites only"
    const val placesSays = "Those on the lists you choose, and any you add. Nothing else."
    const val none = "No internet"
    const val noneSays = "Only the maker of the agent, for its answers."
    const val home = "Your home network too"
    const val homeSays = "The other devices in your home, but not the computer it runs on."
    const val withInternetOnly = "Needs the internet."
    const val chosenNothing = "Choose a list, or add a site."
    const val folded = "More"

    const val onCopy = "Work on a copy"
    const val onCopySays = "The project's folder stays untouched until you review the changes and apply them."
    const val clean = "Clean start"
    const val cleanSays = "It gets the task and the folder, without your own instructions and MCP servers."
    const val withoutProject = "Without the project's instructions"
    const val withoutProjectSays = "What the folder itself tells agents is left out."
    const val browser = "Browser"
    const val browserSays = "A new one, signed in nowhere. It can reach only what the session can."
    const val disk = "Disk limit"

    const val fixed = "A newer app has set something here that this one can't show. It stays as it is."
    fun finish(minutes: Int?) = if (minutes == null) "Stay open until its time is up" else "End ${WordsCommon.plural(minutes.toLong(), "minute")} after its last message"

    // ---- what isn't as usual, one after the other on the folded line and in a preset's own
    const val unusualHome = "your home network too"
    const val unusualCopy = "on a copy"
    const val unusualClean = "clean start"
    const val unusualWithoutProject = "clean start without the project's instructions"
    const val unusualBrowser = "with a browser"
    const val unusualTools = "not all of your MCP servers"
    fun unusualDisk(s: RoomSize) = if (s == RoomSize.NoLimit) "no limit on the disk" else "${WordsIsolated.size(s)} on the disk"
    fun mayRead(n: Int) = "may read ${WordsCommon.plural(n.toLong(), "more folder")}"
    fun mayChange(n: Int) = "may change ${WordsCommon.plural(n.toLong(), "more folder")}"

    // ---- a preset in one line
    const val presetInternet = "the internet"
    const val presetHome = "the internet and your home network"
    fun presetPlaces(names: List<String>) = if (names.isEmpty()) "no site yet" else "only " + names.joinToString(", ")
    const val listGone = "a list that is gone"

    // ---- names of sites
    const val nameOnly = "Enter only the name of the site, like docs.example.org."
    const val namePort = "What follows the colon is a port: a number from 1 to 65535."
    const val nameNumber = "A list takes names. This is an address in numbers."
    fun listFull(most: Int) = "A list holds up to $most sites. Remove one, or put this one on another list."
    fun reads(name: String, read: String?) = if (read == null) "$name (stands for signs this app can't show)" else "$name (reads “$read”)"
    fun warns(name: String, w: PlaceList.Warns) = "$name: " + when (w) {
        PlaceList.Warns.AnybodyCanPut -> "anybody can put things there, and see what is sent"
        PlaceList.Warns.SharedAddress -> "shares its address with other sites, which can't be kept apart from it"
        PlaceList.Warns.ManyNames -> "stands for many sites at once"
        PlaceList.Warns.Unknown -> "a newer app has a warning about it"
    }
}
