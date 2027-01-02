/**
 * node src/main.ts deb --server <folder|archive> --processor x86_64|arm64 (--node <archive> | --system-node) --out <folder> [more]
 *     the Debian package for one processor
 * node src/main.ts mac --server <folder|archive> --node-arm64 <archive> --node-x86_64 <archive> --out <folder> [more]
 *     the folder that service/build-mac.sh makes the Mac's package of, on a Mac
 *
 * more: --packages <folder that holds node_modules/>   when it isn't the server's
 *       --pty <pty.node>                               deb: the terminals' part as built for this processor
 *       --notices <folder of the notices>              needed for a release
 *       --try                                          only for trying: says what would stop a release, and goes on
 *
 * The times in the package are SOURCE_DATE_EPOCH (seconds), else now. Ends with 0, 1 when something is wrong, 64 when it was called wrongly.
 */
import { parseArgs } from "node:util"
import { buildDeb, DEBIAN } from "./deb.ts"
import { stageMac } from "./mac.ts"
import { EXIT } from "./numbers.ts"

class Usage extends Error {}

const text = { type: "string" } as const
const yes = { type: "boolean", default: false } as const
const OPTIONS = { node: text, "node-arm64": text, "node-x86_64": text, notices: text, out: text, packages: text, processor: text, pty: text, server: text, "system-node": yes, try: yes }

function main(args: string[]): number {
  try {
    let parsed
    try {
      parsed = parseArgs({ args, options: OPTIONS, allowPositionals: true })
    } catch (e) {
      throw new Usage((e as Error).message)
    }
    const { values: v, positionals } = parsed
    const need = (name: "node-arm64" | "node-x86_64" | "out" | "processor" | "server"): string => {
      const value = v[name]
      if (!value) throw new Usage(`--${name} is missing`)
      return value
    }
    const said = process.env.SOURCE_DATE_EPOCH
    if (said !== undefined && !/^\d{1,11}$/.test(said)) throw new Usage("SOURCE_DATE_EPOCH isn't a number of seconds")
    const given = {
      server: need("server"), out: need("out"), try: v.try, date: said === undefined ? Math.floor(Date.now() / 1000) : Number(said), say: (l: string) => console.log(l),
      ...(v.packages !== undefined ? { packages: v.packages } : {}), ...(v.notices !== undefined ? { notices: v.notices } : {}),
    }
    if (positionals.length !== 1) throw new Usage("say what to build: deb or mac")
    if (positionals[0] === "deb") {
      const processor = need("processor")
      if (!Object.hasOwn(DEBIAN, processor)) throw new Usage(`--processor is one of ${Object.keys(DEBIAN).join(", ")}`)
      if ((v.node === undefined) !== v["system-node"]) throw new Usage("say either --node <archive> or --system-node")
      console.log(buildDeb({ ...given, processor: processor as keyof typeof DEBIAN, ...(v.node !== undefined ? { nodeArchive: v.node } : {}), ...(v.pty !== undefined ? { pty: v.pty } : {}) }))
    } else if (positionals[0] === "mac") console.log(stageMac({ ...given, nodeArchives: { arm64: need("node-arm64"), x86_64: need("node-x86_64") } }))
    else throw new Usage("say what to build: deb or mac")
    return EXIT.well
  } catch (e) {
    console.error((e as Error).message)
    return e instanceof Usage ? EXIT.usage : EXIT.wrong
  }
}

process.exitCode = main(process.argv.slice(2))
