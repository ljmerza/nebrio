package nebrio.model

import nebrio.model.connection.Feature
import nebrio.model.speech.SpeechFrame
import nebrio.model.wire.ChangeTaken
import nebrio.model.wire.DecodeNotes
import nebrio.model.wire.Decoded
import nebrio.model.wire.HelloFrame
import nebrio.model.wire.Json
import nebrio.model.wire.JsonArray
import nebrio.model.wire.JsonObject
import nebrio.model.wire.JsonValue
import nebrio.model.wire.LiveFrame
import nebrio.model.wire.PairRequest
import nebrio.model.wire.Request
import nebrio.model.wire.Request2
import nebrio.model.wire.TerminalFrame
import nebrio.model.wire.Interpreter
import nebrio.model.wire.Words
import nebrio.testing.Fixtures
import nebrio.testing.jstr
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import nebrio.testing.set

/** Every sample of the contract against the app's reader and writer. */
class SamplesTest {
    /** The computer's own commands and the file a release is announced by: read by the server, nothing an app is ever given. */
    private val notAnApps = listOf("cli.", "release.manifest")
    private val mine = Fixtures.dir.list()!!.filter { it.endsWith(".json") }.map { it.removeSuffix(".json") }.filter { n -> notAnApps.none(n::startsWith) }.sorted()

    private fun stem(name: String) = name.substringBefore('~')
    private fun asks(name: String) = stem(name).endsWith(".request")

    /** A sample that holds something this version doesn't know has it in its name (a device nobody knows is an answer like any other). */
    private fun unknown(name: String) = Regex("~([a-z0-9-]+-)?unknown(-|$)").containsMatchIn(name) && "device-unknown" !in name

    private fun request(name: String): Decoded<*> = Fixtures.text(name).let { text ->
        when (stem(name)) {
            "http.pair.request" -> Interpreter.readPairRequest(text)
            else -> Interpreter.readRequest(text)
        }
    }

    private fun answer(name: String): Decoded<*> = Fixtures.text(name).let { text ->
        when (stem(name)) {
            "http.pair.answer" -> Interpreter.readPairAnswer(text)
            "http.certificate.answer" -> Interpreter.readCertificateAnswer(text)
            "http.hello.answer" -> Interpreter.readHelloAnswer(text)
            "http.upload.answer" -> Interpreter.readUploadAnswer(text)
            "http.app_log.answer" -> Interpreter.readAppLogAnswer(text)
            else -> {
                val asked = Interpreter.readRequest(Fixtures.text(stem(name).removeSuffix(".answer") + ".request")).valueOrNull()!!
                // A sample stands for itself: only what ties an answer to its request is put in.
                Interpreter.readAnswer(Fixtures.obj(name).also { it["requestId"] = jstr(asked.requestId.value) }.let(Json::write), asked)
            }
        }
    }

    private fun frame(name: String): Decoded<*> = Fixtures.text(name).let { text ->
        when {
            name.startsWith("terminal.") -> Interpreter.readTerminal(text)
            name.startsWith("speech.") -> Interpreter.readSpeech(text)
            stem(name) == "http.refusal" -> Interpreter.readRefusal(text)
            stem(name) == "hello" -> Interpreter.readHello(text)
            else -> Interpreter.readLive(text)
        }
    }

    private fun read(name: String): Decoded<*> = when {
        asks(name) -> request(name)
        stem(name).endsWith(".answer") -> answer(name)
        else -> frame(name)
    }

    /** What the app would put on the wire for [value]; null: nothing writes it. */
    private fun written(name: String, value: Any?): String? = when (value) {
        is Request<*> -> Interpreter.write(value)
        is HelloFrame -> Interpreter.write(value)
        is PairRequest -> Interpreter.write(value)
        is TerminalFrame -> Interpreter.write(value)
        is SpeechFrame -> Interpreter.write(value)
        is LiveFrame.Tick -> Interpreter.write((Interpreter.readTick(Fixtures.text(name)) as Decoded.Ok).value)
        else -> null
    }

    /** The order of an object's fields says nothing. */
    private fun plain(v: JsonValue): String = when (v) {
        is JsonObject -> v.members.toSortedMap().entries.joinToString(",", "{", "}") { "${it.key}:${plain(it.value)}" }
        is JsonArray -> v.items.joinToString(",", "[", "]", transform = ::plain)
        else -> Json.write(v)
    }

    private fun none(wrong: List<String>) = assertEquals("", wrong.joinToString("\n"))

    @Test fun `every sample is read, and what is new to the app in it is noted, in those whose name says so and in no other`() {
        assertTrue("the samples are there: ${mine.size}", mine.size > 1_000 && mine.count(::unknown) > 50)
        none(mine.mapNotNull { name ->
            when (val d = runCatching { read(name) }.getOrElse { return@mapNotNull "$name: $it" }) {
                // A request is refused whole by whoever doesn't know all of it: nobody does half of what was asked.
                is Decoded.Failed -> if (asks(name) && unknown(name)) null else "$name: ${d.failure}"
                is Decoded.Ok -> when {
                    unknown(name) -> if (d.notes == DecodeNotes.None) "$name: nothing noted" else null
                    d.notes != DecodeNotes.None -> "$name: ${d.notes}"
                    else -> null
                }
            }
        })
    }

    @Test fun `every message an app sends is written as its sample is, and is the same when it is read again`() {
        val frames = setOf("hello", "tick", "terminal.input", "terminal.resize")
        val sent = mine.filter { asks(it) || stem(it) in frames || it.startsWith("speech.") && !stem(it).endsWith(".answer") && Fixtures.obj(it).members["type"].let { t -> t != null && t != jstr("speech_changed") } }
        assertTrue("the requests are there: ${sent.size}", sent.size > 200)
        none(sent.mapNotNull { name ->
            val value = (read(name) as? Decoded.Ok<*> ?: return@mapNotNull if (unknown(name)) null else "$name: not read").value
            // Words nobody knows aren't sent on (KindsTest); requests that hold some can be read all the same.
            val text = try { written(name, value) ?: return@mapNotNull "$name: nothing writes it" } catch (e: nebrio.model.wire.WireWriteException) { return@mapNotNull if (unknown(name)) null else "$name: $e" }
            if (unknown(name) && !asks(name)) return@mapNotNull null
            val again: Any? = when (value) {
                is Request<*> -> Interpreter.readRequest(text).valueOrNull()
                is SpeechFrame -> Interpreter.readSpeech(text).valueOrNull()
                else -> value
            }
            // A code and a key are characters that can be wiped, alike only to themselves: those are compared as written.
            val same = again == value || value is Request<*> && value.type in setOf("signin.code", "provider.check", "provider.save") && again is Request<*> && Interpreter.write(again) == text
            when {
                plain(Json.parse(text)) != plain(Fixtures.obj(name)) -> "$name\n  written ${plain(Json.parse(text))}\n  sample  ${plain(Fixtures.obj(name))}"
                !same -> "$name: read again as something else"
                else -> null
            }
        })
        // The type a request says is the one its sample is named after.
        none(sent.filter { asks(it) && !it.startsWith("http.") }.mapNotNull { n -> (read(n).let { it as? Decoded.Ok<*> }?.value as? Request<*>)?.let { r -> "$n: ${r.type}".takeIf { r.type + ".request" != stem(n) } } })
    }

    @Test fun `a request that needs a feature says the one the protocol gives it`() {
        val sections = File(Fixtures.dir.parentFile, "PROTOCOL.md").readText().split("\n#### ").drop(1)
        var told = 0
        none(mine.filter { it.endsWith(".request") && !it.startsWith("http.") }.mapNotNull { name ->
            val r = request(name).valueOrNull() as? Request2<*> ?: return@mapNotNull null
            if (r.feature == Feature.Unknown) return@mapNotNull "${r.type}: a feature nobody knows"
            val section = sections.firstOrNull { "`${r.type}`" in it.substringBefore('\n') }?.substringBefore("\n### ") ?: return@mapNotNull "${r.type}: no heading"
            val says = Regex("""^Feature: `([a-z_]+)`""", RegexOption.MULTILINE).find(section)?.groupValues?.get(1) ?: return@mapNotNull null
            told++
            if (says == r.feature?.wire) null else "${r.type}: ${r.feature?.wire}, the protocol says $says"
        })
        assertTrue("the protocol names features: $told", told >= 6)
    }

    @Test fun `every word the contract leaves open for more is known to the reader`() {
        val tables = listOf("V", "V2", "V3").flatMap { part ->
            val c = Class.forName("nebrio.model.wire.$part"); val it = c.getField("INSTANCE").get(null)
            c.declaredFields.filter { f -> f.type == Words::class.java }.map { f -> f.isAccessible = true; f.get(it) as Words<*> }
        }
        val sets = File(Fixtures.dir.parentFile, "ts").listFiles()!!.filter { it.name.removeSuffix(".ts") !in OnlyTheServers }.sorted().flatMap { f ->
            Regex("""open\(\[([^\]]+)]""").findAll(f.readText()).map { m -> f.name to Regex(""""([a-z_]+)"""").findAll(m.groupValues[1]).map { it.groupValues[1] }.toList() }
        }
        assertTrue("${tables.size} tables, ${sets.size} sets", tables.size > 50 && sets.size > 25)
        // What a change of model does to the running turn is read by the words its own enum has.
        val turn = ChangeTaken.TurnUnderway.entries.map { it.wire }.toSet()
        none(sets.filter { (_, words) -> tables.none { t -> words.all(t::known) } && !turn.containsAll(words) }.map { it.toString() })
    }
}

/** Parts of the contract no app reads: the computer's commands and the server's own files. */
private val OnlyTheServers = setOf("cli", "storage")
