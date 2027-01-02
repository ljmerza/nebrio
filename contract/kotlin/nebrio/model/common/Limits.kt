/**
 * The numbers this side checks or keeps to (PROTOCOL.md §1.7, §9; STORAGE.md).
 * Where the server is asked for the same thing, its reader has the same number.
 */
package nebrio.model.common

object Limits {
    /** Files one message may carry. */
    const val ATTACHMENTS = 12
    /** Characters of an attached file's name, once the server has cleaned it. */
    const val UPLOAD_NAME = 72
    /** Characters. */
    const val MESSAGE_TEXT = 100_000
    /** Bytes; a MB is 1,024 times 1,024 of them (PROTOCOL.md §1.7). */
    const val ATTACHMENT_BYTES = 25 * 1024 * 1024L
    const val VIEW_BYTES = 32 * 1024 * 1024L
    const val DOWNLOAD_BYTES = 2 * 1024 * 1024 * 1024L
    const val PATCH_BYTES = 200 * 1024 * 1024L
    const val APP_LOG_BYTES = 5 * 1024 * 1024L
    /** Characters of a pairing link pasted. */
    const val PASTED_LINK = 4_096
    const val SESSION_NAME = 72
    const val ACCOUNT_NAME = 36
    const val PRESET_NAME = 36
    /** Of a new folder in the projects folder. */
    const val PROJECT_NAME = 72
    const val PROVIDER_NAME = 36
    const val WORKFLOW_NAME = 72
    /** Entries of a chat asked for at once. */
    const val CHAT_PAGE = 60
    /** Conversations a search answers with, the characters around a match, and from how many characters it searches. */
    const val SEARCH_HITS = 40
    const val SEARCH_EXTRACT = 160
    const val SEARCH_FROM = 3
    /** How long nothing is typed before it searches. */
    const val SEARCH_PAUSE_MS = 400L
    /** Refused calls kept for a session. */
    const val REFUSED_CALLS = 50
    const val HANDOVER = 120_000
    const val SIDE_QUESTION = 4_000
    const val PROVIDER_KEY = 4_096
    /** Characters of a certificate, in base64. */
    const val CERTIFICATE = 4_096
    const val FOLDER_ENTRIES = 1_000
    /** Lines of a terminal from before now. */
    const val TERMINAL_EARLIER = 500
    const val TERMINAL_COLS_MIN = 26
    const val TERMINAL_COLS_MAX = 400
    const val TERMINAL_ROWS_MIN = 7
    const val TERMINAL_ROWS_MAX = 200
    const val SCHEDULES = 30
    /** Kept on this device. */
    const val SAVED_PROMPTS = 60
    const val CONNECTION_LOG = 340
    /** How long there is no connection before a server is called offline. */
    const val OFFLINE_AFTER_MS = 30_000L
    /** Percent, on battery: getting low, about to run out, and above which both may be said anew. */
    const val BATTERY_RUNS_SHORT = 30
    const val BATTERY_RUNS_OUT = 12
    const val BATTERY_ANEW = 45
    const val DEBUG_LOG_MS = 24 * 60 * 60_000L
    /** How long something opened from outside waits for its server, then for its session. */
    const val ARRIVE_SERVER_MS = 10_000L
    const val ARRIVE_SESSION_MS = 4_000L
}
