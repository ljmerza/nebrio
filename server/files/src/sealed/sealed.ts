/** The requests about what a session on a copy did, put together, and what is looked after when the server starts. */
import type { Handlers } from "../ports.ts"
import { bring, discard } from "./bring.ts"
import { GOING, SealedHost, type SealedDeps } from "./host.ts"
import { Pushing, type PushHook } from "./push.ts"
import { diff, openPatch, read } from "./read.ts"
import type { Tools } from "./tools.ts"

export type SealedRequest = "sealed.patch.open" | "sealed.work.bring" | "sealed.work.diff" | "sealed.work.discard" | "sealed.work.proposal" | "sealed.work.push" | "sealed.work.read"

export class Sealed {
  readonly #h: SealedHost
  readonly #pushing: Pushing

  constructor(d: SealedDeps, tools: Tools, hook?: PushHook) {
    this.#h = new SealedHost(d)
    this.#pushing = new Pushing(this.#h, tools, hook)
  }

  get handlers(): { [K in SealedRequest]: NonNullable<Handlers[K]> } {
    const h = this.#h
    return {
      "sealed.work.read": (req) => read(h, req),
      "sealed.work.diff": (req, ctx) => diff(h, req, ctx),
      "sealed.work.bring": (req, ctx) => bring(h, req, ctx),
      "sealed.work.discard": (req, ctx) => discard(h, req, ctx),
      "sealed.work.proposal": (req, ctx) => this.#pushing.proposal(req, ctx),
      "sealed.work.push": (req, ctx) => this.#pushing.push(req, ctx),
      "sealed.patch.open": (req, ctx) => openPatch(h, req, ctx),
    }
  }

  /**
   * Before any request is answered: what a stop cut off in the middle of a bringing is put back, or noted as brought. Copies on
   * their way out go on going, and pushes that were cut off are asked about at their place, both without anybody waiting.
   */
  async start(): Promise<void> {
    const { folder } = this.#h.d.storage
    for (const whose of await folder.list("copies")) {
      const rel = `copies/${whose}`
      if ((await folder.info(rel))?.kind !== "folder") continue
      const lies = { with: whose, rel, keep: folder.abs(rel) }
      await this.#h.recover(lies)
      if (await folder.info(`${rel}/${GOING}`)) this.#h.clear(lies)
    }
    await this.#pushing.start()
  }

  /** Until nothing goes on that nobody asked for. */
  async idle(): Promise<void> {
    await this.#h.idle()
    await this.#pushing.idle()
  }
}
