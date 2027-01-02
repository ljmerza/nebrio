package nebrio.news

/** What is new in a version, as whoever made it wrote. */
object WordsNews {
    fun title(app: Boolean) = if (app) "What's new in the app" else "What's new on the computer"
    const val open = "What's new"
    const val reading = "Loading what's new…"
    const val nothing = "You have the newest version."
    const val nothingKept = "What's new couldn't be loaded."
    const val cut = "More in the full release notes."
    const val whose = "Written by the makers of this version. A link shows its address before it opens."
    fun kept(ago: String, why: String) = "As of $ago. $why"
    fun version(v: String) = "Version $v"
}
