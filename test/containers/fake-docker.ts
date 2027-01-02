/**
 * The fake container program: a program with the words of `docker`, given to a server under test by its path. It keeps
 * images, containers, volumes and networks in a folder, tells of changes (`events`), and starts nothing but the made-up
 * programs a test put into a made-up image, as ordinary processes of this computer.
 *
 * **It isolates nothing.** What a container may do is only written down, so that it can be asked for (`inspect`): that
 * something is really shut can be shown with the real program alone. A path inside a container is turned into the place
 * that is mounted there, in the program's words, its environment and its folder.
 *
 * A word or an option it doesn't know is an error, as with the real one, and so is a `--format` it can't follow.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { Gates } from "../agents/gates.ts"
import { writeProgram } from "../folder.ts"
import { marksIn, type Mark } from "../marks.ts"
import { DockerState, type Container, type Image } from "./state.ts"

/** A program in a made-up image, by the name it is called with. */
export type InImage =
  /** A program of this computer: one of the fakes, or a script of the test's. */
  | { path: string; args?: string[] }
  | { says: string; exitCode?: number }
  /** Stays until it is stopped. */
  | { waits: true }

export interface DockerPlay {
  /** The version of client and server. */
  version?: string
  /** What `info` says of the computer's memory, in bytes. */
  memory?: number
  /** Nobody answers behind the program. */
  down?: boolean
  /** What building an image takes: it can fail, or wait at a gate. */
  build?: { errors?: string; until?: string; says?: string }
  /** Programs every image that is built gets. */
  programs?: Record<string, InImage>
  /** Calls that go wrong, by the words they begin with (none: every call): refused, or held at a gate first, which is how it falls silent. `times`: only the first so many. */
  trouble?: { args: string[]; errors?: string; exitCode?: number; until?: string; times?: number }[]
  /** What `inspect` says beside the truth: for a container whose name holds the word, a value at a path (`HostConfig.CapAdd`). */
  lies?: { name: string; at: string; value: unknown }[]
}
export interface DockerSettings { folder: string }

export class FakeDocker {
  readonly path: string
  readonly folder: string
  readonly gates: Gates
  readonly state: DockerState

  constructor(where: string, play: DockerPlay = {}) {
    this.folder = join(where, "fake-docker-folder")
    mkdirSync(this.folder, { recursive: true })
    this.gates = new Gates(join(this.folder, "gates"))
    this.state = new DockerState(this.folder)
    this.play(play)
    this.path = writeProgram(where, "fake-docker", fileURLToPath(new URL("docker-program.ts", import.meta.url)), { folder: this.folder } satisfies DockerSettings)
  }
  play(play: DockerPlay): void {
    writeFileSync(join(this.folder, "play.json"), JSON.stringify(play))
    rmSync(join(this.folder, "trouble.json"), { force: true })
  }
  /** An image that is there from the start. */
  image(name: string, programs: Record<string, InImage>, o: Partial<Pick<Image, "command" | "env" | "folder" | "labels" | "user">> = {}): Image {
    return this.state.change((s) => s.addImage({ name, programs, ...o }))
  }
  /** The kernel ends its first program for want of memory, and the container with it. */
  outOfMemory(name: string): void {
    this.state.change((s) => {
      const c = s.find(name)
      if (!c?.pid) throw new Error(`${name} isn't running`)
      c.oomKilled = true
      this.state.tell("container", "oom", c.id, { ...c.labels, image: c.image, name: c.name })
      process.kill(c.pid, "SIGKILL")
    })
  }
  container(name: string): Container | undefined {
    return this.state.read().find(name)
  }
  get containers(): Container[] {
    return Object.values(this.state.read().containers)
  }
  /** Where a volume's files lie here. */
  volume(name: string): string {
    return this.state.volumeFolder(name)
  }
  /** Every call, with its words. */
  get marks(): Mark[] {
    return marksIn(this.folder, "docker")
  }
  /** What was given to a build on its standard input. */
  get recipes(): string[] {
    const at = join(this.folder, "recipes.jsonl")
    return existsSync(at) ? readFileSync(at, "utf8").trimEnd().split("\n").map((l) => JSON.parse(l)) : []
  }
}
