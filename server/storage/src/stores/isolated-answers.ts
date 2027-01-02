/**
 * `isolated-answers.json` (0600, sealed; STORAGE §2.9, DESIGN §10.24): what the person answered the agents' own questions for
 * isolated sessions, and the folders trusted for them.
 *
 * Missing, damaged or wrongly sealed → nothing is answered, and the app asks again. An answer holds for the words that were
 * seen (their SHA-256): other words are another question. A removed device takes its answers with it (SAFETY TS-6, TS-114).
 */
import type { IsolatedAnswersFile } from "../../../../contract/ts/storage.ts"
import type { Withdraw } from "../../../../contract/ts/isolated-answers.ts"
import type { StartedBy } from "../../../../contract/ts/sealed.ts"
import { OverFile } from "../json-store.ts"
import { SealedStore, type ChangeAnswer, type ChangeBy } from "../sealed-store.ts"
import type { SealKey } from "../seal.ts"
import type { StateFolder } from "../state-folder.ts"
import { isolatedAnswersShape } from "../shapes.ts"

export const ISOLATED_ANSWERS = "isolated-answers.json"

export type OwnAnswer = IsolatedAnswersFile["answers"][number]
export type TrustedIsolated = IsolatedAnswersFile["folders"][number]
type Agent = OwnAnswer["agent"]

const none = (): IsolatedAnswersFile => ({ format: 1, answers: [], folders: [], seal: "" })
const deviceOf = (by: StartedBy): string | undefined => (by.kind === "device" ? by.deviceId : undefined)

export class IsolatedAnswersStore extends OverFile<SealedStore<IsolatedAnswersFile>> {
  static async open(folder: StateFolder, key: SealKey): Promise<IsolatedAnswersStore> {
    return new IsolatedAnswersStore(
      await SealedStore.open<IsolatedAnswersFile>(folder, key, {
        file: ISOLATED_ANSWERS,
        shape: isolatedAnswersShape,
        begin: none,
        narrow: none,
        forgetDevice(d, deviceId) {
          const ended = [
            ...d.answers.filter((a) => deviceOf(a.by) === deviceId).map((a) => `answer:${a.agent}:${a.question}`),
            ...d.folders.filter((f) => deviceOf(f.by) === deviceId).map((f) => `folder:${f.agent}`),
          ]
          d.answers = d.answers.filter((a) => deviceOf(a.by) !== deviceId)
          d.folders = d.folders.filter((f) => deviceOf(f.by) !== deviceId)
          return ended
        },
        deviceIds: (v) => [...v.answers, ...v.folders].map((a) => deviceOf(a.by)).filter((d) => d !== undefined),
      }),
    )
  }

  get(): Readonly<IsolatedAnswersFile> {
    return this.store.get()
  }

  /** The answer to a question, if it was given to these very words. */
  answer(agent: Agent, question: OwnAnswer["question"], digest: string): OwnAnswer | undefined {
    return this.get().answers.find((a) => a.agent === agent && a.question === question && a.digest === digest)
  }

  /** Whether this real folder is trusted, to these very words. */
  trusted(agent: Agent, folder: string, digest: string): boolean {
    return this.get().folders.some((f) => f.agent === agent && f.folder === folder && f.digest === digest)
  }

  /** A person's yes on a paired device. An earlier answer to the same question goes. The same again is `already`. */
  give(a: Omit<OwnAnswer, "at" | "by">, by: StartedBy & { kind: "device" }): Promise<ChangeAnswer> {
    return this.store.change(by, (d) => {
      const i = d.answers.findIndex((x) => x.agent === a.agent && x.question === a.question)
      const cur = d.answers[i]
      if (cur && cur.digest === a.digest && cur.choice === a.choice) return { ok: true, already: true }
      if (i >= 0) d.answers.splice(i, 1)
      d.answers.push({ ...a, by: { ...by }, at: this.store.folder.clock.now() })
      return { ok: true, already: false }
    })
  }

  /** A person's trust in one real folder, on a paired device. */
  trust(f: Omit<TrustedIsolated, "at" | "by">, by: StartedBy & { kind: "device" }): Promise<ChangeAnswer> {
    return this.store.change(by, (d) => {
      const i = d.folders.findIndex((x) => x.agent === f.agent && x.folder === f.folder)
      if (i >= 0 && d.folders[i]!.digest === f.digest) return { ok: true, already: true }
      if (i >= 0) d.folders.splice(i, 1)
      d.folders.push({ ...f, by: { ...by }, at: this.store.folder.clock.now() })
      return { ok: true, already: false }
    })
  }

  /** Taking back needs nobody's leave. What this version doesn't know is `invalid`. */
  unsay(agent: Agent, what: Withdraw, by: ChangeBy): Promise<ChangeAnswer> {
    return this.store.change(by, (d) => {
      const before = d.answers.length + d.folders.length
      if (what.kind === "question") d.answers = d.answers.filter((a) => !(a.agent === agent && a.question === what.question))
      else if (what.kind === "folder") d.folders = d.folders.filter((f) => !(f.agent === agent && f.folder === what.folder))
      else if (what.kind === "all_folders") d.folders = d.folders.filter((f) => f.agent !== agent)
      else return { ok: false, why: "invalid" }
      return { ok: true, already: d.answers.length + d.folders.length === before }
    })
  }
}
