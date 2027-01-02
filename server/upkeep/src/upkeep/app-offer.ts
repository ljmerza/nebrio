/**
 * The app the server offers to phones (STORAGE §2.8 `app/offer.json`, `app/nebrio-phone-<version>.apk`; SAFETY CS-49, CS-52): the one of the project's
 * newest release, or a newer file the owner placed in the state folder's `app/`. Never an older one, never the same, and the owner's own stays as long as
 * the release isn't newer. Phones hear `app_offer_changed`; the way in hands the file out through `appFile()`.
 *
 * That a server is there for a trial it knows by the file alone: where the build to try lies in `app/`, put there by whoever can write into the state
 * folder, that one is on offer and nothing else. A newly built one often has the number of the last, so any other file of it counts as the next.
 */
import { promises as fsp } from "node:fs"
import { join } from "node:path"
import type { AppOffer } from "../../../codec/src/index.ts"
import type { ServerStorage } from "../../../storage/src/index.ts"
import { PHONE_MARK, fileForPhone, trialForPhone } from "../names.ts"
import type { UpkeepNotice } from "../notices.ts"
import { APP_FILE_MOST, APP_PLACED_EVERY_MS } from "../numbers.ts"
import type { Clock, Log, Timer } from "../ports.ts"
import { compareVersions, isPreview, isVersion, versionCode } from "../versions.ts"
import { readApk } from "./apk.ts"
import { fileSha256, type LookResult, type ReleaseSource } from "./releases.ts"

export interface AppOfferOptions {
  storage: Pick<ServerStorage, "appOffer" | "folder">
  clock: Clock
  timer: Timer
  /** The app's Android package, and that of the build to try: a file of any other isn't Nebrio. */
  androidPackage: string
  trialPackage?: string
  releases?: ReleaseSource
  /** The offer changed; null: there is none any more. */
  changed?: (offer: AppOffer | null) => void
  notify?: (n: UpkeepNotice) => void
  log?: Log
}

export class AppOffers {
  readonly #o: AppOfferOptions
  /** Placed files judged already, by name, size and time: each is spoken of once. */
  readonly #judged = new Set<string>()
  /** Placed files that couldn't be read once, and what they were then. */
  readonly #unread = new Map<string, string>()
  #cancel: (() => void) | null = null
  #lane: Promise<void> = Promise.resolve()

  constructor(o: AppOfferOptions) {
    this.#o = o
  }

  /** For the way in: the file on offer and where it is. */
  appFile(): { offer: AppOffer; path: string } | null {
    const d = this.#o.storage.appOffer.get()
    return d.offer && d.file ? { offer: d.offer, path: this.#o.storage.folder.abs(`app/${d.file}`) } : null
  }
  offer(): AppOffer | null {
    return this.#o.storage.appOffer.get().offer
  }

  async start(): Promise<void> {
    await this.#o.storage.folder.ensureDir("app")
    await this.lookPlaced()
    const again = (): void => {
      this.#cancel = this.#o.timer.after(APP_PLACED_EVERY_MS, () => void this.lookPlaced().finally(() => this.#cancel && again()))
    }
    again()
  }
  stop(): void {
    this.#cancel?.()
    this.#cancel = null
  }

  /** Looks in `app/` for a file the owner placed, and whether the one on offer is still there. */
  lookPlaced(): Promise<void> {
    return this.#next(() => this.#lookPlaced())
  }
  /** What a look for a release found. */
  take(found: LookResult): Promise<void> {
    return this.#next(() => this.#take(found))
  }
  #next(f: () => Promise<void>): Promise<void> {
    this.#lane = this.#lane.then(f).catch(() => this.#o.log?.("app_offer_failed"))
    return this.#lane
  }

  async #lookPlaced(): Promise<void> {
    const { appOffer, folder } = this.#o.storage
    const dir = folder.abs("app")
    const d = appOffer.get()
    if (d.offer && (!d.file || !(await isFile(join(dir, d.file))))) {
      // What stood back for it is looked at anew.
      this.#judged.clear()
      await this.#set(null)
    }
    for (const name of (await fsp.readdir(dir).catch(() => [] as string[])).sort()) {
      if (!name.endsWith(".apk") || name.startsWith(".") || name === appOffer.get().file) continue
      const path = join(dir, name)
      const st = await fsp.lstat(path).catch(() => null)
      if (!st?.isFile()) continue
      const mark = `${name}:${st.size}:${st.mtimeMs}`
      if (this.#judged.has(mark)) continue
      const facts = st.size <= APP_FILE_MOST ? await readApk(path, PHONE_MARK) : null
      // Perhaps still being copied in: said only if it is the same at the next look.
      if (!facts && this.#unread.get(name) !== mark) {
        this.#unread.set(name, mark)
        continue
      }
      this.#judged.add(mark)
      const version = facts?.versionName
      const trial = facts !== null && facts.package === this.#o.trialPackage
      const no = !facts ? "unreadable" : !trial && facts.package !== this.#o.androidPackage ? "not_ours" : !trial && !facts.marked ? "older_program" : !isVersion(version) || isPreview(version) || versionCode(version) !== facts.versionCode ? "unreadable" : trial ? null : this.offer()?.trial ? "beside_trial" : this.#newer(facts.versionCode) ? null : "not_newer"
      if (no) {
        this.#o.notify?.({ kind: "app_file_refused", why: no })
        continue
      }
      const file = trial ? trialForPhone(version!) : fileForPhone(version!)
      const sha256 = await fileSha256(path)
      if (name !== file) await fsp.rename(path, join(dir, file))
      await this.#set({ version: version!, versionCode: facts!.versionCode, size: st.size, sha256, source: "placed_by_owner", ...(trial ? { trial } : {}) }, file)
    }
  }

  #newer(code: number): boolean {
    const now = this.offer()
    return now === null || code > now.versionCode
  }

  async #take(found: LookResult): Promise<void> {
    if (found.kind !== "release" || !this.#o.releases) return
    const { version, app } = found.release
    const now = this.offer()
    // Two apps, whose numbers say nothing of each other: what the owner placed for a trial stays until they take it away.
    if (now?.trial) return
    if (now && (compareVersions(version, now.version) <= 0 || !this.#newer(versionCode(version)))) return
    const { folder } = this.#o.storage
    const coming = "app/.coming.apk"
    await folder.remove(coming).catch(() => {})
    const got = await this.#o.releases.fetch(app, folder.abs(coming))
    if (got !== "ok") {
      this.#o.log?.("app_not_fetched", { bad: got === "bad_release" })
      return
    }
    const facts = await readApk(folder.abs(coming), PHONE_MARK)
    if (facts?.package !== this.#o.androidPackage || !facts.marked || facts.versionCode !== versionCode(version)) {
      await folder.remove(coming)
      this.#o.log?.("app_not_ours")
      return
    }
    await fsp.rename(folder.abs(coming), folder.abs(`app/${fileForPhone(version)}`))
    await this.#set({ version, versionCode: facts.versionCode, size: app.size, sha256: app.sha256, source: "release" }, fileForPhone(version))
  }

  async #set(offer: AppOffer | null, file?: string): Promise<void> {
    const { appOffer, folder } = this.#o.storage
    const old = appOffer.get().file
    await appOffer.set(offer, file)
    if (old && old !== file) await folder.remove(`app/${old}`).catch(() => {})
    if (offer) this.#o.notify?.({ kind: "app_offered", version: offer.version, source: offer.source === "release" ? "release" : "placed_by_owner", ...(offer.trial ? { trial: true } : {}) })
    this.#o.log?.("app_offer_changed", { on: offer !== null })
    this.#o.changed?.(offer)
  }
}

const isFile = (path: string): Promise<boolean> => fsp.stat(path).then((s) => s.isFile(), () => false)
