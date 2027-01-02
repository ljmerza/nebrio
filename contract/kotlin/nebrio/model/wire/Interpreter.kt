/**
 * The app's one way between JSON text and the model (PROTOCOL.md; `ts/frames.ts`). Nothing else in the app knows the
 * wire's shapes. Every read returns a [Decoded] (never throws, whatever arrives); every write returns JSON text.
 *
 * ```
 * // the live connection
 * when (val frame = Interpreter.readLive(text)) {
 *     is Decoded.Failed -> dropFrame(frame.failure)          // a snapshot that fails → reconnect (PROTOCOL §1.6)
 *     is Decoded.Ok -> when (val f = frame.value) {
 *         is LiveFrame.Event -> picture.apply(f.event)        // ServerEvent.Unrecognised still counts for seq
 *         is LiveFrame.Tick -> clock.heard(f.at)
 *         is LiveFrame.Answer -> pending.remove(f.requestId)?.let { req -> req.complete(f.outcome(req)) }
 *     }
 * }
 * socket.send(Interpreter.write(StopTurn(RequestId("r-1"), SessionId("6b1f…"))))
 * ```
 */
package nebrio.model.wire

import nebrio.model.common.At
import nebrio.model.common.Outcome
import nebrio.model.common.Refusal
import nebrio.model.common.RequestId
import java.io.Reader

/** One frame from `/v1/live`. */
sealed interface LiveFrame {
    data class Event(val event: ServerEvent) : LiveFrame
    /** The server's clock, for the clock offset. */
    data class Tick(val at: At) : LiveFrame

    /**
     * An answer, matched to its request by [requestId]; read against that request with [decode] or [outcome]. Holds the
     * answer's parsed body until then.
     */
    class Answer internal constructor(val requestId: RequestId, val to: String, private val body: JsonObject) : LiveFrame {
        /** The whole answer frame, read as [request] expects. Fails ([DecodeFailure.Kind.NotThisRequest]) for another request. */
        fun <T> decode(request: Request<T>): Decoded<AnswerFrame<T>> = decodeValue(body) { readAnswerFor(request) }

        /** What became of [request]: its result, a refusal, or "not known" when the answer can't be read. */
        fun <T> outcome(request: Request<T>): Outcome<T> = outcomeOf(decode(request))

        override fun toString(): String = "Answer($requestId, $to)"
    }
}

object Interpreter {
    // ---- server → app: the live connection

    /** One frame from `/v1/live`: an event, a tick, or an answer. At most 4 MiB ([JsonLimits.ServerFrame]). */
    fun readLive(text: String, limits: JsonLimits = JsonLimits.ServerFrame): Decoded<LiveFrame> = decodeText(text, limits) { readLiveFrame() }

    /** The same, read from a stream without first holding the whole text. */
    fun readLive(reader: Reader, limits: JsonLimits = JsonLimits.ServerFrame): Decoded<LiveFrame> = decodeReader(reader, limits) { readLiveFrame() }

    /** An event alone (e.g. a snapshot kept from before). */
    fun readEvent(text: String, limits: JsonLimits = JsonLimits.ServerFrame): Decoded<ServerEvent> = decodeText(text, limits) { readServerEvent() }

    /** An answer text read directly against its request. */
    fun <T> readAnswer(text: String, request: Request<T>, limits: JsonLimits = JsonLimits.ServerFrame): Decoded<AnswerFrame<T>> =
        decodeText(text, limits) { readAnswerFor(request) }

    /** What became of [request], from its answer's text; an unreadable answer is [Outcome.NotKnown]. */
    fun <T> outcome(text: String, request: Request<T>): Outcome<T> = outcomeOf(readAnswer(text, request))

    // ---- server → app: the terminal channel

    fun readTerminal(text: String, limits: JsonLimits = JsonLimits.ServerFrame): Decoded<TerminalFrame> = decodeText(text, limits) { readTerminalFrame() }

    /** The speech channel, both ways. */
    fun readSpeech(text: String): Decoded<nebrio.model.speech.SpeechFrame> = decodeText(text, JsonLimits.HttpBody) { readSpeechFrame() }
    fun write(frame: nebrio.model.speech.SpeechFrame): String = writeSpeech(frame)

    // ---- server → app: HTTP bodies

    fun readHelloAnswer(text: String): Decoded<HelloAnswer> = decodeText(text, JsonLimits.HttpBody) { readHelloAnswer() }
    fun readPairAnswer(text: String): Decoded<PairAnswer> = decodeText(text, JsonLimits.HttpBody) { readPairAnswer() }
    fun readCertificateAnswer(text: String): Decoded<CertificateAnswer> = decodeText(text, JsonLimits.HttpBody) { readCertificateAnswer() }
    fun readUploadAnswer(text: String): Decoded<UploadAnswer> = decodeText(text, JsonLimits.HttpBody) { readUploadAnswer() }
    fun readAppLogAnswer(text: String): Decoded<AppLogAnswer> = decodeText(text, JsonLimits.HttpBody) { readAppLogAnswer() }
    /** The body of any non-2xx answer (`http.refusal`). */
    fun readRefusal(text: String): Decoded<Refusal> = decodeText(text, JsonLimits.HttpBody) { readRefusal() }

    // ---- app → server

    /** A request frame. Throws [WireWriteException] only for a model value that can't be sent. */
    fun write(request: Request<*>): String = writeRequest(request)
    fun write(hello: HelloFrame): String = writeHello(hello)
    fun write(tick: TickFrame): String = writeTick(tick)
    /** `terminal.input` and `terminal.resize` (the others are written too, for fakes). */
    fun write(frame: TerminalFrame): String = writeTerminal(frame)
    fun write(pair: PairRequest): String = writePairRequest(pair)

    /** Whether [text] is JSON a setting's value or an MCP server's definition may hold. */
    fun isJsonText(text: String): Boolean = try { Json.parse(text, JsonLimits(1_000_000, 64)); true } catch (_: JsonSyntaxError) { false }

    // ---- what an app sends, read back (for tests and fake servers)

    fun readRequest(text: String): Decoded<Request<*>> = decodeText(text, JsonLimits.ServerFrame) { readRequest() }
    fun readHello(text: String): Decoded<HelloFrame> = decodeText(text, JsonLimits.HttpBody) { readHelloFrame() }
    fun readTick(text: String): Decoded<TickFrame> = decodeText(text, JsonLimits.HttpBody) { readTickFrame() }
    fun readPairRequest(text: String): Decoded<PairRequest> = decodeText(text, JsonLimits.HttpBody) { readPairRequest() }
}

internal inline fun <T> decodeReader(reader: Reader, limits: JsonLimits, read: Val.() -> T): Decoded<T> {
    val json = try { Json.parse(reader, limits) } catch (e: JsonSyntaxError) { return Decoded.Failed(syntaxFailure(e)) }
    catch (e: RuntimeException) { return Decoded.Failed(DecodeFailure(DecodeFailure.Kind.Internal, "$", e.javaClass.simpleName)) }
    catch (e: StackOverflowError) { return Decoded.Failed(DecodeFailure(DecodeFailure.Kind.TooDeep, "$", "nested too deep")) }
    return decodeValue(json, read)
}
