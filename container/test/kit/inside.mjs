// Loaded into every Node of a stand-in container: it sees the mounts, the name and the user of a container, and a full volume where the test
// filled it. The product's files stay as they are shipped.
import fs from "node:fs"
import { syncBuiltinESMExports } from "node:module"
import os from "node:os"

const { NEBRIO_STATE: data, STANDIN_MOUNTS: mounts, STANDIN_HOST: host, STANDIN_UID: uid } = process.env
if (host) os.hostname = () => host
if (uid) process.getuid = () => Number(uid)
if (mounts !== undefined) {
  const { readFileSync, writeFileSync, existsSync } = fs
  // Nobody has logged in to a container, so the system made no folder for the user's sockets there.
  fs.existsSync = (p) => !String(p).startsWith("/run/user/") && existsSync(p)
  fs.readFileSync = (p, ...o) => (p === "/proc/self/mountinfo" ? mounts.split(",").filter(Boolean).map((m) => `1 1 0:1 / ${m} rw - ext4 /dev/x rw\n`).join("") : readFileSync(p, ...o))
  fs.writeFileSync = (p, ...o) => {
    if (String(p).endsWith("/.nebrio-container-try") && existsSync(`${data}/../home/fill`)) throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" })
    return writeFileSync(p, ...o)
  }
}
syncBuiltinESMExports()
