/** What devices ask of the box: how it stands, the image, the person's answers to the agent's own questions, and a file that was set aside. */
import path from "node:path"
import { ok, refuse } from "../../codec/src/index.ts"
import { sealedImages } from "../../../contract/ts/reach.ts"
import type { Handlers, RequestContext } from "../../live/src/index.ts"
import { CHOICE_SAYS } from "./choice-words.ts"
import { putBack, standsThere } from "./endcheck.ts"
import { causeOf, weighFolder } from "./folders.ts"
import type { FromDevice } from "./isolated-answers.ts"
import type { SealedImageWord } from "./image.ts"
import { Leftovers } from "./left.ts"
import { Rights } from "./rights.ts"
import type { Side } from "./side.ts"
import { pruneEmpty } from "./small-files.ts"
import { visible } from "./util.ts"
import { SAYS } from "./words.ts"

type Mine = "sealed.status" | "sealed.image.build" | "isolated_answers.give" | "isolated_answers.take_back" | "sealed.put_back"
/** Reading the agent's questions needs a container; a phone waits half a minute for an answer. */
const READ_MS = 20_000

export function boxMessages(s: Side, left: Leftovers): Required<Pick<Handlers, Mine>> {
  const { m, records, runs } = s
  const { o } = m
  const off = (): boolean => !o.storage.settings.isOn("sealed")
  const deviceOf = (ctx: RequestContext): FromDevice => ({ kind: "device", deviceId: ctx.deviceId, deviceName: o.deviceName(ctx.deviceId) ?? "" })
  return {
    "sealed.status": async (req) => {
      if (m.never) return refuse("machine_cannot", m.never.refusal)
      await m.fresh(req.refresh === true)
      return ok(m.status())
    },
    "sealed.image.build": async (req) => {
      const which = req.image ?? "with_tools"
      if (!(sealedImages as readonly unknown[]).includes(which)) return refuse("invalid", CHOICE_SAYS.noImage(String(which)), "no", { field: "image" })
      const images = m.images[which as SealedImageWord]
      if (m.never) return refuse("machine_cannot", m.never.refusal)
      if (off()) return refuse("feature_off", SAYS.sealedOff(o.serverName()))
      if (images.making) return ok({ done: true, already: true })
      // Gigabytes: never into the room the computer keeps for itself (SAFETY TS-158).
      const low = await m.noRoom()
      if (low !== null) return refuse("machine_cannot", SAYS.room.nothingMade(low), "later")
      await m.fresh(true)
      const c = m.facts!.container
      if (c.state !== "ready") return refuse("machine_cannot", c.state === "missing" ? SAYS.docker.missingOn(o.serverName()) : c.says)
      const already = images.making
      if (!already) void images.build().catch(() => {})
      return ok({ done: true, already })
    },
    "isolated_answers.give": async (req, ctx) => {
      if (off()) return refuse("feature_off", SAYS.answers.off)
      await m.knowFirst(READ_MS)
      const by = deviceOf(ctx)
      const r = await m.first.give({ agent: req.agent, question: req.question, digest: req.digest, ...(req.choice !== undefined ? { choice: req.choice } : {}) }, by).catch(() => null)
      if (r === null) return refuse("server_broke", SAYS.answers.notKept, "now")
      if (!r.ok) return r.why === "stale" ? refuse("stale", SAYS.answers.otherWords, "now") : r.why === "gone" ? refuse("gone", SAYS.answers.asksNoMore) : refuse("invalid", SAYS.answers.noLook, "no", { field: "choice" })
      if (!r.already) m.onAnswers(by.deviceName || undefined)
      return ok({ done: true, already: r.already })
    },
    "isolated_answers.take_back": async (req, ctx) => {
      if (off()) return refuse("feature_off", SAYS.answers.off)
      const by = deviceOf(ctx)
      const r = await o.storage.isolatedAnswers.unsay(req.agent, req.what, by).catch(() => null)
      if (r === null) return refuse("server_broke", SAYS.answers.takeBackNotKept, "now")
      const already = r.ok ? r.already : true
      if (!already) m.onAnswers(by.deviceName || undefined)
      return ok({ done: true, already })
    },
    "sealed.put_back": async (req, ctx) => {
      if (Leftovers.isOne(req.fileId)) {
        const r = await left.dealtWith(req.fileId, false, req.sessionId)
        if (r.ok) return ok({ done: true, already: r.already })
        if (r.why !== "ask") return r.why === "none" ? refuse("gone", r.says) : r.why === "runs" ? refuse("busy", r.says) : refuse("server_broke", r.says, "now")
        const no = ctx.ask({ kind: "put_back_sealed_file", says: r.says })
        if (no) return no
        const said = await left.dealtWith(req.fileId, true, req.sessionId)
        return said.ok ? ok({ done: true, already: said.already }) : refuse("server_broke", said.says, "now")
      }
      const rec = await records.know(req.sessionId)
      const e = rec?.setAside.find((x) => x.id === req.fileId)
      if (!rec || !e) return refuse("gone", rec ? SAYS.noSuchFile : SAYS.noSuchSession)
      if (e.putBackAt !== undefined) return ok({ done: true, already: true })
      if (runs.of(req.sessionId)) return refuse("busy", SAYS.stillRunning)
      // From a write folder the whole path is kept; it goes back only into one of the folders this session could change.
      const store = path.join(m.stateDir, "sealed", rec.sessionId)
      const stored = path.join(store, e.storedAs)
      if (rec.writeFolder === "") return refuse("file_refused", SAYS.placeNotKnown(stored))
      const whole = path.isAbsolute(e.originalPath)
      const into = whole ? (rec.writeFolders ?? []).find((f) => e.originalPath.startsWith(`${f}/`)) : rec.writeFolder
      if (into === undefined) return refuse("file_refused", SAYS.wayBlocked)
      const rel = whole ? e.originalPath.slice(into.length + 1) : e.originalPath
      const v = await weighFolder(into, true, m.places(runs.heldFolders()), o.judge)
      if (!v.ok) return causeOf(v.why) === "folder_gone" ? refuse("gone", SAYS.folderGoneBack) : refuse("forbidden", SAYS.folderRefused(into, v.why))
      const no = ctx.ask({ kind: "put_back_sealed_file", says: SAYS.putBack(visible(path.join(into, rel)), into, e.why, standsThere(into, rel)) })
      if (no) return no
      const rights = new Rights(path.join(m.stateDir, "sealed", `.rights-${rec.sessionId}`))
      const done = ((): ReturnType<typeof putBack> => {
        try {
          return putBack(stored, into, rel, rights)
        } finally {
          rights.back()
        }
      })()
      if (done !== "done") return done === "way_blocked" ? refuse("file_refused", SAYS.wayBlocked) : refuse("gone", done === "stored_gone" ? SAYS.storedGone : SAYS.folderGoneBack)
      pruneEmpty(path.dirname(stored), store)
      await records.update(rec.sessionId, (d) => {
        const now = d.setAside.find((x) => x.id === e.id)
        if (now) now.putBackAt = o.clock.now()
      })
      return ok({ done: true, already: false })
    },
  }
}
