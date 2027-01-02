/**
 * The JSON bodies of the HTTP calls made before and beside the live connection (PROTOCOL.md §2; `ts/connection.ts`).
 * The contract's Kotlin has no types for these; they live here, next to the frames, named as in `frames.ts`'s registry.
 */
package nebrio.model.wire

import androidx.compose.runtime.Immutable
import nebrio.model.common.At
import nebrio.model.common.DeviceId
import nebrio.model.common.AppMark
import nebrio.model.common.ServerId
import nebrio.model.common.UploadId
import nebrio.model.connection.AppOffer
import nebrio.model.connection.MachineKind
import nebrio.model.connection.Platform

/** `GET /v1/hello`. Holds nothing secret. [appOffer] null = known: nothing on offer. */
@Immutable
data class HelloAnswer(
    val speaks: List<Int>,
    /** A claim, for showing only. */
    val name: String,
    val serverId: ServerId,
    val machine: MachineKind,
    /** The word as sent, kept for a machine kind only a newer server knows. */
    val machineRaw: String,
    val version: String,
    val appOffer: AppOffer?,
    /** A pairing code is on display now. */
    val pairing: Boolean,
) {
    /** PROTOCOL.md §2.2 step 2: this app speaks 1 only. */
    val speaksOurs: Boolean get() = PROTOCOL_VERSION in speaks
}

/** `POST /v1/join`. The code is held only until this is written and sent; never shown by [toString] (SAFETY CS-12, CS-55). */
class PairRequest(
    val code: CharArray,
    /** What the device says of itself, all of it. */
    val device: Device,
    val protocol: Int = PROTOCOL_VERSION,
) {
    /** [appMark]: with a new key the server drops the entry that has the same mark. [name]: as its person set it. */
    @Immutable data class Device(val appMark: AppMark, val name: String, val model: String, val platform: Platform)

    override fun equals(other: Any?): Boolean = other is PairRequest && code.contentEquals(other.code) &&
        device == other.device && protocol == other.protocol

    override fun hashCode(): Int = listOf(device, protocol).hashCode()
    override fun toString(): String = "PairRequest(code=<code>)"
}

/** The device is in: nothing has to follow. [replaced]: the entry that went, where this installation was listed with another key. */
@Immutable
data class PairAnswer(val serverId: ServerId, val name: String, val deviceId: DeviceId, val certificate: CertificateAnswer, val replaced: DeviceId?)

/** The device certificate, DER, base64: with a paired device's first yes, and from `POST /v1/certificate`. */
@Immutable
data class CertificateAnswer(val certificate: String, val notAfter: At, val renewFrom: At)

/** `PUT /v1/uploads/<id>` once complete: the server's cleaned [name]. */
@Immutable
data class UploadAnswer(val uploadId: UploadId, val name: String, val size: Long, val keptUntil: At, val picture: Boolean)

/** `POST /v1/app-logs`: where the log now is on the server. */
@Immutable
data class AppLogAnswer(val savedAt: String, val size: Long)

const val PROTOCOL_VERSION = 1
