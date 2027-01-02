/**
 * What each device is told once, for as long as it is paired, right after a snapshot and never before one: that schedules were lost with a damaged
 * list (STORAGE.md §2.8), and what else the server found in its own files (PROTOCOL.md §3.3, SAFETY.md NS-10).
 */
import { WriteError } from "../../codec/src/index.ts"
import type { ServerNotice } from "../../../contract/ts/connection.ts"
import type { Connection } from "./connection.ts"
import { numbered } from "./events.ts"
import { NOTICES_MAX } from "./limits.ts"
import type { Picture } from "./picture.ts"
import { plainPlace, type Notices, type Report } from "./ports.ts"

/** Two finds are one when they say the same of the same moment. */
const idOf = (n: ServerNotice): string => JSON.stringify([n.at, n.kind, n.says])

export class Told {
  readonly #picture: Picture
  readonly #notices: Notices
  readonly #report: Report
  /** What each device has heard. */
  readonly #heard = new Map<string, { lost: boolean; notices: Set<string> }>()
  /** Which can go out at all; one that can't is said in the log, once. */
  readonly #writable = new Map<string, boolean>()

  constructor(o: { picture: Picture; notices: Notices; report: Report }) {
    this.#picture = o.picture
    this.#notices = o.notices
    this.#report = o.report
  }

  /** Its device was removed; paired again, it begins anew. */
  forget(deviceId: string): void {
    this.#heard.delete(deviceId)
  }

  #heardBy({ deviceId }: Connection): { lost: boolean; notices: Set<string> } {
    const heard = this.#heard.get(deviceId) ?? { lost: false, notices: new Set() }
    this.#heard.set(deviceId, heard)
    return heard
  }

  /** Only what a connection took counts as heard: one that ended with the very frame may not have it. */
  tellLost(connection: Connection): void {
    const event = this.#picture.lostSchedules()
    if (!event || !connection.live || connection.cutOff) return
    const heard = this.#heardBy(connection)
    if (heard.lost) return
    connection.sendEvent(numbered(event))
    heard.lost = connection.live
  }

  tellNotices(connection: Connection): void {
    if (!connection.live || connection.cutOff) return
    const { notices: heard } = this.#heardBy(connection)
    const news = new Map(this.#notices().map((n) => [idOf(n), n]))
    for (const [id, n] of news) if (heard.has(id) || !this.#canGo(id, n)) news.delete(id)
    const ids = [...news.keys()]
    while (ids.length > 0) {
      const some = ids.splice(0, NOTICES_MAX)
      connection.sendEvent(numbered(this.#picture.withNotices(some.map((id) => news.get(id)!))))
      if (!connection.live) return
      for (const id of some) heard.add(id)
    }
  }

  /** One the contract wouldn't carry must not keep back the others. */
  #canGo(id: string, notice: ServerNotice): boolean {
    let can = this.#writable.get(id)
    if (can === undefined) {
      try {
        numbered(this.#picture.withNotices([notice]))
        can = true
      } catch (e) {
        can = false
        const wrong = e instanceof WriteError ? e : new WriteError("$", "could not be written")
        this.#report({ kind: "notice_unwritable", path: plainPlace(wrong), reason: wrong.reason })
      }
      this.#writable.set(id, can)
    }
    return can
  }
}
