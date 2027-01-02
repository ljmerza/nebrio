/**
 * node try/try.ts <package> <newer package> [--eyes <eyes.jar>]
 *
 * Tries a package on the system it is for (flow.ts), with a second one of a later version for the update. It installs, removes and changes what links open, so
 * it only runs where NEBRIO_THROWN_AWAY=yes says that nobody needs this computer afterwards: a container (container.sh), or a machine of the build service.
 * Ends with 0, 1 when something isn't so, 64 when it was called wrongly.
 */
import { mkdtempSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { EXIT } from "../src/numbers.ts"
import { Eyes, makeEyes } from "./eyes.ts"
import { flow, hands, type Place } from "./flow.ts"
import { onLinux } from "./linux.ts"
import { onMac } from "./mac.ts"
import { onWindows } from "./windows.ts"

const ENDINGS: Partial<Record<NodeJS.Platform, RegExp>> = { darwin: /\.dmg$/, linux: /\.(deb|rpm|AppImage)$/, win32: /\.msi$/ }

async function main(): Promise<number> {
  const usage = (why: string): number => {
    console.error(`${why}\nnode try/try.ts <package> <newer package> [--eyes <eyes.jar>]`)
    return EXIT.usage
  }
  let parsed
  try {
    parsed = parseArgs({ allowPositionals: true, options: { eyes: { type: "string" } } })
  } catch (e) {
    return usage((e as Error).message)
  }
  const [first, newer, ...more] = parsed.positionals.map((f) => resolve(f))
  const ending = ENDINGS[process.platform]
  if (!first || !newer || more.length > 0) return usage("two packages are needed")
  if (!ending?.test(first) || !ending.test(newer)) return usage("these packages aren't for this system")
  if (process.env.NEBRIO_THROWN_AWAY !== "yes") return usage("only for a computer that is thrown away afterwards: say so with NEBRIO_THROWN_AWAY=yes")
  try {
    const work = mkdtempSync(join(process.env.NEBRIO_TRY_FOLDER ?? tmpdir(), "nebrio-try-"))
    const eyes = new Eyes(work, parsed.values.eyes ? resolve(parsed.values.eyes) : makeEyes(work))
    let place: Place
    if (process.platform === "linux") {
      // The person's app writes there, and this program reads.
      hands.run("chmod", ["-R", "a+rwX", work])
      place = onLinux(hands, eyes, process.env.DISPLAY ?? ":0")
    } else if (process.platform === "darwin") place = onMac(hands, eyes, work, homedir())
    else place = onWindows(hands, eyes, work, process.env.LOCALAPPDATA!)
    await flow(place, eyes, first, newer, (line) => console.log(line))
    console.log("all of it is so")
    return EXIT.well
  } catch (e) {
    console.error((e as Error).message)
    return EXIT.wrong
  }
}

process.exitCode = await main()
