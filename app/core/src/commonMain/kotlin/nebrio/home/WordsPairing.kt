package nebrio.home

import nebrio.platform.*
import nebrio.connection.LinkFinding
import nebrio.model.connection.Address
import nebrio.model.connection.OfflineReason
import nebrio.model.connection.PairingFailure

/**
 * How a device and a computer come to know each other. Whoever reads this has just installed something and has two things before
 * them, a computer and this device: so the first page says what happens at which of the two, and nothing else.
 */
object WordsPairing {
    const val title = "Nebrio"
    /** What is done over there, then what is done here. */
    fun steps(command: String) = listOf(
        "At the computer with your agents: install Nebrio, then type “$command”. A square code appears and stays for ${nebrio.connection.PairingLinks.CodeMinutes} minutes.",
        "On this phone: hold the camera to it.",
    )
    const val getServer = "Where to get Nebrio for that computer"
    const val scan = "Hold the camera to the code"
    const val paste = "I have a link"
    const val desktopField = "The link from that computer"
    const val desktopFieldHint = "Under the square code"
    const val pair = "Pair"
    const val settings = "Settings"
    const val cameraRefused = "The link under the square code does the same, without a camera."
    const val cameraFailed = "The camera doesn't start. Take the link under the square code instead."
    const val noCamera = "No camera here, so take the link under the square code."
    const val scanning = "The square code goes in here"
    const val scanningHint = "Nothing to press: it is read as soon as it is sharp."
    const val pasteTitle = "Pair by link"
    const val pasteHint = "The link under the square code"
    const val clipboardHadNoLink = "What you copied last isn't a pairing link. Paste the link here."
    /** The copied link lies in the box; pairing waits for the press, since a code works once. */
    fun clipboardHadLink(name: String) = "From what you copied: a link of “$name”. Is that the one?"
    fun tooLong(limit: Int) = "A pairing link has fewer than ${"%,d".format(limit)} characters. This was more, so it wasn't read."
    const val cancel = "Cancel"
    const val back = "Back"
    const val tryAgain = nebrio.manage.WordsCommon.tryAgain
    const val scanAnother = "Read a new code"
    const val pasteAnother = "Paste a new link"
    const val ok = "Close"

    fun looking(name: String) = "Connecting to $name…"
    fun sendingCode(name: String) = "$name checks the code…"
    fun paired(name: String) = "Paired with $name"
    fun pairedAgain(name: String) = "Paired with $name again. What this device kept of it is still here."
    fun pairingSpoken(name: String, desktop: Boolean) = "Pairing with $name. ${if (desktop) "Press" else "Double-tap"} Cancel to stop."

    const val toItsSessions = "Show sessions"

    // ---- asked once, on the page that says it is paired
    const val notificationsTitle = "Allow notifications?"
    const val notificationsWhy = "An agent with a question gets no further until you answer. If Nebrio may send notifications, you hear of it wherever you are."
    const val notificationsAllow = "Allow"
    const val notificationsNotNow = "Not now"

    // ---- the question for a link from outside
    const val questionTitle = "Did you ask for this pairing?"
    fun questionClaim(name: String) = "A link wants to pair this device with a computer that calls itself “$name”."
    const val questionHonesty = "Say yes only if you had that code shown yourself, just now, on a computer of yours. Whether the name is true, Nebrio can't tell."
    const val questionWhere = "The code would go to"
    fun address(a: Address) = if (a.host.contains(':')) "[${a.host}]:${a.port}" else "${a.host}:${a.port}"
    fun moreAddresses(n: Int) = if (n == 1) "and 1 more address" else "and $n more addresses"
    const val agree = "Yes, pair"
    const val covered = "Another app has drawn something over this question. Close that first, then say yes."
    const val decline = "Cancel"
    const val questionWaitSpoken = "The yes can be pressed in a moment."
    fun questionSpoken(name: String, shown: List<Address>, more: Int) = buildString {
        append(questionTitle).append(' ').append(questionClaim(name)).append(' ').append(questionHonesty).append(' ')
        append(questionWhere).append(' ').append(shown.joinToString(", ") { address(it) })
        if (more > 0) append(", ").append(moreAddresses(more))
        append('.')
    }

    // ---- failures: what happened, and what to do next
    data class Failure(val headline: String, val next: String)

    fun failure(f: PairingFailure, name: String): Failure = failure(f, name, true, false)

    /** The same, worded for a computer ([desktop]) or a phone where that differs (the keychain). */
    fun failure(f: PairingFailure, name: String, desktop: Boolean): Failure = failure(f, name, desktop, desktop)

    /** [here]: what the app is on, for the sentences that name it. */
    private fun failure(f: PairingFailure, name: String, desktop: Boolean, here: Boolean): Failure = when (f) {
        is PairingFailure.Keychain -> Failure(keychainHeadline(name, desktop), WordsHome.keychain(f.trouble, true, desktop))
        PairingFailure.NotAPairingLink -> Failure("There is no pairing link in that.", "The one you need stands under the square code at the computer.")
        is PairingFailure.LinkTooLong -> Failure(tooLong(f.limit), "Copy the link alone, without what stands around it.")
        PairingFailure.NoCodeShowing -> Failure("$name isn't pairing at the moment.", "Go to it and run its pairing command. The code has to stay on the screen until you read here that it worked.")
        PairingFailure.CodeSpent -> Failure("The computer has moved on from this code.", "Have it show a new one, then ${if (here) "use the link of that" else "scan that"}.")
        PairingFailure.CodeWrong -> Failure("$name shows another code now.", "Use the one on its screen now.")
        is PairingFailure.TooManyCodes -> Failure("Try $name again in ${minutes(f.minutes)}.", "It pauses pairing when one wrong code follows another. After that, use the code that is on its screen then.")
        is PairingFailure.VersionsApart -> when (f.update) {
            PairingFailure.VersionsApart.Side.Server -> Failure("$name is too old for this app. Update Nebrio there.", "Then have it show a new code. This one is unused.")
            PairingFailure.VersionsApart.Side.App -> Failure("$name needs a newer app.",
                if (f.offered != null) "Open the link in a browser and install Nebrio ${f.offered} from there. The code hasn't been used up and will pair the new one."
                else "Update this app, then pair. The code is still unused.")
        }
        is PairingFailure.NotReached -> notReached(f.reason, name, here)
        is PairingFailure.ServerSaid -> Failure("$name wouldn't pair.", f.says.ifBlank { "It didn't say why." })
    }

    private fun notReached(why: OfflineReason, name: String, here: Boolean): Failure = when (why) {
        OfflineReason.PHONE_NO_NETWORK -> Failure("${Here.This(here)} has no network.", "Connect it to one, best the computer's own, then try again.")
        OfflineReason.NO_ANSWER -> Failure("Nothing answers at the address in the link.",
            "Put ${Here.this_(here)} and ${if (here) "the other one" else "the computer"} on the same network, and see that it is awake. In a guest Wi-Fi devices often can't see each other.")
        OfflineReason.NOT_RUNNING -> Failure("Nebrio isn't running on ${if (here) "the other computer" else "the computer"}.", "Start it there, then try again.")
        OfflineReason.WAY_IN_OFF -> Failure("Nebrio there has access for other devices turned off.", "That can be changed at the computer. Then try again.")
        OfflineReason.SERVER_TROUBLE -> Failure("$name has a problem of its own.", "Run “nebrio doctor” in a terminal on that computer and do what it says. After that, pair with a new code.")
        OfflineReason.OTHER_IDENTITY -> Failure("This isn't the computer that made the link.",
            "It answers at the same address and couldn't prove itself, so nothing was sent. Have yours show a new code.")
    }

    /** Nothing was sent yet: this device has no key to be known by. */
    fun keychainHeadline(name: String, desktop: Boolean) = "$name hasn't been asked yet: ${Here.this_(desktop)} has no key to be known by."

    fun finding(f: LinkFinding): Failure? = when (f) {
        is LinkFinding.Found -> null
        LinkFinding.NotALink -> failure(PairingFailure.NotAPairingLink, "the computer")
        is LinkFinding.TooLong -> failure(PairingFailure.LinkTooLong(f.limit), "the computer")
        is LinkFinding.OtherVersion -> failure(PairingFailure.VersionsApart(f.update), "the computer")
    }

    fun minutes(n: Int) = if (n <= 1) "a minute" else "$n minutes"
}
