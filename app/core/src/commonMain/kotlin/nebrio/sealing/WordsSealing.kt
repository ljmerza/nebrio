package nebrio.sealing

import nebrio.manage.WordsCommon
import nebrio.model.sealed.Finding
import nebrio.model.sealed.SealedLook
import nebrio.model.sealed.SealedStatus

/** What isolated sessions need on a computer before one can start, and what one of them left behind when it ended. */
object WordsSealing {
    const val title = "Isolated sessions"
    const val allow = "Isolated sessions"
    const val allowSays = "Work runs in a container of its own. It can change only the folders you give it."
    const val home = "Allow home network"
    const val homeSays = "Then you can choose it for a session. Printers, cameras and other computers at home can be reached from there."
    const val command = "Allow starting by command"
    const val commandSays = "By you at the computer, or by an agent, up to the number below."
    const val settingUnknown = "This setting isn't known."
    const val turnOnAsk = "Turn this on?"
    const val turnOnYes = nebrio.manage.WordsAgentUpdate.keepYes
    const val saved = "Saved."
    /** Never "install Docker": beside a server in a container that wouldn't help. */
    const val inContainer = "Install Nebrio on the computer itself to have isolated sessions. Here it runs in a container, and they would need one beside it."
    const val on = "on"
    const val off = "off"
    const val needsSealed = "Turn on isolated sessions first."
    const val statusTitle = "Requirements"
    const val containerTitle = "Docker"
    /** The agent signs in on the page of accounts by itself, once for all isolated sessions. */
    const val signInTitle = "Their own sign-in"
    const val canStart = "Ready."
    const val cannotStart = "Something is missing before one can start."
    const val notToldYet = "Not known yet."
    const val lookOnceMore = "Refresh"
    const val looked = "Up to date."
    const val buildAgain = "Rebuild the image"
    const val building = "The image is being built."
    const val signIn = nebrio.home.WordsHome.signIn
    fun container(c: SealedStatus.Container): String = when (c.state) {
        SealedStatus.Container.State.Ready -> "Ready" + (c.version?.let { " (${nebrio.talk.Visible.line(it)})" } ?: "")
        SealedStatus.Container.State.Missing -> "Not installed"
        SealedStatus.Container.State.NotRunning -> "Not running"
        SealedStatus.Container.State.NoPermission -> "Nebrio has no permission to use it"
        SealedStatus.Container.State.TooOld -> "Too old"
        SealedStatus.Container.State.NotAnswering -> "Doesn't answer"
        SealedStatus.Container.State.Unknown -> nebrio.home.WordsHome.newer
    }
    /** Docker silent: what ran isn't lost, and nothing is there to install. */
    fun notAnswering(since: String?) = "Docker hasn't answered${since?.let { " for $it" } ?: ""}. What was running may still be running."
    fun image(s: SealedStatus.Image.State): String = when (s) {
        SealedStatus.Image.State.Ready -> "Ready"; SealedStatus.Image.State.Missing -> "Not built yet"; SealedStatus.Image.State.Outdated -> "Outdated: rebuild it"
        SealedStatus.Image.State.Building -> "Building"; SealedStatus.Image.State.Failed -> "Build failed"; SealedStatus.Image.State.Unknown -> nebrio.home.WordsHome.newer
    }
    /** The two images by name. */
    fun imageTitle(i: nebrio.model.sealed.SealedImage) = when (i) { nebrio.model.sealed.SealedImage.WithTools -> "The image with tools"; nebrio.model.sealed.SealedImage.Small -> "The small image"; nebrio.model.sealed.SealedImage.Unknown -> "Another image" }
    const val buildNow = "Build now"
    const val buildOther = "Another image is being built. This one can follow."
    fun step(p: SealedStatus.Image.Progress) = "Step ${p.step} of ${p.of}"
    fun howSignedIn(s: SealedStatus.SignIn, ends: String?): String = when (s.state) {
        SealedStatus.SignIn.State.Ready -> "Signed in" + (ends?.let { " until $it" } ?: "")
        SealedStatus.SignIn.State.Missing -> "Not signed in"; SealedStatus.SignIn.State.Expired -> "Expired: sign in again"
        SealedStatus.SignIn.State.EndsSoon -> "Expires soon" + (ends?.let { ": $it" } ?: ""); SealedStatus.SignIn.State.NotKnown -> "Not checked yet"; SealedStatus.SignIn.State.Unknown -> nebrio.home.WordsHome.newer
    }

    // ---- what an isolated session left
    const val lookTitle = "Check of its work"
    const val looking = "Nebrio is checking what it left."
    const val nothingFound = "Nebrio checked all of it and found nothing risky."
    const val notLooked = "Not checked yet."
    const val foundSome = "Check these before you use its work:"
    const val lookUnknown = "A newer app can show what was found. Until then, assume that something was."
    fun incomplete(why: SealedLook.Incomplete.Why, found: Boolean): String = "Not all of it was checked: " + when (why) {
        SealedLook.Incomplete.Why.Time -> "it took too long"; SealedLook.Incomplete.Why.TooManyFiles -> "there were too many files"; SealedLook.Incomplete.Why.Unreadable -> "some files couldn't be read"
        SealedLook.Incomplete.Why.ServerStopped -> "Nebrio was stopped meanwhile"; SealedLook.Incomplete.Why.Unknown -> "why isn't known"
    } + (if (found) ". These were found; there may be more." else ". Something may have gone unseen.")
    fun finding(k: Finding.Kind): String = when (k) {
        Finding.Kind.SetAside -> "Set aside"; Finding.Kind.LinkOut -> "Links out of the folder"; Finding.Kind.MoreRights -> "May do more than before"
        Finding.Kind.RunsByItself -> "The computer runs it by itself"; Finding.Kind.AgentsRead -> "Agents follow it as instructions"; Finding.Kind.Unknown -> nebrio.home.WordsHome.newer
    }
    /** Where Nebrio could do nothing about what lies there, and the person has. */
    const val dealtWith = nebrio.home.WordsHomeFrame.done
    const val writeFolders = "May also change"
    const val writeFoldersNote = "${nebrio.isolated.IsolatedLimits.WRITE_FOLDERS} more folders at most, each confirmed by you before it starts."
    fun ends(countdown: String) = "Ends $countdown"
    fun refusal(r: nebrio.model.common.Refusal, server: String) = WordsCommon.refusal(r, server)
}
