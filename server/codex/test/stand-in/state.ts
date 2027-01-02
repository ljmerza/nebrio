import path from "node:path"

/** What `codex app-server daemon version` prints, in the order recorded: one line, with the running server's version only when one runs. */
export function serverState(o: { running?: string; folder: string; socketPath: string; cliVersion: string }): string {
  const state = {
    status: o.running === undefined ? "notRunning" : "running",
    managedCodexPath: path.join(o.folder, "packages/app-server-daemon/current/bin/codex"),
    managedCodexVersion: null,
    socketPath: o.socketPath,
    cliVersion: o.cliVersion,
    ...(o.running === undefined ? {} : { appServerVersion: o.running }),
  }
  return JSON.stringify(state) + "\n"
}
