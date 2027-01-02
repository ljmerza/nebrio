/**
 * `folders.allow` and `folders.take_back` (PROTOCOL §6.7, SAFETY CS-39): a yes for one folder beside the projects folder. The judge says which
 * folder a path lies in and whether a yes for it may be asked for at all; what is closed is so above every yes.
 */
import type { Reply, RequestOf, Yeses } from "../../codec/src/index.ts"
import type { ServerStorage } from "../../storage/src/index.ts"
import { refusalOf, type Files } from "./files.ts"
import { shortText } from "./guard.ts"
import type { Judge } from "./judge.ts"
import type { Clock } from "./ports.ts"
import { FOLDERS } from "./values.ts"
import { forbidden } from "./words.ts"

export interface AllowedDeps {
  judge: Judge
  files: Files
  storage: Pick<ServerStorage, "devices" | "settings">
  yeses: Yeses
  clock: Clock
  /** What this computer is called. */
  computer(): string
  /** Every device is told of the settings as they are now. */
  changed(byDevice: string): void
}

export class Allowed {
  readonly #d: AllowedDeps

  constructor(d: AllowedDeps) {
    this.#d = d
  }

  async allow(req: RequestOf<"folders.allow">, ctx: { deviceId: string }): Promise<Reply<"folders.allow">> {
    const { judge, storage, yeses } = this.#d
    const at = this.#d.files.target(req.path, req.sessionId)
    if ("refused" in at) return at as Reply<"folders.allow">
    const to = await judge.folderToAllow(at.ok)
    if (!("folder" in to)) return { refused: refusalOf(to, judge, at.ok, { of: "folder" }) }
    const { folder, already } = to
    if (already) return { ok: { folder, already } }
    if (storage.settings.allowedFolders().length >= FOLDERS.allowed) return { refused: forbidden(`${FOLDERS.allowed} folders are open to your devices already. Take one of them back first.`) }
    const refused = yeses.ask(ctx.deviceId, req, [{
      kind: "allow_folder",
      says: `Let your paired devices see what is in ${shortText(folder, FOLDERS.pathShown).text} on ${this.#d.computer()}? All of them can, until you take it back. They won't get its keys and sign-ins: for those somebody has to sit at the computer.`,
    }])
    if (refused) return { refused }
    await storage.settings.allowFolder({ folder, since: this.#d.clock.now(), deviceName: storage.devices.get(ctx.deviceId)?.name ?? "" })
    this.#d.changed(ctx.deviceId)
    return { ok: { folder, already } }
  }

  async takeBack(req: RequestOf<"folders.take_back">, ctx: { deviceId: string }): Promise<Reply<"folders.take_back">> {
    const { already } = await this.#d.storage.settings.takeFolderBack(req.folder)
    if (!already) this.#d.changed(ctx.deviceId)
    return { ok: { done: true, already } }
  }
}
