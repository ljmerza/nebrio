package nebrio.home

import nebrio.model.common.HelperId
import nebrio.model.common.ServerKey
import nebrio.model.common.SessionId
import nebrio.model.device.HangingPrefs
import nebrio.model.device.HoldSend
import nebrio.model.device.PaneContent
import nebrio.model.device.SessionAt
import nebrio.model.device.SpeechPrefs
import nebrio.model.device.TerminalPrefs
import nebrio.model.device.TrayPrefs
import nebrio.model.device.WindowLayout
import nebrio.model.speech.SpeechChoice
import nebrio.window.TerminalText
import org.json.JSONArray
import org.json.JSONObject

/**
 * This device's own choices (STORAGE.md §4.3), in `home.json`, each under a key of its own. One that can't be read is as never set;
 * it never takes the rest of the file with it.
 */
internal object DeviceFile {
    val KEYS = setOf("hanging", "speech", "tray", "terminal", "window", "paneOf")
    /** Sessions gone against or folded, kept: the latest few hundred are enough. */
    const val KeepSessions = 300

    fun write(o: JSONObject, s: HomeState) {
        o.put("hanging", JSONObject().put("shown", s.hanging.shown).put("against", sessions(s.hanging.against)).put("folded", sessions(s.hanging.folded)))
        o.put("speech", JSONObject().put("holdSend", s.speech.holdSend.name).also { j -> s.speech.choice?.let { j.put("choice", it.stored) } })
        o.put("tray", JSONObject().put("saidOnceWithout", s.tray.saidOnceWithout))
        o.put("terminal", JSONObject().put("textSize", s.terminal.textSize).put("askBeforeLines", s.terminal.askBeforeLines))
        s.paneOf?.let { o.put("paneOf", sessions(setOf(it))) }
        s.window?.let { w ->
            o.put("window", JSONObject().put("width", w.width).put("height", w.height).put("listWidth", w.listWidth).put("paneWidth", w.paneWidth)
                .also { j -> w.pane?.let { j.put("pane", pane(it)) } })
        }
    }

    fun read(o: JSONObject, s: HomeState): HomeState = s.copy(
        hanging = part { o.optJSONObject("hanging")?.let { HangingPrefs(it.optBoolean("shown", true), sessions(it.optJSONArray("against")), sessions(it.optJSONArray("folded"))) } } ?: s.hanging,
        speech = part { o.optJSONObject("speech")?.let { SpeechPrefs(SpeechChoice.entries.firstOrNull { c -> c.stored == it.optString("choice") }, HomeStore.enumOr(it.optString("holdSend"), HoldSend.SPEAK)) } } ?: s.speech,
        tray = part { o.optJSONObject("tray")?.let { TrayPrefs(it.optBoolean("saidOnceWithout", false)) } } ?: s.tray,
        terminal = part { o.optJSONObject("terminal")?.let { TerminalPrefs(it.optInt("textSize", s.terminal.textSize).coerceIn(TerminalText.Smallest, TerminalText.Largest), it.optInt("askBeforeLines", TerminalText.PasteAsksFrom).coerceAtLeast(TerminalText.PasteAsksFrom)) } } ?: s.terminal,
        window = part { o.optJSONObject("window")?.let { WindowLayout(it.getInt("width"), it.getInt("height"), it.getInt("listWidth"), it.getInt("paneWidth"), it.optJSONObject("pane")?.let(::pane)) } },
        paneOf = part { sessions(o.optJSONArray("paneOf")).firstOrNull() },
    )

    private inline fun <T> part(f: () -> T?): T? = try { f() } catch (_: Exception) { null }

    private fun sessions(l: Set<SessionAt>) = JSONArray().also { a -> l.toList().takeLast(KeepSessions).forEach { a.put(JSONArray().put(it.server.value).put(it.session.value)) } }
    private fun sessions(a: JSONArray?): Set<SessionAt> = if (a == null) emptySet() else (0 until a.length()).map { i -> a.getJSONArray(i).let { SessionAt(ServerKey(it.getString(0)), SessionId(it.getString(1))) } }.toSet()

    private fun pane(p: PaneContent): JSONObject = when (p) {
        PaneContent.Changes -> JSONObject().put("kind", "changes")
        PaneContent.IsolatedWork -> JSONObject().put("kind", "isolated_work")
        PaneContent.Board -> JSONObject().put("kind", "board")
        PaneContent.Terminal -> JSONObject().put("kind", "terminal")
        is PaneContent.Files -> JSONObject().put("kind", "files").also { j -> p.path?.let { j.put("path", it) } }
        is PaneContent.Helper -> JSONObject().put("kind", "helper").put("helper", p.helperId.value)
    }
    private fun pane(o: JSONObject): PaneContent? = when (o.optString("kind")) {
        "changes" -> PaneContent.Changes
        "isolated_work" -> PaneContent.IsolatedWork
        "board" -> PaneContent.Board
        "terminal" -> PaneContent.Terminal
        "files" -> PaneContent.Files(o.optString("path", "").ifEmpty { null })
        "helper" -> PaneContent.Helper(HelperId(o.getString("helper")))
        else -> null
    }
}
