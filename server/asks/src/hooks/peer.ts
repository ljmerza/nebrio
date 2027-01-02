/**
 * Who is on the other end of a loopback connection: the user the connecting socket belongs to, read from the kernel's
 * table of TCP sockets (`/proc/net/tcp`, `/proc/net/tcp6`). Hooks are taken only from this person's own programs.
 */
import { readFile } from "node:fs/promises"

const hexPort = (p: number) => p.toString(16).toUpperCase().padStart(4, "0")

/**
 * The uid owning the socket whose local port is `remotePort` and whose remote port is `localPort` (the other end of our
 * connection), or undefined when the tables can't be read (not Linux) or it isn't found.
 */
export async function peerUid(localPort: number, remotePort: number, proc = "/proc"): Promise<number | undefined> {
  const want = `:${hexPort(remotePort)}`
  const theirs = `:${hexPort(localPort)}`
  for (const table of ["net/tcp", "net/tcp6"]) {
    let text: string
    try {
      text = await readFile(`${proc}/${table}`, "utf8")
    } catch {
      continue
    }
    for (const line of text.split("\n").slice(1)) {
      const f = line.trim().split(/\s+/)
      if (f.length < 8) continue
      if (f[1]!.endsWith(want) && f[2]!.endsWith(theirs)) {
        const uid = Number(f[7])
        if (Number.isInteger(uid)) return uid
      }
    }
  }
  return undefined
}
