package nebrio.changes

import nebrio.manage.WordsCommon
import nebrio.model.common.WontOpen
import nebrio.model.changes.ChangeHow
import nebrio.model.changes.ChangePlace
import nebrio.model.changes.Incomplete
import nebrio.model.changes.RepoFacts
import nebrio.talk.Visible

/** What an agent changed. "Nothing" is said only where all was looked at; "not known" and "there may be more" never read like it. */
object WordsChanges {
    const val title = "Changes"
    const val bySession = "By this session"
    const val uncommitted = "Uncommitted"
    const val commits = "Commits since it started"
    const val latestCommits = "Latest commits"
    const val reading = "Comparing…"
    const val nothingBySession = "No file here was changed by this session."
    const val nothingUncommitted = "No uncommitted changes."
    const val noCommits = "No commits since it started."
    const val noLatest = "No commits yet."
    const val notTold = "The computer didn't say."
    const val notRepository = "How a file was before can't be shown: this folder has no git that would have kept it."
    const val resting = "This page is paused since you opened others."
    const val showAgain = "Resume updates"
    const val tryAgain = "Refresh"
    const val askToCommit = "Ask for a commit"
    /**
     * What "Ask for a commit" writes into the message box: the person sees it, changes it, and sends it or not (NS-28). It names the session's own files, [more] of
     * them only counted; without [files] the computer couldn't tell which those are. Whoever presses it is often away from the computer and can't look the
     * folder over. So nothing may happen before their second word, which is said first, and then it asks for what could change that word, the gravest
     * before the rest: what isn't ready, what mustn't go in, and only then what does.
     */
    fun commitRequest(files: List<String>, more: Int): String {
        val names = files.map { "`$it`" } + if (more > 0) listOf("$more more that you changed") else emptyList()
        val which = if (files.isEmpty()) "of your work in this session" else "of " + (if (names.size == 1) names[0] else names.dropLast(1).joinToString(", ") + " and " + names.last())
        return "Don't commit yet. Tell me first about a commit $which: what in it is unfinished or untested; what should stay out, such as other people's changes and anything with a password or key; " +
            "which files go in; and the message, with the reason for the change. After I approve, commit exactly that. I push it myself."
    }
    const val commitWatched = "Here you can only watch this session. Ask for the commit in its terminal."
    const val sessionGone = "See the project's own changes instead: this conversation is gone from its computer, and the list of what it did with it."
    const val folderClosed = "The computer keeps this folder closed."
    const val folderAway = "This folder isn't there any more."
    const val folderUnknown = "A newer app can say what is with this folder."
    fun asOf(ago: String) = "As it was $ago"

    fun how(h: ChangeHow): String = when (h) {
        ChangeHow.Made -> "New"; ChangeHow.Changed -> "Changed"; ChangeHow.Moved -> "Moved"; ChangeHow.Removed -> "Removed"; ChangeHow.Unknown -> "Changed"
    }
    fun from(path: String) = "from ${Visible.line(path)}"
    /** Null: not counted; "not known" is never shown as nothing. */
    fun counts(added: Int?, removed: Int?): String? = if (added == null && removed == null) null else
        listOfNotNull(added?.let { "+${WordsCommon.count(it.toLong())}" }, removed?.let { "−${WordsCommon.count(it.toLong())}" }).joinToString(" ")
    fun countsSpoken(added: Int?, removed: Int?): String? = if (added == null && removed == null) null else
        listOfNotNull(added?.let { WordsCommon.plural(it.toLong(), "line") + " added" }, removed?.let { WordsCommon.plural(it.toLong(), "line") + " removed" }).joinToString(", ")
    const val guessed = "By a command it ran, as far as the computer can tell"
    const val closedFile = "Stays closed: you see that it changed, not what"
    const val notText = "No text"
    fun partShown(shown: Int, total: Int) = "$shown of ${WordsCommon.count(total.toLong())} shown"

    fun place(p: ChangePlace.Access): String? = when (p) {
        ChangePlace.Access.Open -> null; ChangePlace.Access.Closed -> folderClosed; ChangePlace.Access.Gone -> folderAway; ChangePlace.Access.Unknown -> folderUnknown
    }
    /** Never "nothing changed": what was left out, and that there may be more. */
    fun incomplete(i: Incomplete): String = "There may be more than this. " + i.says.ifBlank {
        when (i.why) {
            Incomplete.Why.Time -> "Comparing took too long"; Incomplete.Why.TooManyFiles -> "There are too many files to compare all"
            Incomplete.Why.IndexUnreadable -> "Git's own list of the files couldn't be read"
            Incomplete.Why.RepositoryUnsupported -> "Git keeps this one in a way Nebrio can't read"
            Incomplete.Why.TooLarge -> "It is too large to compare whole"; Incomplete.Why.Unknown -> "The computer didn't get to the end"
        } + (i.leftOut?.let { ", and ${WordsCommon.plural(it.toLong(), "file")} went without" } ?: "") + "."
    }

    // ---- the branch and its facts
    private const val noBranch = "on no branch"
    fun branch(r: RepoFacts): String = r.branch?.let(Visible::line) ?: "$noBranch, at ${r.head}"
    fun worktree(r: RepoFacts): String? = if (r.worktree) "In a worktree of its own" else null
    fun upstream(u: RepoFacts.Upstream?): String {
        val other = Visible.line(u?.name ?: return "Follows no other branch")
        fun commits(n: Int) = WordsCommon.plural(n.toLong(), "commit")
        return when {
            u.ahead == 0 && u.behind == 0 -> "The same as $other"
            u.behind == 0 -> "${commits(u.ahead)} ahead of $other"
            u.ahead == 0 -> "${commits(u.behind)} behind $other"
            else -> "${commits(u.ahead)} ahead of $other, ${u.behind} behind"
        }
    }
    const val upstreamAsOf = "when the computer last fetched"
    fun uncommittedLines(r: RepoFacts): String = if (r.uncommittedAdded == null && r.uncommittedRemoved == null) "How much isn't committed wasn't counted"
        else if ((r.uncommittedAdded ?: 0) == 0 && (r.uncommittedRemoved ?: 0) == 0) "Everything is committed" else "Uncommitted: ${counts(r.uncommittedAdded, r.uncommittedRemoved)} lines"
    /** [branch] as it is said above, heard by itself. No branch is called like the words for none: git takes no blanks in a name. */
    fun onBranch(branch: String) = if (branch.startsWith(noBranch)) branch.replaceFirstChar(Char::uppercase) else "On branch $branch"
    fun started(when_: String) = "Started $when_"
    fun agentWorked(time: String) = "Its agent worked $time"

    // ---- commits
    const val commitWhose = "As whoever made it wrote"
    fun commitFiles(n: Int) = WordsCommon.plural(n.toLong(), "file")
    /** The contract gives a commit's number of files, not their names. */
    const val commitPick = "How many files are in it, the computer says, but not which. Take one listed here, or write a path."
    const val commitPath = "Path of a file, seen from this folder"
    fun commitTitle(short: String) = "Commit $short"

    // ---- one file's comparison
    const val opening = "Comparing…"
    const val before = "Before"
    const val after = "After"
    const val noBefore = "It wasn't there before."
    const val noAfter = "It isn't there any more."
    const val pictureFetching = "Loading the picture…"
    const val pictureFailed = "The picture couldn't be loaded."
    const val unchanged = "By now the file is the same as before."
    const val unchangedInCommit = "This file isn't part of the commit."
    const val noLines = "Every line is the same. Its name or its rights changed."
    const val unknownDiff = "Needs a newer app"
    const val changedSince = "The file has changed since this was compared."
    const val readAgain = "Compare again"
    fun cut(shown: Int, total: Int?) = if (total == null) "The first ${WordsCommon.count(shown.toLong())} lines; it goes on." else "The first ${WordsCommon.count(shown.toLong())} of ${WordsCommon.count(total.toLong())} lines."
    fun closed(why: WontOpen.Why): String = when (why) {
        WontOpen.Why.AskFirst -> "It changed. It leads into a folder that isn't open to your devices."
        WontOpen.Why.KeptShut -> "It changed. What changed can only be seen at the computer."
        else -> "It changed. The computer keeps its content closed."
    }
    private fun kind(mime: String?) = mime?.takeIf { it.isNotBlank() }?.let { "No text ($it)" } ?: "No text"
    fun binary(mime: String?, before: Long?, after: Long?) = "${kind(mime)}. ${sizes(before, after)}"
    fun sizes(before: Long?, after: Long?) = when {
        before == null && after == null -> "How large it is isn't known."
        before == null -> "New, ${WordsCommon.size(after!!)}."
        after == null -> "Gone; it had ${WordsCommon.size(before)}."
        else -> "From ${WordsCommon.size(before)} to ${WordsCommon.size(after)}."
    }
    fun pastComparing(before: Long?, after: Long?, limit: Long) = "Too large to compare: up to ${WordsCommon.size(limit)} can be. ${sizes(before, after)}"
    fun side(s: nebrio.model.changes.DiffSide): String = when (s) {
        nebrio.model.changes.DiffSide.Session -> "Since this session first changed it"
        nebrio.model.changes.DiffSide.Uncommitted -> "Since the last commit"
        is nebrio.model.changes.DiffSide.Commit -> "In commit ${s.commit.take(7)}"
    }
    /** The head of a hunk as a place in the file as it is now; a head of another form stays as it came. */
    fun place(head: String): String {
        val (line, within) = hunkHead.matchEntire(head)?.destructured ?: return head
        // An empty side is given by the line before it, nought where there is none.
        return "From line ${line.toLong().coerceAtLeast(1)}" + if (within.isBlank()) "" else ", in ${within.trim()}"
    }
    private val hunkHead = Regex("""@@ -\d+(?:,\d+)? \+(\d{1,9})(?:,\d+)? @@(.*)""")
    fun lineSpoken(kind: DiffLine.Kind, n: Int?, text: String) = when (kind) {
        DiffLine.Kind.Added -> "Added${n?.let { ", line $it" } ?: ""}: $text"
        DiffLine.Kind.Removed -> "Removed${n?.let { ", line $it" } ?: ""}: $text"
        DiffLine.Kind.Same -> text
        DiffLine.Kind.Gap -> "Unchanged lines are hidden here"
        DiffLine.Kind.Note -> text
    }
}
