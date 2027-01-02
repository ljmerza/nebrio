/**
 * What one start may choose, with everything it is judged by brought together: the person's presets and lists, where the project's code is kept,
 * where a place's name leads now. Who may choose what is decided in who-may.ts; here is asked what that needs to know. Every start is judged by
 * this, a device's, a schedule's and a command's, and one that waited is judged by it again.
 */
import type { ChoicesReport } from "../../../contract/ts/cli.ts"
import type { WorkJobs } from "../../files/src/index.ts"
import { Addresses } from "../../box/src/door/addresses.ts"
import { systemNet } from "../../box/src/door/door.ts"
import { parsePlace } from "../../box/src/door/places.ts"
import { goodProjectPath, type ProjectCode } from "../../box/src/door/registries.ts"
import { CHOICE_SAYS } from "../../box/src/choice-words.ts"
import type { Choices } from "./isolated-choices.ts"
import type { Machine } from "../../box/src/machine.ts"
import type { IsolatedAsk } from "../../box/src/ports.ts"
import { realFolder } from "../../box/src/small-files.ts"
import { reachNow, type Switches } from "./allowed.ts"
import type { Reach } from "../../box/src/ports.ts"
import { choicesFor, mayStart, saidOf, stillMay, type Agreed, type Allowed, type Asker, type NotAnyMore, type Refused as ChoiceRefused, type Said, type Where } from "./who-may.ts"
import { SAYS } from "../../box/src/words.ts"

/** Asking where the code is kept, and where names lead: a start waits this long for either. The door looks again at every connection. */
const ASK_MS = 4_000
/** Folders whose answer is kept for a moment when nothing can be waited for. */
const FOLDERS_KEPT = 500
export type { ChoiceRefused }

export class Choosing {
  readonly #m: Machine
  readonly #choices: Choices
  readonly #work: Pick<WorkJobs, "place">
  /** Where each folder's code is kept, as it was told last. */
  readonly #code = new Map<string, ProjectCode | null>()

  constructor(m: Machine, choices: Choices, work: Pick<WorkJobs, "place">) {
    this.#m = m
    this.#work = work
    this.#choices = choices
  }

  /** What a start in this folder is judged by. */
  async #where(asker: Asker, folder: string): Promise<Where> {
    const real = realFolder(folder)
    const said = await this.#within(this.#work.place(real), ASK_MS)
    const code = said?.r === "place" && goodProjectPath(said.path) ? { host: said.host, path: said.path } : null
    this.#code.delete(real)
    this.#code.set(real, code)
    for (const old of this.#code.keys()) {
      if (this.#code.size <= FOLDERS_KEPT) break
      this.#code.delete(old)
    }
    return this.#now(asker, real)
  }
  /** The same without asking again: nothing changed between this and what is done by it. */
  #now(asker: Asker, folder: string): Where {
    return { asker, folder, choices: this.#choices.view(), switches: this.#switches(), disk: this.#m.sizes().disk, code: this.#code.get(folder) ?? null }
  }
  #switches(): Switches {
    const { settings } = this.#m.o.storage
    return { internet: settings.isolatedInternet(), agentsNone: settings.agentsNoInternet(), server: this.#m.o.serverName() }
  }
  /** For one that was there before, and once more where the container of any is made. */
  reachesNow(reach: Reach): ChoiceRefused | null {
    const held = reachNow(reach, "again", this.#switches())
    return held.ok ? null : held
  }
  /** Whether a start with this reach would be held up by the switch alone. */
  waitsForInternet(reach: Reach): boolean {
    return reach !== "maker_only" && !this.#switches().internet
  }
  async #within<T>(p: Promise<T>, ms: number): Promise<T | null> {
    let stop = (): void => {}
    try {
      return await Promise.race([p.catch(() => null), new Promise<null>((done) => (stop = this.#m.o.timer.after(ms, () => done(null))))])
    } finally {
      stop()
    }
  }

  /** As a device's request, a schedule or a session's own asks for it. */
  mayAsk(ask: IsolatedAsk): Promise<Allowed | ChoiceRefused> {
    return this.may(saidOf(ask), ask.by.kind === "session" ? "agent" : "device", ask.folder, ask.providerId)
  }
  /** The one judge, with what only this computer knows. By the choices as they are when it answers. */
  async may(said: Said, asker: Asker, folder: string, providerId?: string): Promise<Allowed | ChoiceRefused> {
    const no = (cause: ChoiceRefused["cause"], says: string, field?: ChoiceRefused["field"]): ChoiceRefused => ({ ok: false, cause, says, ...(field ? { field } : {}) })
    const where = await this.#where(asker, folder)
    const v = mayStart(said, where)
    if (!v.ok) return v
    if (v.reach === "maker_only" && providerId !== undefined) return no("forbidden", CHOICE_SAYS.paidElsewhere(this.#m.o.providerName?.(providerId)), "providerId")
    const noWeb = v.browser ? this.#m.noBrowser(v.reach) : null
    if (noWeb !== null) return no("forbidden", noWeb, "sealed.browser")
    if (!v.mayReach?.length) return v
    const home = await this.atHome(v.mayReach)
    if (home !== undefined) return asker === "device" ? no("forbidden", CHOICE_SAYS.atHome(home), "sealed.less.places") : no("not_yours_to_choose", CHOICE_SAYS.noHome)
    return mayStart(said, this.#now(asker, where.folder))
  }
  /** Where the project's code is kept, when that place is among these. */
  async codeAmong(folder: string, names: readonly string[]): Promise<ProjectCode | null> {
    const { code } = await this.#where("device", folder)
    return code !== null && names.some((n) => parsePlace(n)?.host === code.host) ? code : null
  }
  /** Whether what was agreed to still is, at its turn. */
  async still(a: Agreed, asker: Asker, folder: string): Promise<ReturnType<typeof stillMay> | NotAnyMore> {
    return stillMay(a, await this.#where(asker, folder), { internetOff: SAYS.line.internetOff, internetNone: SAYS.line.internetNone(this.#m.o.serverName()) })
  }
  async report(asker: Asker, folder: string): Promise<ChoicesReport> {
    return choicesFor(await this.#where(asker, folder))
  }

  async addresses(host: string): Promise<string[]> {
    return (this.#m.o.net ?? systemNet).resolve(host).catch(() => [])
  }
  /**
   * The first of these places that leads into the home network, another private one or to this computer (TS-56, TS-57). What
   * can't be told in time counts as leading nowhere of the kind.
   */
  async atHome(names: readonly string[]): Promise<string | undefined> {
    const own = new Addresses({ own: this.#m.ownAddresses(), homePublic: this.#m.homes.known() })
    const each: boolean[] = []
    await this.#within(Promise.all(names.map(async (n, i) => void (each[i] = (await this.addresses(n.split(":")[0]!)).some((a) => own.points(a) !== "public")))), ASK_MS)
    return names.find((_n, i) => each[i])
  }
}
