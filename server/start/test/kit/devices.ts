/** Paired devices in the state folder: at its start the store stops whatever an unknown one had set. */
import { createHash } from "node:crypto"
import type { ServerStorage } from "../../../storage/src/index.ts"

export async function pair(storage: ServerStorage, ids: readonly string[]): Promise<void> {
  for (const deviceId of ids) {
    if (storage.devices.get(deviceId)) continue
    const digest = createHash("sha256").update(deviceId).digest("hex")
    await storage.devices.add({
      deviceId, appMark: `in-${deviceId}`, name: deviceId, model: "Made-up", platform: "android", pairedAt: 0,
      keySha256: digest, certificate: { fingerprint: digest, serial: "01", notAfter: Number.MAX_SAFE_INTEGER },
    })
  }
}
