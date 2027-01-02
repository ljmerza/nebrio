/** Made-up systems for the tries: just enough of Windows, a Mac and a Linux to hold the steps of `try/flow.ts`, and an app that only shows words. */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { Hands } from "../try/flow.ts"
import { must, put } from "./kit.ts"

type Ran = { code: number | null; out: string }
const yes = (out = ""): Ran => ({ code: 0, out })
const no = (out = "no"): Ran => ({ code: 1, out })

/** The app's window as `Eyes` would find it. Broken by `pairs`, it takes Enter for a yes: for seeing that the flow notices. */
export class MadeUpApp {
  runs = false
  timer: NodeJS.Timeout | undefined
  broken: "" | "pairs" = ""
  start(eyes: string, link?: string): void {
    const seen = join(eyes, "seen")
    if (link) writeFileSync(seen, "The link from that computer\nDid you ask for this pairing?\n127.0.0.1:6327\nYes, pair\nCancel\n")
    else writeFileSync(seen, "The link from that computer\n")
    this.runs = true
    clearInterval(this.timer)
    this.timer = setInterval(() => {
      if (!existsSync(join(eyes, "do"))) return
      if (this.broken === "pairs") writeFileSync(seen, "Paired with attic-box\n")
      rmSync(join(eyes, "do"))
    }, 20)
  }
  end(): void {
    clearInterval(this.timer)
    this.runs = false
  }
}
const eyesIn = (options: string): string => /=([^=]+)$/.exec(options)![1]!

interface Msi { product: { UpgradeCode: string; Version: string }; wix: unknown; files: Record<string, { id: string; bytes: string }> }
interface Node { tag: string; at: Record<string, string>; text: string; in: Node[] }

/** A Windows: its registry, its installer as far as the package uses it (conditions, upgrades, the app's own calls), and the shell that opens links. */
export class MadeUpWindows implements Hands {
  readonly registry = new Map<string, string>()
  readonly calls: string[][] = []
  readonly app = new MadeUpApp()
  readonly local: string
  installed: { msi: Msi; file: string } | undefined
  constructor(local: string) {
    this.local = local
  }
  run = (program: string, args: string[]): Ran => {
    this.calls.push([program, ...args])
    if (program === "reg.exe") {
      const [what, key, ...more] = args as [string, string, ...string[]]
      const name = `${key}\\${more[0] === "/ve" ? "" : more[1]}`
      if (what === "add") this.registry.set(name, more[more.indexOf("/d") + 1]!)
      return what === "add" || this.registry.has(name) ? yes(this.registry.get(name)) : no()
    }
    if (program === "cmdkey.exe") {
      if (args[0]!.startsWith("/generic:")) this.registry.set("credential", args[0]!)
      return yes(this.registry.has("credential") ? "Target: nebrio-desktop/made-up" : "* NONE *")
    }
    if (program === "msiexec.exe") return this.installer(args[0]!, args[1]!)
    if (program === "taskkill.exe") return this.app.end(), yes()
    if (program === "tasklist.exe") return yes(this.app.runs ? "Nebrio.exe" : "INFO: No tasks")
    return { code: null, out: `no ${program} here` }
  }
  start = (program: string, args: string[], env: Record<string, string> = {}): void => {
    this.calls.push([program, ...args])
    const eyes = eyesIn(env.JAVA_TOOL_OPTIONS!)
    if (program.endsWith("Nebrio.exe") && existsSync(program)) return this.takeLinks(), this.app.start(eyes, args[0])
    if (program !== "rundll32.exe") throw new Error(`no ${program} here`)
    const command = this.registry.get(`${LINKS}\\shell\\open\\command\\`) ?? ""
    if (command.includes("Nebrio.exe")) this.app.start(eyes, args[1])
    else put(/> "([^"]+)"/.exec(command)![1]!, "opened\n")
  }

  /** As `SystemPlaces.kt` does it (held by its own tests): what others had is kept beside, and given back. */
  takeLinks(): void {
    const at = `${LINKS}\\shell\\open\\command\\`
    const before = this.registry.get(at)
    if (before && !before.includes("Nebrio.exe")) this.registry.set("before", before)
    this.registry.set(at, `"${join(this.local, "Programs/Nebrio/Nebrio.exe").replaceAll("/", "\\")}" "%1"`)
  }
  leave(): void {
    const at = `${LINKS}\\shell\\open\\command\\`
    this.registry.delete(at)
    if (this.registry.has("before")) this.registry.set(at, this.registry.get("before")!)
    this.registry.delete("before")
    // It also doesn't start with the computer any more.
    this.registry.delete("starts with the computer")
  }

  private installer(what: string, file: string): Ran {
    const msi = JSON.parse(readFileSync(file, "utf8").split("\nSIGNED")[0]!) as Msi
    if (what === "/x") {
      if (this.installed?.file !== file) return { code: 1605, out: "This action is only valid for products that are currently installed" }
      this.sequence(this.installed.msi, { REMOVE: "ALL" })
      this.installed = undefined
      return yes()
    }
    const before = this.installed
    if (before && before.msi.product.UpgradeCode === msi.product.UpgradeCode) {
      if (before.msi.product.Version > msi.product.Version) return { code: 1603, out: "newer" }
      this.sequence(before.msi, { REMOVE: "ALL", UPGRADINGPRODUCTCODE: "x" })
    }
    this.sequence(msi, {})
    this.installed = { msi, file }
    return yes()
  }
  /** The files come before what runs after them, and what runs before they go still finds them. */
  private sequence(msi: Msi, properties: Record<string, string>): void {
    const flat = (n: Node): Node[] => [n, ...n.in.flatMap(flat)]
    const nodes = flat(msi.wix as Node)
    const place = (to: string): string => join(this.local, to.replace(/^LocalAppDataFolder\//, ""))
    const files = Object.entries(msi.files).map(([to, f]) => ({ ...f, at: place(to) }))
    const custom = (when: "After" | "Before"): void => {
      for (const c of nodes.filter((n) => n.tag === "Custom" && n.at[when])) if (holds(c.text, properties)) {
        const action = nodes.find((n) => n.tag === "CustomAction" && n.at.Id === c.at.Action)!
        if (!existsSync(files.find((f) => f.id === action.at.FileKey)!.at)) throw new Error("the package has no such file to start")
        if (action.at.ExeCommand === "--take-links") this.takeLinks()
        else if (action.at.ExeCommand === "--leave") this.leave()
      }
    }
    custom("Before")
    if (properties.REMOVE === "ALL") rmSync(join(this.local, "Programs/Nebrio"), { recursive: true })
    else for (const f of files) put(f.at, Buffer.from(f.bytes, "base64"))
    if (properties.REMOVE !== "ALL") custom("After")
  }
}
const LINKS = "HKCU\\Software\\Classes\\nebrio"

/** Windows Installer's conditions: a property that is there is true; `~=` compares without looking at capitals. */
export function holds(condition: string, properties: Record<string, string>): boolean {
  return condition.split(/\bOR\b/).some((any) => any.split(/\bAND\b/).every((one) => {
    const m = /^\s*(NOT\s+)?(\w+)(?:\s*(~?=)\s*"([^"]*)")?\s*$/.exec(one)
    if (!m) throw new Error(`not understood: ${one}`)
    const value = properties[m[2]!] ?? ""
    const is = m[3] ? (m[3] === "~=" ? value.toLowerCase() === m[4]!.toLowerCase() : value === m[4]) : value !== ""
    return m[1] ? !is : is
  }))
}

/** A Mac: which app has the links, its keychain, its programs. What `hdiutil` and `ditto` do is done by the stand-ins of the packages (stand-ins.ts). */
export class MadeUpMac implements Hands {
  readonly calls: string[][] = []
  readonly app = new MadeUpApp()
  readonly applications: string
  private handler = ""
  private readonly known = new Set<string>()
  private readonly keychain = new Map<string, string>()
  private eyes = ""
  constructor(applications: string) {
    this.applications = applications
  }
  /** Where the system has it: an app that is gone is passed over. */
  private opens(): string | undefined {
    const at: Record<string, string> = { "io.github.ljmerza.nebrio.desktop": "Nebrio.app", "io.github.ljmerza.nebrio.older-stand-in": "Nebrio Client.app" }
    const there = Object.entries(at).filter(([, app]) => this.known.has(app) && existsSync(join(this.applications, app)))
    return (there.find(([id]) => id === this.handler) ?? there[0])?.[1]
  }
  private started(link?: string): void {
    this.handler = "io.github.ljmerza.nebrio.desktop"
    this.app.start(this.eyes, link)
  }
  run = (program: string, args: string[]): Ran => {
    this.calls.push([program, ...args])
    switch (program.split("/").at(-1)) {
      case "hdiutil": case "ditto": case "codesign":
        try {
          return yes(must(program, args))
        } catch (e) {
          return no((e as Error).message)
        }
      case "launchctl": return (this.eyes = eyesIn(args[2]!)), yes()
      case "osacompile": return put(join(args[1]!, "Contents/Info.plist"), "<plist/>"), put(join(args[1]!, "script"), args[3]!), yes()
      case "plutil": return existsSync(args.at(-1)!) ? yes() : no()
      case "lsregister": return args[0] === "-f" ? this.known.add(args[1]!.split("/").at(-1)!) : this.known.delete(args[1]!.split("/").at(-1)!), yes()
      case "security":
        if (args[0] === "add-generic-password") this.keychain.set(args[4]!, args[6]!)
        return this.keychain.has(args[4]!) ? yes(this.keychain.get(args[4]!)) : no()
      case "osascript": {
        const set = /LSSetDefaultHandlerForURLScheme\(\$\('nebrio'\), \$\('([^']+)'\)/.exec(args.at(-1)!)
        if (set) return (this.handler = set[1]!), yes("0")
        const app = this.opens()
        return yes(app ? join(this.applications, app) : "")
      }
      case "open": {
        if (args[0] === "-b") return existsSync(join(this.applications, "Nebrio.app")) ? (this.started(), yes()) : no()
        const app = this.opens()
        if (app === "Nebrio.app") return this.started(args[0]), yes()
        const file = /quoted form of "([^"]+)"/.exec(readFileSync(join(this.applications, app!, "script"), "utf8"))![1]!
        return put(file, ""), yes()
      }
      case "pkill": return this.app.end(), yes()
      case "pgrep": return this.app.runs ? yes("1") : no()
      default: return { code: null, out: `no ${program} here` }
    }
  }
  start = (program: string): void => {
    throw new Error(`no ${program} here`)
  }
}

/** A Linux in a folder: root's programs, and the person's through `runuser`. Packages are only opened over the folder. */
export class MadeUpLinux implements Hands {
  readonly calls: string[][] = []
  readonly app = new MadeUpApp()
  readonly root: string
  readonly home: string
  readonly kind: "apt" | "dnf" | "zypper"
  private chosen = ""
  constructor(root: string, home: string, kind: "apt" | "dnf" | "zypper") {
    this.root = root
    this.home = home
    this.kind = kind
  }
  private opens(): string {
    const at: Record<string, string> = {
      "nebrio-client-Nebrio_Client.desktop": join(this.root, "opt/nebrio-client/older"), "nebrio-desktop.desktop": join(this.root, "opt/nebrio-desktop/bin/nebrio-desktop"),
      "nebrio-desktop-links.desktop": join(this.home, "Applications/Nebrio.AppImage"),
    }
    return this.chosen && existsSync(at[this.chosen]!) ? this.chosen : Object.keys(at).find((e) => existsSync(at[e]!)) ?? ""
  }
  private unpack(file: string): Ran {
    rmSync(join(this.root, "opt/nebrio-desktop"), { recursive: true, force: true })
    mkdirSync(join(this.root, "opt"), { recursive: true })
    must("sh", ["-c", file.endsWith(".deb") ? 'dpkg-deb --extract "$1" "$2"' : 'cd "$2" && rpm2cpio "$1" | cpio --extract --make-directories --unconditional --quiet', "sh", file, this.root])
    return yes()
  }
  run = (program: string, args: string[]): Ran => {
    this.calls.push([program, ...args])
    const words = args.filter((a) => !a.startsWith("-"))
    const manager = { "apt-get": "apt", dnf: "dnf", zypper: "zypper" }[program]
    if (manager) {
      if (manager !== this.kind) return { code: null, out: `no ${program} here` }
      if (words[0] === "install") return this.unpack(words[1]!)
      if (words[0] === "remove" && words[1] === "nebrio-desktop") return rmSync(join(this.root, "opt/nebrio-desktop"), { recursive: true }), yes()
      return no(`${program} ${args.join(" ")}`)
    }
    if (program === "sh" && args[1]!.startsWith("command -v")) return args[3] === this.kind ? yes() : no()
    if (program === "sh") return yes(must("sh", args))
    if (program === "chown" || program === "update-desktop-database") return yes()
    if (program === "pkill") return this.app.end(), yes()
    if (program === "pgrep") return this.app.runs ? yes("1") : no()
    if (program === "runuser") {
      const mime = args.slice(args.indexOf("xdg-mime") + 1)
      if (mime[0] === "default") return (this.chosen = mime[1]!), yes()
      return yes(`${this.opens()}\n`)
    }
    return { code: null, out: `no ${program} here` }
  }
  start = (program: string, args: string[]): void => {
    this.calls.push([program, ...args])
    if (program !== "runuser" || args[0] !== "-u" || args[1] !== "priya") throw new Error("not as the person")
    const eyes = eyesIn(args.find((a) => a.startsWith("JAVA_TOOL_OPTIONS="))!)
    const at = args.indexOf("xdg-open")
    if (at < 0) {
      if (!existsSync(args.at(-1)!)) throw new Error(`no ${args.at(-1)} here`)
      this.chosen = args.at(-1)!.endsWith(".AppImage") ? "nebrio-desktop-links.desktop" : "nebrio-desktop.desktop"
      return this.app.start(eyes)
    }
    if (this.opens().startsWith("nebrio-desktop")) this.app.start(eyes, args[at + 1])
    else must("sh", [join(this.root, "opt/nebrio-client/older"), args[at + 1]!])
  }
}
