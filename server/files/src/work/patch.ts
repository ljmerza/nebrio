/**
 * What a session on a copy left uncommitted, as one patch that `git apply` reads (PROTOCOL §11.1): against the
 * copy's last commit, new files, taken away ones, rights, links and binary files too. Closed files, links that lead out and
 * repositories inside aren't in it, and are named. It is written as it goes, so its size is known before it is too large.
 */
import { createHash } from "node:crypto"
import * as path from "node:path"
import * as zlib from "node:zlib"
import { NotPlain, Place, realOf, Stop, toBytes } from "../changes/disk.ts"
import { shownPath } from "../changes/look.ts"
import { compare, groupsOf, startOf, type Compared } from "../changes/lines.ts"
import { blobId, LINK } from "../changes/objects.ts"
import { isBinary, type FileChange } from "../changes/sides.ts"
import { Hands, randomWord, writeAll } from "./hands.ts"
import { bringable, gather, JobBudget, notDone, octal, type WorkKit } from "./reader.ts"
import { WORK } from "../values.ts"
import type { PatchMade, WorkJob } from "./types.ts"

const LETTERS = Buffer.from("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!#$%&()*+-;<=>?@^_`{|}~")

/** Git's base 85: 52 bytes a line, each line beginning with how many it holds. */
export function base85(b: Uint8Array): Buffer {
  const out = Buffer.allocUnsafe(Math.ceil(b.length / 52) * 67)
  let o = 0
  for (let at = 0; at < b.length; at += 52) {
    const n = Math.min(52, b.length - at)
    out[o++] = n <= 26 ? 64 + n : 96 + n - 26
    for (let i = at; i < at + n; i += 4) {
      let v = 0
      for (let k = 0; k < 4; k++) v = v * 256 + (i + k < at + n ? b[i + k]! : 0)
      for (let k = 4; k >= 0; k--) {
        out[o + k] = LETTERS[v % 85]!
        v = Math.floor(v / 85)
      }
      o += 5
    }
    out[o++] = 10
  }
  return out.subarray(0, o)
}

const literal = (b: Uint8Array): Buffer => Buffer.concat([Buffer.from(`literal ${b.length}\n`), base85(zlib.deflateSync(b)), Buffer.from("\n")])

const ESCAPES: Record<string, string> = { "\x07": "a", "\b": "b", "\t": "t", "\n": "n", "\v": "v", "\f": "f", "\r": "r", '"': '"', "\\": "\\" }

/** A path as git writes one in a patch: in quotes with escapes when there is anything in it that isn't plain. */
export function patchName(side: "a" | "b", rawPath: string): string {
  const p = `${side}/${rawPath}`
  if (!/[\x00-\x1f\x7f-\xff"\\]/.test(p)) return p
  return `"${p.replace(/[\x00-\x1f\x7f-\xff"\\]/g, (c) => `\\${ESCAPES[c] ?? c.charCodeAt(0).toString(8).padStart(3, "0")}`)}"`
}

const NO_END = Buffer.from("\n\\ No newline at end of file\n")

/** The comparison as a patch has it: whole, however long. */
function* hunks(c: Compared): Generator<Buffer> {
  const line = (sign: string, b: Uint8Array, starts: Uint32Array, i: number): Buffer => {
    const text = Buffer.from(b.buffer, b.byteOffset + starts[i]!, starts[i + 1]! - starts[i]!)
    return Buffer.concat([Buffer.from(sign), text, ...(text[text.length - 1] === 10 ? [] : [NO_END])])
  }
  for (const { changes, a0, a1, b0, b1 } of groupsOf(c)) {
    yield Buffer.from(`@@ -${startOf(a0, a1)},${a1 - a0} +${startOf(b0, b1)},${b1 - b0} @@\n`)
    let at = a0
    for (const ch of changes) {
      for (; at < ch[0]; at++) yield line(" ", c.a, c.aLines, at)
      for (let i = ch[0]; i < ch[1]; i++) yield line("-", c.a, c.aLines, i)
      for (let i = ch[2]; i < ch[3]; i++) yield line("+", c.b, c.bLines, i)
      at = ch[1]
    }
    for (; at < a1; at++) yield line(" ", c.a, c.aLines, at)
  }
}

interface End {
  mode: number
  data: Buffer
}

/** One file's part. A file that became a link, or the other way, is one taken away and one made. */
function* filePatch(p: string, before: End | undefined, after: End | undefined, budget: JobBudget): Generator<Buffer> {
  if (before && after && (before.mode === LINK) !== (after.mode === LINK)) {
    yield* filePatch(p, before, undefined, budget)
    yield* filePatch(p, undefined, after, budget)
    return
  }
  const a = patchName("a", p)
  const b = patchName("b", p)
  const none = Buffer.alloc(0)
  const from = before?.data ?? none
  const to = after?.data ?? none
  const same = before !== undefined && after !== undefined && from.equals(to)
  let head = `diff --git ${a} ${b}\n`
  if (!before) head += `new file mode ${octal(after!.mode)}\n`
  else if (!after) head += `deleted file mode ${octal(before.mode)}\n`
  else if (before.mode !== after.mode) head += `old mode ${octal(before.mode)}\nnew mode ${octal(after.mode)}\n`
  if (same) {
    if (before.mode !== after.mode) yield Buffer.from(head, "latin1")
    return
  }
  const id = (s: End | undefined): string => (s ? blobId(s.data) : "0".repeat(40))
  head += `index ${id(before)}..${id(after)}${before && after && before.mode === after.mode ? ` ${octal(after.mode)}` : ""}\n`
  if (isBinary(from) || isBinary(to)) {
    yield Buffer.from(`${head}GIT binary patch\n`, "latin1")
    yield literal(to)
    yield literal(from)
    return
  }
  if (from.length === 0 && to.length === 0) {
    yield Buffer.from(head, "latin1")
    return
  }
  // A name with a space in it ends with a tab, so that nothing after it is taken for a part of it.
  const ends = (n: string): string => (n.includes(" ") && !n.startsWith('"') ? `${n}\t` : n)
  yield Buffer.from(`${head}--- ${before ? ends(a) : "/dev/null"}\n+++ ${after ? ends(b) : "/dev/null"}\n`, "latin1")
  yield* hunks(compare(from, to, budget, true))
}

class Over extends Error {}

export function makePatch(j: Extract<WorkJob, { kind: "patch" }>, kit: WorkKit): PatchMade {
  const budget = new JobBudget(j.within, { stop: j.stop, inflate: WORK.copyBytes, read: 2 * WORK.copyBytes })
  let hands: Hands | undefined
  const beside = `.patch-${randomWord()}.tmp`
  let begun = false
  let left = 0
  try {
    const w = gather(j, budget, kit)
    if (!w) return { r: "gone" }
    // One that stopped before the end says nothing about what is left: never "nothing", never half a patch.
    if (!w.openWhole) return { r: "failed", why: w.stopped === "time" ? "time" : w.stopped === "too_many_files" ? "too_large" : "unreadable" }
    const { sides, repo } = w.copy
    const root = repo.found.root
    const mine = w.open.map((o) => o.c).filter(bringable)
    const leftOut = w.open.filter((o) => !bringable(o.c)).slice(0, WORK.listed).map((o) => shownPath(o.c.path))
    if (mine.length === 0) return { r: "nothing", leftOut }
    for (const c of mine) if (c.after) left += root.lstat(c.path)?.size ?? 0
    if (mine.some((c) => (sides.size(c.path, c.after ?? c.before!) ?? 0) > WORK.objectBytes)) throw new Over()
    const to = toBytes(path.resolve(j.to))
    const folder = path.posix.dirname(to)
    if (realOf(folder) !== folder) throw new NotPlain()
    hands = new Hands(new Place(folder))
    const sum = createHash("sha256")
    let bytes = 0
    const end = (c: FileChange, s: FileChange["after"]): End | undefined => (s ? { mode: s.mode, data: sides.read(c.path, s, WORK.objectBytes) } : undefined)
    hands.in("", undefined, (h) => {
      begun = true
      h.create(beside, 0o600, (fd) => {
        for (const c of mine) {
          budget.check()
          for (const part of filePatch(c.path, end(c, c.before), end(c, c.after), budget)) {
            bytes += part.length
            if (bytes > j.max) throw new Over()
            sum.update(part)
            writeAll(fd, part)
          }
        }
      })
      h.move(beside, h, path.posix.basename(to))
      begun = false
      h.sync()
    })
    return { r: "patch", files: mine.length, bytes, sha256: sum.digest("hex"), leftOut }
  } catch (e) {
    if (begun && hands) {
      try {
        hands.in("", undefined, (h) => h.unlink(beside))
      } catch {
        // it never came to be
      }
    }
    if (e instanceof Over || (e instanceof Stop && e.why === "too_large")) return { r: "too_large", left, limit: j.max }
    return { r: "failed", why: notDone(e) }
  } finally {
    hands?.close()
  }
}
