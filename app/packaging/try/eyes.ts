/** The running app as somebody at the computer has it: what is on its windows, and a hand (`Eyes.java`). */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { fileURLToPath } from "node:url"
import { run, write } from "../src/files.ts"

/** Makes `eyes.jar` in a folder with the JDK of JAVA_HOME. */
export function makeEyes(at: string): string {
  const jdk = (tool: string): string => (process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin", tool) : tool)
  const classes = join(at, "eyes-classes")
  run(jdk("javac"), ["--release", "21", "-d", classes, fileURLToPath(new URL("Eyes.java", import.meta.url))])
  const jar = join(at, "eyes.jar")
  run(jdk("jar"), ["--create", "--file", jar, "--manifest", write(join(at, "eyes.mf"), "Premain-Class: Eyes\n"), "-C", classes, "."])
  return jar
}

export class Eyes {
  readonly folder: string
  /** For JAVA_TOOL_OPTIONS of the app. */
  readonly options: string
  constructor(at: string, jar = makeEyes(at)) {
    this.folder = join(at, "eyes")
    mkdirSync(this.folder, { recursive: true })
    this.options = `-javaagent:${jar}=${this.folder}`
  }
  seen(): string {
    const at = join(this.folder, "seen")
    return existsSync(at) ? readFileSync(at, "utf8") : ""
  }
  async until(what: string, cond: () => boolean, seconds = 90): Promise<void> {
    for (let i = 0; i < seconds * 10; i++) {
      if (cond()) return
      await sleep(100)
    }
    throw new Error(`not ${what} within ${seconds} s; on screen:\n${this.seen()}`)
  }
  shows(words: string): Promise<void> {
    return this.until(`"${words}" on screen`, () => this.seen().includes(words))
  }
  async act(what: string): Promise<void> {
    const at = join(this.folder, "do")
    writeFileSync(at, what)
    await this.until(`done: ${what}`, () => !existsSync(at), 20)
  }
  forget(): void {
    rmSync(join(this.folder, "seen"), { force: true })
  }
}
