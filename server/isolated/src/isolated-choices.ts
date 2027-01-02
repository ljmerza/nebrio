/**
 * The person's presets and lists of places as they are used and shown (PROTOCOL §11.13, SAFETY TS-63). The storage keeps them, sealed, and
 * from nowhere else: no folder of a project can hold a preset. Here is added what only this part can judge: what others can do at
 * a place, and why a preset can't be used as it is. Who may change what is decided in choices-change.ts, who may use what in who-may.ts.
 */
import fs from "node:fs"
import type { IsolatedChoices, IsolatedPreset, PlaceList } from "../../codec/src/index.ts"
import type { ServerStorage } from "../../storage/src/index.ts"
import { describePlace } from "../../box/src/door/places.ts"
import { CHOICE_SAYS } from "../../box/src/choice-words.ts"

export type ChoicesStore = ServerStorage["isolatedChoices"]
type Change = Parameters<ChoicesStore["change"]>

/** How much of a folder's path a sentence about a broken preset shows. */
const FOLDER_CHARS = 200

export class Choices {
  readonly #store: ChoicesStore
  /** Names of lists that went while the server ran, for saying which one a preset misses. */
  readonly #names = new Map<string, string>()

  constructor(store: ChoicesStore) {
    this.#store = store
  }

  /** What is said beside a place is the program's own, and a preset that can't be used says why. */
  view(): IsolatedChoices {
    const c = this.#store.get()
    const lists = c.lists.map((l) => ({ ...l, places: l.places.map(said) }))
    return {
      ...c, lists,
      presets: c.presets.map(({ broken: _b, ...p }) => {
        const why = brokenBy(p, lists, this.#names)
        return { ...p, ...(why !== undefined ? { broken: why } : {}) }
      }),
    }
  }

  /** On disk when it resolves; rejects when the disk refuses, and then all is as it was. */
  async change(by: Change[0], fn: Change[1]): ReturnType<ChoicesStore["change"]> {
    const before = this.#store.get().lists
    const answer = await this.#store.change(by, fn)
    const now = this.#store.get().lists
    for (const l of before) if (!now.some((x) => x.listId === l.listId)) this.#names.set(l.listId, l.name)
    return answer
  }
}

/** What the program says of a place now; that others answer at its address is what was found when it was put on the list. */
function said(p: PlaceList["places"][number]): PlaceList["places"][number] {
  const d = describePlace(p.name)
  if (!d) return p
  return { ...d, warns: [...d.warns, ...(p.warns.includes("shared_address") ? ["shared_address" as const] : [])] }
}

/** Why a preset can't be used as it is: a list or a folder it names is gone. */
function brokenBy(p: IsolatedPreset, lists: readonly PlaceList[], names: ReadonlyMap<string, string>): string | undefined {
  const lost = (p.what.less?.places?.lists ?? []).find((id) => !lists.some((l) => l.listId === id))
  if (lost !== undefined) return CHOICE_SAYS.brokenList(names.get(lost))
  const folder = [...p.what.readFolders, ...(p.forFolder !== undefined ? [p.forFolder] : [])].find((f) => !isFolder(f))
  return folder === undefined ? undefined : CHOICE_SAYS.brokenFolder(folder.slice(0, FOLDER_CHARS))
}
export function isFolder(f: string): boolean {
  try {
    return fs.statSync(f).isDirectory()
  } catch {
    return false
  }
}
