/**
 * The release, step by step; `.github/workflows/release.yml` calls each of these at the top of the repository.
 *
 *   node release/src/main.ts begin                                                      whether there may be a release; changes nothing
 *   node release/src/main.ts archive --pty-x86_64 <file> --pty-arm64 <file> --out <made>   the server's archive
 *   node release/src/main.ts phone-notices --apk <file> --gradle <report> --out <made>     puts the notices into the unsigned phone app
 *   node release/src/main.ts keep-notices <folder> <file of the release> --out <made>      keeps the notices of a package for the release
 *   node release/src/main.ts before --out <folder>                                      fetches the release before, if there is one
 *   node release/src/main.ts gather [--final] --made <made> --tried <marks> --out <folder>
 *   node release/src/main.ts try-update --release <folder> --scratch <folder> [--before <archive>]
 *   node release/src/main.ts publish --release <folder>
 *
 * Ends with 0, 1 when something is wrong, 64 when it was called wrongly.
 */
import { appendFileSync } from "node:fs"
import { parseArgs } from "node:util"
import { makeArchive } from "./archive.ts"
import { before } from "./before.ts"
import { begin } from "./begin.ts"
import { gather } from "./gather.ts"
import { keepNotices, productOf } from "./notices.ts"
import { readVersion } from "./files.ts"
import { EXIT } from "./numbers.ts"
import { phoneNotices } from "./phone.ts"
import { publish } from "./publish.ts"
import { tryUpdate } from "./try-update.ts"

class Usage extends Error {}
const text = { type: "string" } as const

async function main(args: string[]): Promise<void> {
  let parsed
  try {
    parsed = parseArgs({ args, allowPositionals: true, options: { apk: text, before: text, final: { type: "boolean", default: false }, gradle: text, made: text, out: text, "pty-arm64": text, "pty-x86_64": text, release: text, scratch: text, tried: text } })
  } catch (e) {
    throw new Usage((e as Error).message)
  }
  const { values, positionals: [task, ...rest] } = parsed
  const need = (name: Exclude<keyof typeof values, "final">): string => {
    const v = values[name]
    if (!v) throw new Usage(`--${name} is missing`)
    return v
  }
  const root = process.cwd()
  const say = (line: string): void => console.log(line)
  switch (task) {
    case "begin": {
      const version = await begin(root)
      if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\n`)
      return say(`Nebrio ${version} may be released.`)
    }
    case "archive": {
      const date = process.env.SOURCE_DATE_EPOCH
      if (!date || !/^\d{1,11}$/.test(date)) throw new Usage("SOURCE_DATE_EPOCH isn't a number of seconds")
      return say(makeArchive({ root, pty: { x86_64: need("pty-x86_64"), arm64: need("pty-arm64") }, date: Number(date), out: need("out") }))
    }
    case "phone-notices":
      return phoneNotices({ root, apk: need("apk"), gradle: need("gradle"), out: need("out") })
    case "keep-notices": {
      const [folder, file] = rest
      if (!folder || !file) throw new Usage("name the folder that holds them and the file they are of")
      return keepNotices(folder, productOf(file, readVersion("version.json")), need("out"))
    }
    case "before":
      return say((await before(root, need("out"))) ?? "This is the first release.")
    case "gather": {
      const m = gather({ root, made: need("made"), tried: need("tried"), out: need("out"), final: values.final, now: Date.now() })
      say(`${m.files.length} files of Nebrio ${m.version}`)
      for (const l of m.leftOut) say(`left out: ${l.name}: ${l.why}`)
      for (const n of m.unsigned) say(`unsigned: ${n}`)
      return
    }
    case "try-update": {
      const { from, to } = await tryUpdate({ root, folder: need("release"), scratch: need("scratch"), ...(values.before ? { before: values.before } : {}) })
      return say(`A server ${from} updated itself to ${to}, and the older program finds nothing.`)
    }
    case "publish":
      return publish(root, need("release"), say)
    default:
      throw new Usage("say what to do: begin, archive, phone-notices, keep-notices, before, gather, try-update or publish")
  }
}

process.exitCode = await main(process.argv.slice(2)).then(() => EXIT.well, (e: Error) => {
  console.error(e.message)
  return e instanceof Usage ? EXIT.usage : EXIT.wrong
})
