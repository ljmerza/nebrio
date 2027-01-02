package nebrio.connection

import nebrio.platform.*
import nebrio.connection.Persist.bytes
import nebrio.connection.Persist.int
import nebrio.connection.Persist.long
import nebrio.connection.Persist.longOrNull
import nebrio.connection.Persist.obj
import nebrio.connection.Persist.objOrNull
import nebrio.connection.Persist.objects
import nebrio.connection.Persist.str
import nebrio.connection.Persist.strOrNull
import nebrio.model.common.DeviceId
import nebrio.model.common.LocalAt
import nebrio.model.common.ServerId
import nebrio.model.common.ServerKey
import nebrio.model.connection.Address
import nebrio.model.connection.MachineKind
import nebrio.model.connection.ServerRecord
import nebrio.model.wire.JsonObject

/**
 * A server the person forgot while it couldn't be told (PROTOCOL.md §6.1): kept for [ForgottenServer.KeepMillis]
 * only so that `server.forget_me` can be sent if the same certificate answers at a remembered address.
 */
data class ForgottenServer(
    val key: ServerKey,
    val serverId: ServerId,
    val name: String,
    val pins: List<ServerRecord.Pin>,
    val addresses: List<Address>,
    val pairedAddress: Address?,
    val deviceId: DeviceId,
    val certificate: ServerRecord.DeviceCertificate,
    val forgottenAt: LocalAt,
) {
    companion object { const val KeepMillis = 30L * 24 * 3600 * 1000 }

    fun asRecord(): ServerRecord = ServerRecord(
        key = key, serverId = serverId, pairedName = name, lastName = null, machine = MachineKind.Unknown, pins = pins,
        directAddresses = addresses, pairedAddress = pairedAddress, deviceId = deviceId, certificate = certificate,
        pairedAt = 0, ordinal = Int.MAX_VALUE, unpairedAt = null, disconnectedAt = null,
    )
}

/** What is kept about the servers, in `servers.json`: the records, the address that last worked, and the forgotten list. */
class ServerStore(private val files: FileStore, private val clock: Clock) {
    companion object { const val FILE = "servers.json" }

    data class Saved(val records: List<ServerRecord>, val lastWorked: Map<ServerKey, Address>, val forgotten: List<ForgottenServer>, val damaged: Boolean)

    private val lock = Any()
    /** The file as last read, so fields and records' fields this version doesn't know are written back (STORAGE.md §1). */
    private var readRoot: JsonObject? = null
    private var readRecords: Map<String, JsonObject> = emptyMap()
    private var readForgotten: Map<String, JsonObject> = emptyMap()

    fun load(): Saved = synchronized(lock) {
        val bytes = files.read(FILE) ?: return Saved(emptyList(), emptyMap(), emptyList(), false)
        val root = Persist.read(bytes)
        try {
            if (root == null) throw Persist.Broken("root")
            val records = root.objects("servers").map(::record)
            val last = root.objects("lastWorked").associate { ServerKey(it.str("key")) to address(it.obj("address")) }
            val forgotten = root.objects("forgotten").map(::forgotten)
            readRoot = root
            readRecords = root.objects("servers").associateBy { it.str("key") }
            readForgotten = root.objects("forgotten").associateBy { it.str("key") }
            Saved(records, last, forgotten, false)
        } catch (_: Persist.Broken) {
            files.setAside(FILE, clock.now())
            Saved(emptyList(), emptyMap(), emptyList(), true)
        }
    }

    fun save(records: List<ServerRecord>, lastWorked: Map<ServerKey, Address>, forgotten: List<ForgottenServer>) = synchronized(lock) {
        files.write(FILE, Persist.fileKeeping(readRoot,
            "servers" to records.map { Persist.keeping(encode(it), readRecords[it.key.value]) },
            "lastWorked" to lastWorked.map { (k, a) -> Persist.obj("key" to k.value, "address" to encode(a)) },
            "forgotten" to forgotten.map { Persist.keeping(encode(it), readForgotten[it.key.value]) },
        ))
    }

    private fun encode(a: Address) = Persist.obj("host" to a.host, "port" to a.port)
    private fun address(o: JsonObject) = Address(o.str("host"), o.int("port"))
    private fun encode(p: ServerRecord.Pin) = Persist.obj("fingerprint" to p.fingerprint, "notBefore" to p.notBefore, "notAfter" to p.notAfter)
    private fun pin(o: JsonObject) = ServerRecord.Pin(o.str("fingerprint"), o.longOrNull("notBefore"), o.long("notAfter"))
    private fun encode(c: ServerRecord.DeviceCertificate) = Persist.obj("der" to c.der, "notAfter" to c.notAfter, "renewFrom" to c.renewFrom)
    private fun certificate(o: JsonObject) = ServerRecord.DeviceCertificate(o.bytes("der"), o.long("notAfter"), o.long("renewFrom"))

    private fun encode(r: ServerRecord) = Persist.obj(
        "key" to r.key.value, "serverId" to r.serverId.value, "pairedName" to r.pairedName, "lastName" to r.lastName,
        "machine" to r.machine.wire, "pins" to r.pins.map(::encode), "directAddresses" to r.directAddresses.map(::encode),
        "pairedAddress" to r.pairedAddress?.let(::encode), "deviceId" to r.deviceId.value,
        "certificate" to encode(r.certificate), "pairedAt" to r.pairedAt, "ordinal" to r.ordinal, "unpairedAt" to r.unpairedAt, "disconnectedAt" to r.disconnectedAt,
    )

    private fun record(o: JsonObject) = ServerRecord(
        key = ServerKey(o.str("key")), serverId = ServerId(o.str("serverId")), pairedName = o.str("pairedName"), lastName = o.strOrNull("lastName"),
        machine = MachineKind.entries.firstOrNull { it.wire == o.str("machine") } ?: MachineKind.Unknown,
        pins = o.objects("pins").map(::pin), directAddresses = o.objects("directAddresses").map(::address),
        pairedAddress = o.objOrNull("pairedAddress")?.let(::address), deviceId = DeviceId(o.str("deviceId")),
        certificate = certificate(o.obj("certificate")), pairedAt = o.long("pairedAt"), ordinal = o.int("ordinal"),
        unpairedAt = o.longOrNull("unpairedAt"), disconnectedAt = o.longOrNull("disconnectedAt"),
    )

    private fun encode(f: ForgottenServer) = Persist.obj(
        "key" to f.key.value, "serverId" to f.serverId.value, "name" to f.name, "pins" to f.pins.map(::encode),
        "addresses" to f.addresses.map(::encode), "pairedAddress" to f.pairedAddress?.let(::encode), "deviceId" to f.deviceId.value,
        "certificate" to encode(f.certificate), "forgottenAt" to f.forgottenAt,
    )

    private fun forgotten(o: JsonObject) = ForgottenServer(
        ServerKey(o.str("key")), ServerId(o.str("serverId")), o.str("name"), o.objects("pins").map(::pin), o.objects("addresses").map(::address),
        o.objOrNull("pairedAddress")?.let(::address), DeviceId(o.str("deviceId")), certificate(o.obj("certificate")),
        o.long("forgottenAt"),
    )
}
