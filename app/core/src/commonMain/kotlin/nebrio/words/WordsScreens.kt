package nebrio.words

import nebrio.isolated.FormField
import nebrio.model.sessions.ToolCallsNow
import nebrio.platform.Here

/**
 * Headings, names of fields and buttons that stand beside a picture, so that a drawn screen needs none of its own. What a picture says itself isn't here twice.
 */
object WordsScreens {
    /** Speaking: `App.speech()`, `App.speech(server)`. */
    object Speaking {
        const val heading = "Dictation"
        const val whoListens = "Speech recognition"
        const val change = "Change"
        const val computers = "Computers with speech recognition"
        const val onServer = "Speech recognition on this computer"
        const val check = "Refresh"
        const val stopFetching = "Cancel download"
        const val heard = "Recognised text"
        const val tryIt = "Compare"
        const val readAloud = "Read this aloud"
    }

    /** Presets and lists of places: `App.isolatedSettings`. */
    object Isolated {
        const val name = "Name"
        const val whose = "Scope"
        const val agents = "Agents"

        /** What stands over each part of the form of an isolated session. */
        fun field(f: FormField): String? = when (f) {
            FormField.Name -> name; FormField.Folder -> whose; FormField.AgentsMay -> agents
            FormField.ReadFolders -> "May also read"; FormField.WriteFolders -> "May also change"
            FormField.OnCopy -> "Working folder"; FormField.Reach -> nebrio.isolated.WordsIsolated.reachTitle; FormField.Places -> "Allowed sites"
            FormField.CleanStart -> "Your instructions"; FormField.Tools -> nebrio.isolated.WordsIsolated.toolsTitle
            FormField.Minutes -> "Time limit"; FormField.Finish -> "When completed"; FormField.Browser -> "Browser"
            FormField.Provider -> "Provider"; FormField.Caution -> "Permission mode"; FormField.Image -> nebrio.isolated.WordsIsolated.imageTitle; FormField.Disk -> "Disk space"; FormField.Other -> null
        }
    }

    /** The page of this device's own settings. */
    object Device {
        fun title(desktop: Boolean) = Here.This(desktop)
        fun says(desktop: Boolean) = "Only for ${Here.this_(desktop)}. Each computer has its own settings."
        const val look = "Appearance"
        const val notifications = "Notifications"
        const val app = "The app"
        const val fontNote = "The fonts come with the app; none is downloaded."
        const val computers = "Computers"
    }

    /** Home and a session's pages. */
    object Sessions {
        fun showHanging(n: Int) = if (n == 1) "Show 1 agent" else "Show $n agents"
        const val hideHanging = "Hide agents"
        const val waiting = "Scheduled"
        const val background = "Running"
        /** What opens the sheet with the commands and the calls, heard. */
        fun openBackground(calls: ToolCallsNow?) = if (calls == null || calls.running == 0) "Show background commands" else "Show background commands and tool calls"
        const val commands = "Commands"
        const val changedFiles = "Files in this commit"
    }
}
