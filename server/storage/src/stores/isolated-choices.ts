/**
 * `isolated-choices.json` (0600, sealed; STORAGE §2.9, PROTOCOL §11.13): the lists and presets of isolated sessions, how long
 * agents may run one, and when old copies go.
 *
 * Missing → as the program begins: its two lists, nothing for agents, 240 minutes, no copy thrown away by itself. Damaged or
 * wrongly sealed → the same, but 30 minutes for agents (SAFETY TS-64). A removed device takes back what it gave agents; the
 * lists and presets themselves stay for the person (TS-66).
 */
import { randomBytes } from "node:crypto"
import { canonical } from "../canonical.ts"
import type { IsolatedChoicesFile } from "../../../../contract/ts/storage.ts"
import type { IsolatedChoices, PlaceList } from "../../../../contract/ts/isolated.ts"
import { OverFile } from "../json-store.ts"
import { SealedStore, type ChangeAnswer, type ChangeBy } from "../sealed-store.ts"
import type { SealKey } from "../seal.ts"
import type { StateFolder } from "../state-folder.ts"
import { AGENTS_MINUTES_AT_FIRST, AGENTS_MINUTES_NARROW } from "../limits.ts"
import { isolatedChoicesShape } from "../shapes.ts"

export const ISOLATED_CHOICES = "isolated-choices.json"

/** The two ready lists, places by the alphabet (LISTS.md 7). */
const PACKAGES = ["files.pythonhosted.org", "index.crates.io", "proxy.golang.org", "pypi.org", "registry.npmjs.org", "static.crates.io", "sum.golang.org"]
const PROJECT_CODE = ["codeberg.org", "github.com", "gitlab.com"]

/** The revision of the choices nobody has changed yet. */
const FIRST_REVISION = "ch-0"
const newRevision = (): string => `ch-${randomBytes(8).toString("hex")}`

function readyLists(): PlaceList[] {
  return [
    { listId: "packages", name: "Packages", kind: "packages", places: PACKAGES.map((name) => ({ name, how: "fetch_only", warns: [] })), agentsMay: false },
    // Anybody can have an account at these and be sent things there (LISTS.md 8).
    { listId: "project_code", name: "The project's code", kind: "project_code", places: PROJECT_CODE.map((name) => ({ name, how: "fetch_only", warns: ["anybody_can_put"] })), agentsMay: false },
  ]
}

export function choicesAtFirst(): IsolatedChoices {
  return { revision: FIRST_REVISION, presets: [], lists: readyLists(), agentsMostMinutes: AGENTS_MINUTES_AT_FIRST }
}

const saidBy = (x: { setBy?: unknown }): string | undefined => {
  const by = x.setBy as { kind?: unknown; deviceId?: unknown } | undefined
  return by?.kind === "device" && typeof by.deviceId === "string" ? by.deviceId : undefined
}

export class IsolatedChoicesStore extends OverFile<SealedStore<IsolatedChoicesFile>> {
  static async open(folder: StateFolder, key: SealKey): Promise<IsolatedChoicesStore> {
    return new IsolatedChoicesStore(
      await SealedStore.open<IsolatedChoicesFile>(folder, key, {
        file: ISOLATED_CHOICES,
        shape: isolatedChoicesShape,
        begin: () => ({ format: 1, choices: choicesAtFirst(), seal: "" }),
        narrow: () => ({ format: 1, choices: { ...choicesAtFirst(), revision: newRevision(), agentsMostMinutes: AGENTS_MINUTES_NARROW }, seal: "" }),
        forgetDevice(d, deviceId) {
          const ended: string[] = []
          for (const [what, list] of [["list", d.choices.lists], ["preset", d.choices.presets]] as const) {
            for (const x of list) {
              if (!x.agentsMay || saidBy(x) !== deviceId) continue
              x.agentsMay = false
              ended.push(`${what}:${"listId" in x ? x.listId : x.presetId}`)
            }
          }
          for (const { what } of (d.by ?? []).filter((b) => b.deviceId === deviceId)) {
            if (what === "agents_most_minutes") {
              // What it raised ends; where it had lowered them, they stay as low.
              if (d.choices.agentsMostMinutes > AGENTS_MINUTES_NARROW) ended.push(what)
              d.choices.agentsMostMinutes = Math.min(d.choices.agentsMostMinutes, AGENTS_MINUTES_NARROW)
            } else if (what === "old_copies" && d.choices.oldCopiesAfterDays !== undefined) {
              delete d.choices.oldCopiesAfterDays
              ended.push(what)
            }
          }
          if (d.by) d.by = d.by.filter((b) => b.deviceId !== deviceId)
          if (ended.length > 0) d.choices.revision = newRevision()
          return ended
        },
        deviceIds: (v) => [...[...v.choices.lists, ...v.choices.presets].filter((x) => x.agentsMay).map(saidBy), ...(v.by ?? []).map((b) => b.deviceId)].filter((d) => d !== undefined),
      }),
    )
  }

  get(): Readonly<IsolatedChoices> {
    return this.store.get().choices
  }

  /**
   * Changes the choices; `fn` gets a draft and says what became of it. What is allowed to whom, and which yes it needs, the
   * caller judges in `fn`, against what stands then. A changed draft gets a new revision; the device that gave the most minutes
   * or the days for old copies is written beside them.
   */
  change(by: ChangeBy, fn: (choices: IsolatedChoices) => ChangeAnswer): Promise<ChangeAnswer> {
    return this.store.change(by, (d) => {
      const { agentsMostMinutes, oldCopiesAfterDays } = d.choices
      const next = structuredClone(d.choices)
      const answer = fn(next)
      if (!answer.ok || canonical(next) === canonical(d.choices)) return answer
      d.choices = next
      d.choices.revision = newRevision()
      const at = this.store.folder.clock.now()
      for (const [what, changed, there] of [
        ["agents_most_minutes", d.choices.agentsMostMinutes !== agentsMostMinutes, true],
        ["old_copies", d.choices.oldCopiesAfterDays !== oldCopiesAfterDays, d.choices.oldCopiesAfterDays !== undefined],
      ] as const) {
        if (!changed) continue
        d.by = (d.by ?? []).filter((b) => b.what !== what)
        if (by !== "command" && there) d.by.push({ what, deviceId: by.deviceId, at })
      }
      return answer
    })
  }
}
