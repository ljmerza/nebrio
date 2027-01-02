package nebrio.tools

import nebrio.manage.WordsCommon

/** Tool servers: what one can do for the agent, for whom it is on, and how to sign in to it. What it says of itself is marked as its own words. */
object WordsTools {
    const val forSession = "Enabled in this session"
    const val keepSo = "The same for new sessions in this project"
    const val switchOn = nebrio.manage.WordsAgentUpdate.keepYes
    fun switched(on: Boolean, keep: Boolean) = (if (on) "On" else "Off") + (if (keep) " in this session and in new ones of this project." else " in this session, and nowhere else.")

    // ---- what it offers
    const val tools = "Tools"
    const val prompts = "Prompts"
    const val resources = "Resources"
    const val instructions = "Instructions"
    /** Everything under it is the tool server's own text (NS-5, NS-23). */
    const val whose = "Stated by the MCP server itself. Not verified."
    const val saysReadOnly = "Says it is read-only"
    const val saysDestructive = "Says it may be destructive"
    const val saysNothing = "Doesn't say whether it changes anything"
    fun takes(t: String) = "Takes: $t"
    const val noTools = "No tools."
    const val reading = "Loading its tools…"
    fun asOf(ago: String) = "As a session saw it $ago"
    fun notKnown(why: String): String = when (why) {
        "no_running_session" -> "Its tools show once a session has it connected."
        "not_approved" -> "Its tools show once you have approved it."
        "off" -> "Its tools show once it is turned on."
        "failed" -> "It didn't start, so its tools aren't known."
        else -> "Its tools aren't known."
    }

    // ---- adding one
    const val addTitle = "Add an MCP server"
    const val add = "Add"
    const val name = "Name"
    const val byAddress = "URL"
    const val byCommand = "Command"
    const val writeOnly = "Sent to the computer once and never shown again."
    fun scope(s: String): String = when (s) { "user" -> "For all your projects"; "project" -> "For this project, whoever works on it"; "local" -> "For this project, on this computer"; else -> nebrio.home.WordsHome.newer }
    const val added = "Added."
    const val noName = "Enter a name: letters, digits, - and _."
    const val noAddress = "Its address begins with https://."
    const val plainAddress = "Use https. Without it only an address on the computer itself is taken."
    const val addressSecret = "Take the password out of the address and put it into a header."
    const val noCommand = "Enter a command."
    const val noField = "One of the values has no name."
    const val twice = "Two of the values have the same name."
    const val noFolder = "For one project, choose that project first."
    const val codexEverywhere = "In Codex an MCP server is there for all folders alike."

    // ---- signing in
    const val signInTitle = "Sign in to this MCP server"
    const val signIn = nebrio.home.WordsHome.signIn
    const val openPage = "Open page"
    const val pasteLabel = "Address from your browser"
    const val starting = "Loading the page…"
    const val catches = "Sign in on its page. You come back here by yourself."
    const val paste = "Sign in on its page. Your browser then stops at an address that doesn't open: copy it and paste it here."
    const val checking = "Checking…"
    const val done = "Signed in. A running session has it once you reconnect the MCP server there."
    const val unknownStep = "A newer app can continue this sign-in. Here you can cancel it."
    const val gone = "Start another sign-in: this one is closed."
    const val otherSignIn = "Another sign-in is in progress on this computer. Finish it on its page, or cancel it here."
    const val wrongAddress = "Copy the whole address from your browser. This one belongs to something else."
    fun timeLeft(countdown: String) = "You have time until it ends $countdown"
    fun failed(why: String, says: String?): String = says?.takeIf { it.isNotBlank() } ?: when (why) {
        "wrong_address" -> wrongAddress; "timed_out", "expired" -> "The sign-in expired. Start another one."; "cancelled" -> "Canceled."
        "refused", "denied" -> "Its page refused the sign-in."; else -> "The sign-in failed."
    }

    // ---- the setup page's new parts
    const val forgetApprovals = "Reset approvals for this folder's MCP servers"
    const val forgetWhy = "You are asked again about each of the project's MCP servers."
    const val updateMarketplaces = "Update all marketplaces"
    fun updateMarketplace(name: String) = "Update ${nebrio.talk.Visible.line(name)}"
    const val updateMovesPlugins = "In Codex the plugins from it get their new versions along with it."
    const val skillsEverywhere = "In Codex a skill is on or off for all folders alike."
    fun cannot(says: String, agent: String) = says.ifBlank { "$agent can't do this." }
    fun cost(tokens: Long) = "Uses about ${WordsCommon.tokens(tokens)} tokens in every session."
    const val signedIn = "Signed in"
    const val notSignedIn = "Not signed in"
    const val secretOption = "Hidden. You can enter a new one."

    // ---- one tool server's page, and the form for a new one
    const val onOff = "Enabled in"
    const val pasteAddress = "Paste address"
    const val sendAddress = nebrio.talk.WordsTalkFrame.iconSend
    const val command = "Command"
    const val args = "Arguments, one per line"
    const val headers = "Headers"
    const val addField = "Add value"
    const val events = "Use SSE"
    const val eventsSub = "Only if its instructions say so."
    const val forWhom = "Scope"
    const val offers = "Tools"
}
