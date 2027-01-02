package nebrio.speaking

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import nebrio.connection.Connections
import nebrio.manage.ScreenMind
import nebrio.manage.picture
import nebrio.model.common.ServerKey
import nebrio.model.connection.ServerView
import nebrio.model.device.HoldSend
import nebrio.model.speech.ListenerTest
import nebrio.model.speech.SpeechChoice
import nebrio.talk.Offer

@Immutable data class ServerListens(val server: ServerKey, val serverName: String, val can: Boolean, val says: String)
/** One listener to try. [result]: how it went, in words; null before. */
@Immutable data class TestLine(val key: String, val by: SpeechChoice, val server: ServerKey?, val label: String, val attempt: Offer, val listening: Boolean, val heard: String?, val result: String?, val test: ListenerTest?)
@Immutable data class SpeechSettingsPicture(val title: String, val choices: List<ListenerChoice>, val servers: List<ServerListens>, val testTitle: String, val testSays: String, val sentence: String, val tests: List<TestLine>, val spoken: String,
    val holdTitle: String, val holdSays: String, val hold: List<HoldChoice>)
/** One thing holding Send can do. */
@Immutable data class HoldChoice(val does: HoldSend, val label: String, val says: String, val chosen: Boolean)

/** The test's counting. Pure. */
object WrongWords {
    fun words(s: String): List<String> = s.lowercase().split(Regex("[^\\p{L}\\p{N}\\p{M}']+")).filter { it.isNotEmpty() }
    /** The fewest words to change, add or leave out to get from [said] to [asked]. */
    fun count(asked: String, said: String): Int {
        val a = words(asked); val b = words(said)
        var row = IntArray(b.size + 1) { it }
        for (i in 1..a.size) { val next = IntArray(b.size + 1); next[0] = i; for (j in 1..b.size) next[j] = minOf(row[j] + 1, next[j - 1] + 1, row[j - 1] + if (a[i - 1] == b[j - 1]) 0 else 1); row = next }
        return row[b.size]
    }
}

/** Who listens on this device, whether each paired server can, and the test. Its results are never kept. */
class SpeechSettings internal constructor(private val connections: Connections, private val speaking: Speaking, private val desktop: Boolean, language: String?, parent: CoroutineScope) : ScreenMind(parent) {
    private val results = MutableStateFlow<Map<String, ListenerTest>>(emptyMap())
    private val sentence = WordsSpeaking.sentence(language).first
    private inner class TryBox(override val key: String, override val server: ServerKey?) : SpokenBox { @Volatile var text = ""; override fun read() = ""; override fun write(text: String) { this.text = text } }
    private fun box(by: SpeechChoice, server: ServerKey?) = TryBox("try|${by.name}|${server?.value}", server)
    val picture: StateFlow<SpeechSettingsPicture> = scope.picture(connections.views, speaking.changed, results) { v, _, r -> draw(v, r) }

    fun choose(c: SpeechChoice) = speaking.choose(c)
    fun chooseHold(h: HoldSend) = speaking.chooseHold(h)
    /** Begins to listen with this one, or stops. */
    fun tryOne(line: TestLine) {
        val b = box(line.by, line.server)
        if (speaking.holds(b.key)) { speaking.stop(); return }
        if (!line.attempt.can) return
        results.update { it - b.key }
        speaking.begin(b, line.by, alone = true) { t ->
            val of = WrongWords.words(sentence).size
            results.update { it + (b.key to ListenerTest(line.by, line.server, t.first?.let { x -> x - t.began }, t.done?.let { x -> x - (t.stopped ?: x) }, if (t.done == null) null else WrongWords.count(sentence, b.text), of, t.failed)) }
        }
    }
    override fun close() { if (picture.value.tests.any { it.listening }) speaking.drop(); super.close() }

    private fun draw(views: List<ServerView>, r: Map<String, ListenerTest>): SpeechSettingsPicture {
        val choices = speaking.choices()
        val servers = views.map { v -> val s = v.picture?.speech; ServerListens(v.record.key, v.name, v.live && s?.canListen == true, if (!v.live && v.picture == null) WordsSpeaking.notReached else WordsSpeaking.standing(s, v.name)) }
        val rows = choices.filter { it.choice != SpeechChoice.SessionServer && !desktop }.map { Triple(it.choice, null as ServerKey?, it.label to it.offer) } + servers.map { Triple(SpeechChoice.SessionServer, it.server as ServerKey?, it.serverName to if (it.can) Offer.Yes else Offer.no(it.says)) }
        val tests = rows.map { (by, server, x) ->
            val b = box(by, server); val on = speaking.on(b); val t = r[b.key]
            TestLine(b.key, by, server, x.first, if (!x.second.can) x.second else on.mic, on.speaking, on.shown, t?.let { it.failed ?: listOf(WordsSpeaking.first(it.firstWordsMs), WordsSpeaking.done(it.doneMs), WordsSpeaking.wrong(it.wrongWords ?: it.ofWords, it.ofWords)).joinToString(", ") } ?: on.says, t)
        }
        return SpeechSettingsPicture(WordsSpeaking.speaking, choices, servers, WordsSpeaking.testTitle, WordsSpeaking.testSays, sentence, tests, (listOf(choices.firstOrNull { it.chosen }?.let { "${it.label}. ${it.goes}" } ?: WordsSpeaking.nobodyChosen) + servers.map { "${it.serverName}: ${it.says}" }).joinToString(" "),
            WordsSpeaking.holdTitle, WordsSpeaking.holdSays, HoldSend.entries.map { HoldChoice(it, WordsSpeaking.hold(it), WordsSpeaking.holdDoes(it), it == speaking.holdSend) })
    }
}
