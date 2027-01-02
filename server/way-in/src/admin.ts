/**
 * The owner's socket (PROTOCOL §1.3, SAFETY CS-23): the commands of whoever owns this server, over a Unix socket that only their user can open
 * (0600, in a folder 0700 of theirs), never over the network, so a request relayed from elsewhere can't reach it. One JSON object to a line, each way.
 */
import { chmod, lstat, mkdir, unlink } from "node:fs/promises"
import { createConnection, createServer, type Socket } from "node:net"
import { dirname } from "node:path"
import { OWNER } from "./says.ts"
import { OWNER_LINE_MAX_CHARS, SOCKET_PATH_MAX_BYTES } from "./values.ts"

export interface AdminSession {
  /** Sends one object as a line. Does nothing once the connection is gone. */
  send(o: Record<string, unknown>): void
  /** Ends the connection once what was sent has gone out (the server is done with this command). */
  end(): void
  /** Called once when the connection goes (the owner's command ended); at once if it has gone already. */
  onClose(fn: () => void): void
  readonly closed: boolean
}

/** Runs one command; what it returns is sent as its answer. */
export type AdminRun = (command: Record<string, unknown>, session: AdminSession) => Promise<Record<string, unknown> | null>

type NotOpened = "in_use" | "path_too_long" | "unsafe_folder" | "other"
export type AdminOpen = { ok: true; close(): Promise<void> } | { ok: false; why: NotOpened }

/** Whether somebody answers at a socket: a server that stopped without a word leaves one at which nobody does. */
const answered = (path: string): Promise<boolean> =>
  new Promise((resolve) => {
    const knock = createConnection({ path }, () => resolve(true))
    knock.once("error", () => resolve(false)).once("connect", () => knock.destroy())
  })

/** Makes the place for a socket: a folder only this user can enter, and nothing at the path itself. `null`: it is ready. */
async function makePlace(path: string): Promise<NotOpened | null> {
  const folder = dirname(path)
  await mkdir(folder, { recursive: true, mode: 0o700 })
  const of = await lstat(folder)
  if (!of.isDirectory() || of.uid !== process.getuid!() || (of.mode & 0o077) !== 0) return "unsafe_folder"
  const there = await lstat(path).catch(() => null)
  if (!there) return null
  if (!there.isSocket()) return "other"
  if (await answered(path)) return "in_use"
  await unlink(path)
  return null
}

/** Opens the socket at `path`. */
export async function openAdminSocket(path: string, run: AdminRun): Promise<AdminOpen> {
  // The system would cut a longer path off without a word, and open the socket under another name.
  if (Buffer.byteLength(path) > SOCKET_PATH_MAX_BYTES) return { ok: false, why: "path_too_long" }
  const open = new Set<Socket>()
  const server = createServer((socket) => {
    open.add(socket)
    socket.once("close", () => open.delete(socket))
    serve(socket, run)
  })
  try {
    const why = await makePlace(path)
    if (why) return { ok: false, why }
    await new Promise<void>((resolve, reject) => server.once("error", reject).listen({ path, exclusive: true }, resolve))
    server.on("error", () => undefined)
    await chmod(path, 0o600) // until here the folder alone keeps others out
  } catch {
    server.close()
    return { ok: false, why: "other" }
  }
  return {
    ok: true,
    async close() {
      const closed = new Promise((resolve) => server.close(resolve))
      for (const socket of open) socket.destroy()
      await closed
      await unlink(path).catch(() => undefined) // Node has taken it away already
    },
  }
}

function commandIn(line: string): Record<string, unknown> | null {
  try {
    const read = JSON.parse(line) as { cmd?: unknown } | null
    return typeof read?.cmd === "string" ? (read as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Answers one connection's lines, each after the one before is answered. */
function serve(socket: Socket, run: AdminRun): void {
  const session: AdminSession = {
    send: (o) => void (socket.writable && socket.write(JSON.stringify(o) + "\n")),
    end: () => void socket.end(),
    onClose: (fn) => void (socket.closed ? fn() : socket.once("close", () => fn())),
    get closed() {
      return socket.closed
    },
  }
  const no = (says: string): void => session.send({ ok: false, says })
  const answer = async (line: string): Promise<void> => {
    if (session.closed) return
    const command = commandIn(line)
    if (!command) return no(OWNER.notACommand)
    try {
      const said = await run(command, session)
      if (said) session.send(said)
    } catch {
      no(OWNER.broke)
    }
  }
  let rest = ""
  let before = Promise.resolve()
  socket.setEncoding("utf8")
  socket.on("error", () => socket.destroy())
  const heard = (text: string): void => {
    const lines = (rest + text).split("\n")
    rest = lines.at(-1)!
    // Whoever sends such a line isn't one of our commands: nothing more is heard from there.
    if (lines.some((line) => line.length > OWNER_LINE_MAX_CHARS)) {
      socket.off("data", heard).resume()
      no(OWNER.commandTooLong)
      return session.end()
    }
    for (const line of lines.slice(0, -1)) if (line.trim() !== "") before = before.then(() => answer(line))
  }
  socket.on("data", heard)
}
