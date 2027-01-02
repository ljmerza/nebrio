/**
 * node src/main.ts <what> --app <folder> --out <folder> --version-file <version.json> --notices <folder> --gradle <resolved.json> [--runtime <file>] [--try]
 *
 *   what   deb, rpm, appimage     on Linux
 *          dmg                    on a Mac, signed when its keys are set (src/mac.ts)
 *          msi                    on Windows, signed when its keys are set (src/msi.ts)
 *   --app          what `./gradlew :desktop:createDistributable` built, on this system and processor (…/nebrio-desktop, …/Nebrio.app, …/Nebrio)
 *   --notices      the folder of the notices' tool
 *   --gradle       what `./gradlew :desktop:writeResolved` wrote (desktop/build/resolved.json)
 *   --runtime      appimage: the AppImage runtime (src/runtime.ts fetches it)
 *   --try          only for trying: says what would stop a release, and goes on
 *
 * node src/main.ts unsigned <file's name>...
 *     what the release's notes say of files that nobody signed
 *
 * Puts the package into --out under its release's name, and its notices beside it (notices/<product>/). Prints the package's path; dmg and msi "unsigned" below it where that is so. The times in the package are SOURCE_DATE_EPOCH (seconds), else now.
 * Ends with 0, 1 when something is wrong, 64 when it was called wrongly.
 */
import { parseArgs } from "node:util"
import { buildAppImage } from "./appimage.ts"
import type { Given, Made } from "./build.ts"
import { buildDeb } from "./deb.ts"
import type { System } from "./image.ts"
import { buildMac } from "./mac.ts"
import { buildMsi } from "./msi.ts"
import { DESKTOP, EXIT } from "./numbers.ts"
import { buildRpm } from "./rpm.ts"
import { unsigned } from "./words.ts"

class Usage extends Error {}

const text = { type: "string" } as const
const OPTIONS = { app: text, gradle: text, notices: text, out: text, runtime: text, try: { type: "boolean", default: false }, "version-file": text } as const

function main(args: string[]): number {
  try {
    let parsed
    try {
      parsed = parseArgs({ args, options: OPTIONS, allowPositionals: true })
    } catch (e) {
      throw new Usage((e as Error).message)
    }
    const { values: v, positionals: [what, ...names] } = parsed
    if (what === "unsigned") {
      if (names.length === 0) throw new Usage("name the files")
      for (const name of names) {
        const system = new RegExp(`^${DESKTOP}-.*-(linux|mac|windows)-(?:x86_64|arm64)\\.\\w+$`).exec(name)?.[1] as System | undefined
        if (!system) throw new Usage(`${name} is no package of the desktop app`)
        console.log(unsigned(name, system))
      }
      return EXIT.well
    }
    if (names.length > 0) throw new Usage(`"${names[0]}" is too much`)
    const need = (name: "app" | "out" | "runtime"): string => {
      const value = v[name]
      if (!value) throw new Usage(`--${name} is missing`)
      return value
    }
    const said = process.env.SOURCE_DATE_EPOCH
    if (said !== undefined && !/^\d{1,11}$/.test(said)) throw new Usage("SOURCE_DATE_EPOCH isn't a number of seconds")
    const makes: Record<string, (g: Given) => string | Made> = {
      appimage: (g) => buildAppImage({ ...g, runtime: need("runtime") }), deb: buildDeb, dmg: (g) => buildMac(g), msi: (g) => buildMsi(g), rpm: buildRpm,
    }
    const make = what !== undefined && Object.hasOwn(makes, what) ? makes[what] : undefined
    if (!make) throw new Usage(`say what to build: ${Object.keys(makes).join(", ")}`)
    const made = make({
      app: need("app"), out: need("out"), try: v.try, date: said === undefined ? Math.floor(Date.now() / 1000) : Number(said), say: (l) => console.log(l),
      ...(v["version-file"] !== undefined ? { versionFile: v["version-file"] } : {}), ...(v.notices !== undefined ? { notices: v.notices } : {}), ...(v.gradle !== undefined ? { gradle: v.gradle } : {}),
    })
    console.log(typeof made === "string" ? made : made.file)
    if (typeof made !== "string" && !made.signed) console.log("unsigned")
    return EXIT.well
  } catch (e) {
    console.error((e as Error).message)
    return e instanceof Usage ? EXIT.usage : EXIT.wrong
  }
}

process.exitCode = main(process.argv.slice(2))
