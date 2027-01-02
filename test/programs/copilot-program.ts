/** The program behind `FakeCopilot`: the words and exit codes recorded of the real one. */
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { leaveMark } from "../marks.ts"
import { writeCopilot, type CopilotPlay, type CopilotSettings } from "./found.ts"

const s: CopilotSettings = JSON.parse(process.argv[2])
const argv = process.argv.slice(3)
leaveMark(s.folder, "copilot", argv)
const play: CopilotPlay = JSON.parse(readFileSync(join(s.folder, "play.json"), "utf8"))
const kept = join(s.folder, "version")
const version = existsSync(kept) ? readFileSync(kept, "utf8") : (play.version ?? "1.0.128")
const newest = play.newest ?? "1.0.129"
const out = (t: string) => process.stdout.write(t + "\n")
const end = (code: number, error?: string): never => {
  if (error) process.stderr.write(error + "\n")
  process.exit(code)
}
if (s.way === "somebody's script") out("deployed everything")
else if (s.way === "aws") out("copilot version: v1.34.1")
else if (s.way.startsWith("vscode")) end(127) // with no other one behind it, and nobody to ask
else if (argv[0] === "--version" || argv[0] === "-v") out(`GitHub Copilot CLI ${version}.\nRun 'copilot update' to check for updates.`)
else if (argv[0] === "version") {
  out(`GitHub Copilot CLI ${version}`)
  if (play.offline) end(0, "Unable to check for updates: Failed to fetch latest release: Circuit breaker 'api.github.com' is open.")
  out(version === newest ? "\nYou are running the latest version." : `\nUpdate available: ${newest}\nRun 'copilot update' to update, or download from: https://github.com/github/copilot-cli/releases/tag/v${newest}`)
} else if (argv[0] === "update") {
  if (play.offline) end(1, "Error during update: Failed to fetch latest release: Circuit breaker 'api.github.com' is open.")
  out("Checking for updates...\nChecking GitHub for the latest release...")
  if (version === newest) out(`No update needed, current version is ${version}, fetched latest release is v${newest}`)
  else {
    out(`Update available: v${newest} (current: ${version}).\nDownloading update package...\nDownload complete. Installing...`)
    const how = play.update ?? "works"
    if (how !== "does nothing" && how !== "leaves another program") writeFileSync(kept, newest)
    if (how === "leaves another program") writeCopilot({ ...s, way: "somebody's script" })
    if (how === "fails after changing") end(1, `Could not complete the Copilot CLI update to v${newest}: EACCES: permission denied. The executable or its installation directory is not writable.`)
    out(`Copilot CLI version ${newest} installed.`)
  }
} else end(1, `the fake Copilot doesn't know "${argv[0] ?? ""}"`)
