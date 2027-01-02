package nebrio.manage

import nebrio.model.accounts.AgentUpdateState
import nebrio.model.accounts.KeptCurrent
import nebrio.model.common.LocalAt
import java.time.ZoneId

/** Which version of an agent is there, whether a newer one is out, and who puts it in: the person now, or the computer by itself. */
object WordsAgentUpdate {
    fun program(p: KeptCurrent): String = when (p) {
        KeptCurrent.ClaudeCode -> "Claude Code"; KeptCurrent.Codex -> "Codex"; KeptCurrent.Copilot -> "Copilot CLI"; KeptCurrent.Unknown -> "Another program"
    }

    // ---- what is there
    fun installed(name: String, version: String) = "$name $version is installed."
    fun notInstalled(name: String) = "$name isn't installed."
    /** Installed, and its version couldn't be read. */
    fun versionNotRead(name: String) = "$name is installed. Its version isn't known."
    fun newer(v: String) = "$v is available."
    const val current = "Up to date."
    const val cannotTell = "Couldn't check for updates."
    fun lookedAt(ago: String) = "Last checked $ago."
    fun notFromHere(says: String) = "It is updated elsewhere: $says"
    fun running(from: String) = "Updating from $from…"
    const val outputEnded = "That was all the updater wrote."
    /** Copilot CLI is no agent here: said wherever it stands, so that nobody expects to start it. */
    fun onlyKept(name: String) = "Nebrio only keeps $name up to date: it isn't started from here."

    /** A row on the agent's page: what is there and whether something newer is out. */
    fun line(version: String?, newer: String?) = listOfNotNull(if (version == null) "Its version isn't known." else "$version is installed.", newer?.let(::newer), "Nebrio only keeps it up to date.").joinToString(" ")

    // ---- looking and updating now
    const val looked = "Checked just now."
    const val started = "Updating."
    const val title = "Install the update?"
    const val yes = "Update"
    /** What is left to do by hand: an updater that failed may leave something behind. */
    const val runIt = "Run this on that computer:"

    // ---- the switch
    fun keep(name: String) = "Update $name automatically"
    /** On says what it can't promise; off never claims that the program stays as it is. */
    fun keeps(server: String, program: KeptCurrent, on: Boolean): String = when {
        !on -> "Off. You install updates yourself."
        program == KeptCurrent.Copilot -> "$server installs updates by itself. One that fails is skipped."
        else -> "$server installs updates by itself, whenever no session of ${program(program)} is working. One that fails is skipped."
    }
    fun turnedOnFrom(device: String) = "Turned on on $device."
    fun keepAsk(name: String) = "Update $name automatically?"
    fun keepAskSays(name: String, server: String) = "$server then installs updates without asking you, until you turn this off."
    const val keepYes = "Turn on"
    fun gone(name: String) = "Nothing was changed: $name isn't there any more."
    fun waiting(since: String, told: Boolean) = "An update is installed as soon as no session is working. Waiting since $since." +
        if (told) " You can update now: running sessions keep the version they started with." else ""
    fun gaveUp(version: String) = "$version failed and is skipped. Update now to try again, or wait for the next version."

    // ---- the program's own updating
    fun itself(name: String, wire: String) = when (wire) {
        "yes" -> "$name also updates itself, whatever is chosen here."
        "no" -> "$name doesn't update itself."
        else -> "Whether $name updates itself isn't known."
    }
    fun ownLet(name: String) = "Let $name update itself"
    fun ownStop(name: String) = "Stop $name from updating itself"
    const val ownYes = "Change its settings"
    const val ownChanged = "Settings changed."
    const val ownStale = "Nothing was saved: its settings changed meanwhile. Press again to see what would change now."

    // ---- what was updated
    const val history = "Earlier updates"
    fun past(p: AgentUpdateState.Past): String = when {
        p.result == "changed" -> "${p.to}, after ${p.from}."
        p.result == "unchanged" -> "Still ${p.to}, though the updater said it was done."
        p.result == "failed" && p.from != p.to -> "${p.to}, after ${p.from}, though the updater said it had failed."
        p.result == "failed" -> "Still ${p.to}: the update failed."
        else -> "${p.to}, after ${p.from}. How the update ended isn't known."
    }
    fun how(how: String): String? = when (how) {
        "tap" -> "by you"; "switch" -> "by Nebrio itself"; "itself" -> "on its own"; "elsewhere" -> "at the computer"; else -> null
    }
    fun pastWhen(at: LocalAt, now: LocalAt, zone: ZoneId, how: String): String =
        listOfNotNull(WordsCommon.moment(at, now, zone).replaceFirstChar { it.uppercase() }, how(how)).joinToString(", ")
}
