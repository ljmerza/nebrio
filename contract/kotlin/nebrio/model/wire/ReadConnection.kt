/** Readers for the server's facts and the HTTP bodies (`ts/connection.ts`). */
package nebrio.model.wire

import nebrio.model.common.Limits
import nebrio.model.common.DeviceId
import nebrio.model.common.AppMark
import nebrio.model.common.ServerId
import nebrio.model.common.UploadId
import nebrio.model.connection.Address
import nebrio.model.connection.AllowedFolder
import nebrio.model.connection.AppOffer
import nebrio.model.connection.Battery
import nebrio.model.connection.DeviceListing
import nebrio.model.connection.Feature
import nebrio.model.connection.MachineCan
import nebrio.model.connection.ServerFacts
import nebrio.model.connection.WhoServes
import nebrio.model.connection.ServerLogState
import nebrio.model.connection.ServerNotice
import nebrio.model.connection.ServerSettings
import nebrio.model.connection.ServerUpdate

internal fun Val.readAppOffer(): AppOffer = obj {
    AppOffer(
        version = str("version", max = 40),
        versionCode = long("versionCode", 1),
        size = optLong("size", 0),
        sha256 = str("sha256", min = 64, max = 64),
        source = enumWord("source", V.offerSource),
        trial = optBool("trial") == true,
    )
}

internal fun Val.readHelloAnswer(): HelloAnswer = obj {
    lit("product", "nebrio")
    val machineRaw = req("machine").word(V.machine)
    HelloAnswer(
        speaks = list("speaks", 16) { int(1) },
        name = str("name", max = 200),
        serverId = ServerId(str("serverId", max = 64)),
        machine = V.machine.of(machineRaw) ?: nebrio.model.connection.MachineKind.Unknown,
        machineRaw = machineRaw,
        version = str("version", max = 40),
        appOffer = nullable("appOffer")?.readAppOffer(),
        pairing = bool("pairing"),
    )
}

internal fun Val.readPairRequest(): PairRequest = obj {
    litInt("protocol", 1)
    PairRequest(
        code = str("code", min = 16, max = 64).toCharArray(),
        device = obj("device") {
            PairRequest.Device(AppMark(str("appMark", min = 20, max = 20)), str("name", min = 1, max = 72), str("model", max = 72), enumWord("platform", V.platform))
        },
    )
}

internal fun Val.readPairAnswer(): PairAnswer = obj {
    PairAnswer(
        serverId = ServerId(str("serverId", max = 64)),
        name = str("name", max = 200),
        deviceId = DeviceId(str("deviceId", max = 64)),
        certificate = CertificateAnswer(certificate = str("certificate", max = Limits.CERTIFICATE), notAfter = at("notAfter"), renewFrom = at("renewFrom")),
        replaced = optStr("replaced", max = 64)?.let(::DeviceId),
    )
}

internal fun Val.readCertificateAnswer(): CertificateAnswer = obj {
    CertificateAnswer(certificate = str("certificate", max = Limits.CERTIFICATE), notAfter = at("notAfter"), renewFrom = at("renewFrom"))
}

internal fun Val.readUploadAnswer(): UploadAnswer = obj {
    UploadAnswer(
        uploadId = UploadId(str("uploadId", max = 64)),
        name = str("name", max = Limits.UPLOAD_NAME),
        size = long("size", 1),
        keptUntil = at("keptUntil"),
        picture = bool("picture"),
    )
}

internal fun Val.readAppLogAnswer(): AppLogAnswer = obj { AppLogAnswer(savedAt = str("savedAt"), size = long("size", 0)) }

internal fun Val.readAddress(): Address = obj { Address(host = str("host", max = 253), port = int("port", 1, 65535)) }

internal fun Val.readWhoServes(): WhoServes = obj {
    WhoServes(
        fingerprint = str("fingerprint", min = 64, max = 64),
        notAfter = at("notAfter"),
        successor = optObj("successor") {
            WhoServes.Successor(fingerprint = str("fingerprint", min = 64, max = 64), notBefore = at("notBefore"), notAfter = at("notAfter"))
        },
    )
}

internal fun Val.readBattery(): Battery = obj {
    when (val k = tag()) {
        "none" -> Battery.None
        "reading" -> Battery.Reading(
            percent = int("percent", 0, 100),
            power = enumWord("power", V.power),
            enoughForMinutes = optInt("enoughForMinutes", 0),
            readAt = at("readAt"),
        )
        else -> { unknownKind("kind", k); Battery.Unrecognised(k) }
    }
}

internal fun Val.readMachineCan(): MachineCan = obj {
    MachineCan(
        signInOnScreen = bool("signInOnScreen"),
        maySleep = optBool("maySleep"),
        sealed = optObj("sealed") {
            if (flag("possible")) MachineCan.Sealed.Possible(bool("homeNetworkPossible"))
            else MachineCan.Sealed.Impossible(enumWord("why", V.sealedWhy))
        },
    )
}

internal fun Val.readServerFacts(): ServerFacts = obj {
    ServerFacts(
        serverId = ServerId(str("serverId", max = 64)),
        name = str("name", max = 200),
        machine = enumWord("machine", V.machine),
        version = str("version", max = 40),
        speaks = list("speaks", 16) { int(1) },
        identity = req("identity").readWhoServes(),
        addresses = list("addresses", 64) { readAddress() },
        statedAddress = opt("statedAddress")?.readAddress(),
        battery = opt("battery")?.readBattery(),
        features = list("features", 200) { enumWord(V.feature) }.toCollection(LinkedHashSet<Feature>()),
        can = req("can").readMachineCan(),
        projectsFolder = str("projectsFolder"),
        startedAt = at("startedAt"),
        timeZone = optStr("timeZone", max = 64),
    )
}

internal fun Val.readServerSettings(): ServerSettings = obj {
    ServerSettings(
        allowedFolders = list("allowedFolders", 100) { obj { AllowedFolder(str("folder"), at("since"), str("deviceName", max = 200)) } },
        continueAfterSignIn = optBool("continueAfterSignIn"),
        withCodex = optBool("withCodex"),
        sealed = optBool("sealed"),
        sealedHomeNetwork = optBool("sealedHomeNetwork"),
        sealedCommand = optBool("sealedCommand"),
        sealedLimit = opt("sealedLimit")?.readSealedLimit(),
        isolatedNote = optEnumWord("isolatedNote", V3.isolatedNote),
        isolatedWorkflows = optEnumWord("isolatedWorkflows", V3.isolatedWorkflows),
        newestModel = optBool("newestModel"),
        agentsNoInternet = optBool("agentsNoInternet"),
        isolatedInternet = optBool("isolatedInternet"),
        isolatedRoom = opt("isolatedRoom")?.readRoomSettings(),
    )
}

internal fun Val.readServerNotice(): ServerNotice = obj {
    ServerNotice(kind = word("kind", V.noticeKind), says = str("says", max = 500), at = at("at"))
}

internal fun Val.readDeviceListing(): DeviceListing = obj {
    DeviceListing(
        deviceId = DeviceId(str("deviceId")),
        name = str("name", max = 72),
        model = str("model", max = 72),
        platform = enumWord("platform", V.platform),
        pairedAt = at("pairedAt"),
        lastConnectedAt = optAt("lastConnectedAt"),
        connectedNow = bool("connectedNow"),
        thisDevice = bool("thisDevice"),
    )
}

internal fun Val.readServerUpdate(): ServerUpdate = obj {
    ServerUpdate(
        switch = obj("switch") {
            if (flag("available")) ServerUpdate.Switch.Available(bool("on"))
            else ServerUpdate.Switch.Impossible(enumWord("why", V.selfUpdateWhy), str("howToUpdate"))
        },
        now = enumWord("now", V.updateNow),
        last = optObj("last") { ServerUpdate.Last(from = str("from"), to = str("to"), at = at("at")) },
        failure = optObj("failure") {
            ServerUpdate.Failure(
                release = optStr("release"),
                why = word("why", V.updateFailureWhy),
                says = str("says"),
                at = at("at"),
                nextTryAt = nullable("nextTryAt")?.long(0),
            )
        },
        lastLookedAt = optAt("lastLookedAt"),
    )
}

internal fun Val.readServerLogState(): ServerLogState = obj {
    ServerLogState(on = bool("on"), endsAt = optAt("endsAt"), size = long("size", 0))
}
