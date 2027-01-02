/**
 * Whether a program came with the system's own package tool, read from what that tool keeps: dpkg's lists, apk's database, or rpm asked for a file's
 * owner (Debian's, Alpine's and Fedora's documentation). The program itself isn't touched.
 */
import { existsSync, promises as fsp } from "node:fs"
import { join } from "node:path"
import { runProgram } from "../programs.ts"
import { SHELL_ANSWERS_MS } from "../numbers.ts"
import type { SystemPackages } from "./installed.ts"

export function systemPackages(root = "/"): SystemPackages {
  return {
    async owner(real) {
      // What a person puts there themselves belongs to no package.
      if (real.startsWith("/usr/local/") || !/^\/(?:bin|lib|opt|sbin|usr)\//.test(real)) return null
      const lists = join(root, "var/lib/dpkg/info")
      for (const name of await fsp.readdir(lists).catch(() => [] as string[])) {
        // One file for each package: only those whose name can be one of the three are opened.
        if (!name.endsWith(".list") || !/claude|codex|copilot|code/.test(name)) continue
        const files = await fsp.readFile(join(lists, name), "utf8").catch(() => "")
        if (files.split("\n").includes(real)) return { by: "apt", name: name.slice(0, -".list".length).split(":")[0]! }
      }
      const apk = await fsp.readFile(join(root, "lib/apk/db/installed"), "utf8").catch(() => "")
      if (apk !== "") {
        for (const block of apk.split("\n\n")) {
          const lines = block.split("\n")
          let dir = ""
          for (const l of lines) {
            if (l.startsWith("F:")) dir = l.slice(2)
            else if (l.startsWith("R:") && `/${dir}/${l.slice(2)}` === real) return { by: "apk", name: lines.find((x) => x.startsWith("P:"))?.slice(2) ?? "" }
          }
        }
      }
      const rpm = join(root, "usr/bin/rpm")
      if (existsSync(rpm) && existsSync(join(root, "var/lib/rpm"))) {
        const r = await runProgram(rpm, ["-qf", "--qf", "%{NAME}", real], { timeoutMs: SHELL_ANSWERS_MS })
        if (r.code === 0 && /^[\w.+-]{1,100}$/.test(r.output.trim())) return { by: "dnf", name: r.output.trim() }
      }
      return null
    },
  }
}
