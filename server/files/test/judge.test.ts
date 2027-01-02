/**
 * The judge's table (PROTOCOL §6.7, DESIGN §6.5): every closed name in every case, links in and out, `..`, a swapped
 * link, folders without permission, missing things, attachments, the projects folder (CS-44) and a Mac's protected
 * places (CS-48), on the real disk.
 */
import { test, describe, before, after } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as fsp from "node:fs/promises"
import * as path from "node:path"
import { Judge } from "../src/judge.ts"
import { CLOSED_ANYWHERE, HOME_CLOSED, SECRET_NAMES, movedPlaces, secretName } from "../src/names.ts"
import { realFs, type Fsx } from "../src/ports.ts"
import { scratch, removeScratch } from "./helpers/world.ts"

/** Closed places that are single files. */
const FILE_KEYS = new Set([
  ".bundle/config", ".cache/huggingface/stored_tokens", ".cache/huggingface/token", ".cargo/credentials", ".cargo/credentials.toml", ".claude.json",
  ".composer/auth.json", ".config/composer/auth.json", ".config/containers/auth.json", ".config/git/credentials", ".databrickscfg",
  ".gem/credentials", ".git-credentials", ".local/share/gem/credentials", ".m2/settings-security.xml", ".m2/settings.xml",
  ".pulumi/credentials.json", ".s3cfg", ".vault-token", ".Xauthority", "NTUSER.DAT",
])
/** One made-up name for each entry of the list. */
const SECRET_NAME_EXAMPLES = SECRET_NAMES.map((s) => s.name.replaceAll("*", "x"))
const SECRET_NAME_SAMPLES = [".env.dist", ".env.example", ".env.sample", "credentials.example.json", "secrets.sample.yml", "wp-config.sample.php"]

function cases(name: string): string[] {
  const mixed = name.split("").map((c, i) => (i % 2 ? c.toUpperCase() : c.toLowerCase())).join("")
  return [...new Set([name, name.toLowerCase(), name.toUpperCase(), mixed])]
}

interface Place {
  root: string
  home: string
  projects: string
  state: string
  settings: { projectsFolder: string; allowedFolders: string[] }
  worked: string[]
  judge(o?: Partial<ConstructorParameters<typeof Judge>[0]>): Judge
}

async function place(): Promise<Place> {
  const root = await scratch()
  const home = path.join(root, "home")
  const projects = path.join(home, "code")
  const state = path.join(home, ".local", "state", "nebrio")
  await fsp.mkdir(projects, { recursive: true })
  await fsp.mkdir(path.join(state, "attachments"), { recursive: true })
  const settings = { projectsFolder: projects, allowedFolders: [] as string[] }
  const worked: string[] = []
  return {
    root, home, projects, state, settings, worked,
    judge: (o = {}) => new Judge({
      home, settings: () => settings, workedIn: () => worked,
      privatePlaces: [path.join(home, ".claude"), path.join(home, ".codex"), state],
      attachmentsDir: path.join(state, "attachments"),
      ...o,
    }),
  }
}

describe("judge table", () => {
  let p: Place
  let j: Judge
  before(async () => {
    p = await place()
    j = p.judge()
  })
  after(async () => {
    await removeScratch(p.root)
  })

  test("CS-40: every closed place under home, in every case, is private whatever has a yes", async () => {
    p.settings.allowedFolders = [p.home, path.join(p.home, ".local"), path.join(p.home, ".ssh")]
    let n = 0
    for (const key of HOME_CLOSED) {
      for (const variant of cases(key)) {
        const at = path.join(p.home, variant)
        if (FILE_KEYS.has(key)) {
          await fsp.mkdir(path.dirname(at), { recursive: true })
          await fsp.writeFile(at, "secret")
          const v = await j.verdict(at, "view")
          assert.deepEqual(v.open ? v : { open: v.open, why: v.why === "telling_name" ? "private_place" : v.why }, { open: false, why: "private_place" }, variant)
        } else {
          await fsp.mkdir(at, { recursive: true })
          await fsp.writeFile(path.join(at, "inside.txt"), "secret")
          for (const use of ["download", "list", "session_folder", "view", "web"] as const) {
            const target = use === "list" || use === "session_folder" || use === "web" ? at : path.join(at, "inside.txt")
            const v = await j.verdict(target, use)
            assert.equal(v.open, false, `${variant} ${use}`)
            if (!v.open) assert.equal(v.why, "private_place", `${variant} ${use}`)
          }
        }
        n++
      }
      // The same place inside a project (a copy or link of .ssh) is closed too, for those that count anywhere.
      if (CLOSED_ANYWHERE.includes(key)) {
        const asInProject = path.join(p.projects, "orchard", key.toUpperCase())
        await fsp.mkdir(path.dirname(asInProject), { recursive: true })
        if (FILE_KEYS.has(key)) await fsp.writeFile(asInProject, "x")
        else await fsp.mkdir(asInProject, { recursive: true })
        const v = await j.verdict(asInProject, "view")
        assert.equal(v.open, false, `in project ${key}`)
      }
    }
    assert.ok(n >= HOME_CLOSED.length * 3)
    p.settings.allowedFolders = []
  })

  test("CS-40: every secret file name in every case is private anywhere; samples open", async () => {
    const dir = path.join(p.projects, "names")
    await fsp.mkdir(dir, { recursive: true })
    for (const name of SECRET_NAME_EXAMPLES) {
      for (const variant of cases(name)) {
        assert.equal(secretName(variant), true, variant)
        const f = path.join(dir, variant)
        await fsp.writeFile(f, "k")
        const v = await j.verdict(f, "view")
        assert.equal(v.open, false, variant)
        if (!v.open) assert.equal(v.why, CLOSED_ANYWHERE.includes(name) ? "private_place" : "telling_name", variant)
      }
    }
    for (const name of SECRET_NAME_SAMPLES) {
      for (const variant of cases(name)) {
        const f = path.join(dir, variant)
        await fsp.writeFile(f, "SAMPLE=1")
        const v = await j.verdict(f, "view")
        assert.equal(v.open, true, variant)
      }
    }
    // The public half of a pair is made to be given away; a sample of a private key is still one; ordinary names are not caught.
    assert.equal(secretName("id_ed25519.pub"), false)
    assert.equal(secretName("server.example.pem"), true)
    assert.equal(secretName(".lesshst"), true)
    for (const ok of ["credential-form.tsx", "env.rs", "history.csv", "hockey.py", "pem.go", "secretary.md", "tide.key.svg"]) assert.equal(secretName(ok), false, ok)
  })

  test("CS-40: what no list knows: under a name with a dot straight under home all stays closed, but for a folder a session was started in", async () => {
    const at = (rel: string): string => path.join(p.home, rel)
    for (const f of [".dotfiles/.ssh/known_hosts", ".dotfiles/shell/prompt.sh", ".quayside/token.txt", "notes/.draft/a.md"]) {
      await fsp.mkdir(path.dirname(at(f)), { recursive: true })
      await fsp.writeFile(at(f), "x")
    }
    p.worked.push(at(".dotfiles"), at("notes"), p.home)
    const why = async (f: string, use: "chooser" | "list" | "session_folder" | "view") => {
      const v = await j.verdict(at(f), use)
      return v.open ? "open" : v.why
    }
    assert.equal(await why(".quayside", "session_folder"), "private_place", "and no yes is offered")
    p.settings.allowedFolders = [at(".dotfiles"), at("notes"), at(".quayside")]
    // A session in the home folder itself opens nothing of it, nor does a yes that somebody wrote into the file.
    assert.equal(await why(".quayside/token.txt", "view"), "private_place")
    for (const use of ["chooser", "list", "session_folder"] as const) assert.equal(await why(".quayside", use), "private_place", use)
    assert.equal(await why(".dotfiles/shell/prompt.sh", "view"), "open")
    assert.equal(await why(".dotfiles", "list"), "open")
    assert.equal(await why(".dotfiles/.ssh/known_hosts", "view"), "private_place", "a place of the table isn't opened even there")
    assert.equal(await why("notes/.draft/a.md", "view"), "open", "a dot further down is the person's own business")
    // A Mac's programs keep theirs under Library, but for the person's own files in the cloud.
    const mac = p.judge({ platform: "darwin" })
    const real = (rel: string) => mac.judgeReal(at(rel), "chooser")
    for (const f of ["Library", "Library/Inkwell", "Library/Tin Whistle/tunes", "library/Kettle"]) assert.deepEqual(real(f), { open: false, why: "private_place" }, f)
    for (const f of ["Library card.txt", "Library/CloudStorage/Hayloft", "Library/Mobile Documents/com~apple~CloudDocs"]) assert.deepEqual(real(f), { open: true }, f)
    p.worked.length = 0
    p.settings.allowedFolders = []
  })

  test("CS-40: a tool's own variable moves its closed place with it", async () => {
    const moved = path.join(p.projects, "moved")
    const env = { AWS_CONFIG_FILE: path.join(moved, "aws.ini"), KUBECONFIG: [path.join(moved, "k1"), path.join(moved, "k2")].join(path.delimiter), XDG_CONFIG_HOME: path.join(moved, "conf"), GNUPGHOME: "not/absolute" }
    const own = p.judge({ privatePlaces: movedPlaces(env) })
    for (const f of ["aws.ini", "conf/gh/hosts.yml", "k1", "k2"]) {
      const at = path.join(moved, f)
      await fsp.mkdir(path.dirname(at), { recursive: true })
      await fsp.writeFile(at, "x")
      const v = await own.verdict(at, "view")
      assert.equal(!v.open && v.why, "private_place", f)
      assert.equal((await j.verdict(at, "view")).open, true, "only its variable closes it")
    }
  })

  test("CS-39: home and projects are the end of it, though a session work in a system folder and a yes for it stand in the file", async () => {
    const beyond = ["/etc", "/", p.root, p.home]
    p.worked.push(...beyond)
    for (const yeses of [[], beyond]) {
      p.settings.allowedFolders = yeses
      for (const target of ["/etc/hostname", "/etc", "/", "/usr/bin/env", p.root, p.home])
        for (const use of ["download", "list", "session_folder", "view", "web"] as const) assert.deepEqual(await j.verdict(target, use), { open: false, why: "out_of_reach" }, `${target} ${use}`)
      for (const target of ["/etc/hostname", "/etc", "/", p.root, p.home]) assert.deepEqual(await j.folderToAllow(target), { open: false, why: "out_of_reach" }, target)
    }
    p.settings.allowedFolders = []
    p.worked.length = 0
  })

  test("CS-39, DECISIONS 9: a folder beside the projects opens by its own yes: it alone, at once, and until the yes is taken back", async () => {
    const at = (rel: string): string => path.join(p.home, rel)
    for (const f of ["songs/spring/a.md", "songs/b.md", "songs/.env", "letters/c.md", "loose.txt"]) {
      await fsp.mkdir(path.dirname(at(f)), { recursive: true })
      await fsp.writeFile(at(f), "x")
    }
    await fsp.symlink(at("songs"), path.join(p.projects, "songbook"))
    const why = async (f: string) => {
      const v = await j.verdict(at(f), "view")
      return v.open ? "open" : v.why
    }
    // A session at work there opens nothing.
    p.worked.push(at("songs"), p.home)
    assert.deepEqual([await why("songs/b.md"), await why("letters/c.md"), await why("loose.txt")], ["ask_first", "ask_first", "out_of_reach"])
    // The question is about what a person knows the place by, where it really is.
    assert.deepEqual(await j.folderToAllow(at("songs/spring/a.md")), { folder: at("songs"), already: false })
    assert.deepEqual(await j.folderToAllow(path.join(p.projects, "songbook/spring")), { folder: at("songs"), already: false })
    assert.deepEqual(await j.folderToAllow(at("letters/c.md")), { folder: at("letters"), already: false })
    assert.deepEqual(await j.folderToAllow(at("letters/lost.md")), { open: false, why: "gone" })
    assert.deepEqual(await j.folderToAllow(at("songs/.env")), { open: false, why: "telling_name" })
    p.settings.allowedFolders = [at("songs")]
    assert.deepEqual([await why("songs/spring/a.md"), await why("songs/.env"), await why("letters/c.md")], ["open", "telling_name", "ask_first"])
    assert.deepEqual(await j.folderToAllow(at("songs/spring")), { folder: at("songs"), already: true })
    assert.deepEqual([j.rootOf(at("songs/spring"), "list"), j.rootOf(at("songs/spring"), "chooser")], [at("songs"), p.home])
    p.settings.allowedFolders = []
    assert.equal(await why("songs/b.md"), "ask_first")
    p.worked.length = 0
  })

  test("DECISIONS 9: a session may start in any folder under home, which shows nothing of what lies there; home itself never", async () => {
    const lab = path.join(p.home, "lab")
    await fsp.mkdir(lab, { recursive: true })
    assert.deepEqual([(await j.verdict(lab, "session_folder")).open, (await j.verdict(lab, "chooser")).open, (await j.verdict(lab, "list")).open], [true, true, false])
    assert.deepEqual([(await j.verdict(p.home, "session_folder")).open, (await j.verdict(p.home, "chooser")).open], [false, true])
  })

  test("CS-41: links are judged where they lead — in, out, to a closed place, and through ..", async () => {
    const proj = path.join(p.projects, "links")
    await fsp.mkdir(path.join(proj, "src"), { recursive: true })
    await fsp.writeFile(path.join(proj, "src", "main.ts"), "x")
    await fsp.mkdir(path.join(p.home, ".ssh"), { recursive: true })
    await fsp.writeFile(path.join(p.home, ".ssh", "config"), "Host graftshed\n  User pomona\n")
    await fsp.symlink(path.join(proj, "src", "main.ts"), path.join(proj, "in-link"))
    await fsp.symlink("/etc/hostname", path.join(proj, "out-link"))
    await fsp.symlink(path.join(p.home, ".GnuPG"), path.join(proj, "seals"))
    await fsp.symlink(path.join(p.home, ".ssh"), path.join(proj, "ssh-real"))
    await fsp.symlink("loop-b", path.join(proj, "loop-a"))
    await fsp.symlink("loop-a", path.join(proj, "loop-b"))
    const inV = await j.verdict(path.join(proj, "in-link"), "view")
    assert.deepEqual(inV, { open: true, real: path.join(proj, "src", "main.ts") })
    const outV = await j.verdict(path.join(proj, "out-link"), "view")
    assert.equal(outV.open, false)
    if (!outV.open) assert.equal(outV.why, "out_of_reach")
    const sshV = await j.verdict(path.join(proj, "ssh-real", "config"), "view")
    assert.equal(sshV.open, false)
    if (!sshV.open) assert.equal(sshV.why, "private_place")
    // A harmless name that leads to a closed place, in capitals or not.
    const capV = await j.verdict(path.join(proj, "seals"), "list")
    assert.equal(capV.open, false)
    const dotdot = await j.verdict(path.join(proj, "src", "..", "..", "..", ".ssh", "config"), "view")
    assert.equal(dotdot.open, false)
    if (!dotdot.open) assert.equal(dotdot.why, "private_place")
    const escape = await j.verdict(path.join(proj, "..", "..", "..", "..", "etc", "hostname"), "view")
    assert.equal(escape.open, false)
    const loop = await j.verdict(path.join(proj, "loop-a"), "view")
    assert.equal(loop.open, false)
  })

  test("CS-41: whoever puts a link in a file's place between the look and the opening gets a refusal, and nothing of what the link leads to", async () => {
    const proj = path.join(p.projects, "swap")
    await fsp.mkdir(proj, { recursive: true })
    const f = path.join(proj, "notes.txt")
    await fsp.writeFile(f, "plain")
    await fsp.mkdir(path.join(p.home, ".aws"), { recursive: true })
    await fsp.writeFile(path.join(p.home, ".aws", "credentials"), "AKIA")
    const swapping = p.judge({
      between: async (real) => {
        if (real === f) {
          await fsp.rm(f)
          await fsp.symlink(path.join(p.home, ".aws", "credentials"), f)
        }
      },
    })
    const o = await swapping.openJudged(f, "view", "file")
    assert.equal(o.ok, false)
    if (!o.ok) assert.equal(o.why, "swapped")
    // A folder on the way swapped for a link: the handle's real place differs, so it is refused too.
    const d = path.join(proj, "folder")
    await fsp.mkdir(d)
    await fsp.writeFile(path.join(d, "a.txt"), "a")
    const swapDir = p.judge({
      between: async (real) => {
        if (real === path.join(d, "a.txt")) {
          await fsp.rename(d, d + "-old")
          await fsp.symlink(path.join(p.home, ".aws"), d)
          await fsp.writeFile(path.join(p.home, ".aws", "a.txt"), "secret")
        }
      },
    })
    const o2 = await swapDir.openJudged(path.join(d, "a.txt"), "view", "file")
    assert.equal(o2.ok, false)
    if (!o2.ok) assert.equal(o2.why, "swapped")
  })

  test("CS-45: folders without permission answer no_permission; missing ones gone; a folder for a file is_folder", { skip: process.getuid?.() === 0 }, async () => {
    const proj = path.join(p.projects, "perm")
    await fsp.mkdir(path.join(proj, "closed"), { recursive: true })
    await fsp.writeFile(path.join(proj, "closed", "x.txt"), "x")
    await fsp.writeFile(path.join(proj, "unreadable.txt"), "x")
    await fsp.chmod(path.join(proj, "unreadable.txt"), 0o000)
    await fsp.chmod(path.join(proj, "closed"), 0o000)
    try {
      const v = await j.verdict(path.join(proj, "closed", "x.txt"), "view")
      assert.deepEqual(v, { open: false, why: "no_permission" })
      const o = await j.openJudged(path.join(proj, "unreadable.txt"), "view", "file")
      assert.equal(o.ok, false)
      if (!o.ok) assert.equal(o.why, "no_permission")
    } finally {
      await fsp.chmod(path.join(proj, "closed"), 0o755)
      await fsp.chmod(path.join(proj, "unreadable.txt"), 0o644)
    }
    assert.deepEqual(await j.verdict(path.join(proj, "nothing.txt"), "view"), { open: false, why: "gone" })
    assert.deepEqual(await j.verdict(path.join(proj, "unreadable.txt", "below"), "view"), { open: false, why: "gone" })
    const asFile = await j.openJudged(proj, "view", "file")
    assert.equal(asFile.ok, false)
    if (!asFile.ok) assert.equal(asFile.why, "is_folder")
    const asDir = await j.openJudged(path.join(proj, "unreadable.txt"), "list", "folder")
    assert.equal(asDir.ok, false)
    if (!asDir.ok) assert.equal(asDir.why, "not_folder")
  })

  test("Nebrio's and the agents' own folders are private; an attachment's data is the one way in", async () => {
    await fsp.mkdir(path.join(p.home, ".claude", "plans"), { recursive: true })
    await fsp.writeFile(path.join(p.home, ".claude", "plans", "p.md"), "# plan")
    await fsp.writeFile(path.join(p.home, ".claude.json"), "{}")
    p.settings.allowedFolders = [p.home, path.join(p.home, ".local"), path.join(p.home, ".ssh")]
    for (const f of [path.join(p.home, ".claude", "plans", "p.md"), path.join(p.home, ".claude.json"), path.join(p.state, "settings.json")]) {
      const v = await j.verdict(f, "view")
      assert.equal(v.open, false, f)
      if (!v.open) assert.equal(v.why, "private_place")
    }
    const att = path.join(p.state, "attachments", "up-1")
    await fsp.mkdir(att, { recursive: true })
    await fsp.writeFile(path.join(att, "data"), "bytes")
    await fsp.writeFile(path.join(att, "meta.json"), "{}")
    assert.equal((await j.verdict(path.join(att, "data"), "view")).open, true)
    assert.equal((await j.verdict(path.join(att, "data"), "download")).open, true)
    assert.equal((await j.verdict(path.join(att, "meta.json"), "view")).open, false)
    assert.equal((await j.verdict(att, "list")).open, false)
    assert.equal(j.attachmentPath(path.join(p.state, "attachments", "gone-id", "data")), true)
    p.settings.allowedFolders = []
  })

  test("CS-44: the projects folder can't be home or hold Nebrio's or an agent's files", () => {
    assert.equal(j.projectsProblem(p.home), "home")
    assert.equal(j.projectsProblem(path.dirname(p.home)), "home")
    assert.equal(j.projectsProblem(path.join(p.home, ".ssh")), "private")
    assert.equal(j.projectsProblem(path.join(p.home, ".local")), "holds_private")
    assert.equal(j.projectsProblem("code"), "not_absolute")
    assert.equal(j.projectsProblem(p.projects), null)
    // A refused projects folder opens nothing beyond home's own rules.
    const bad = { projectsFolder: p.home, allowedFolders: [] as string[] }
    const j2 = new Judge({ home: p.home, settings: () => bad, workedIn: () => [], privatePlaces: [] })
    return j2.verdict(path.join(p.projects), "list").then((v) => assert.equal(v.open, false))
  })

  test("the same answer whoever asks: the judge takes no device", async () => {
    const f = path.join(p.projects, "same.txt")
    await fsp.writeFile(f, "x")
    const a = await j.verdict(f, "view")
    const b = await j.verdict(f, "view")
    assert.deepEqual(a, b)
    assert.equal(j.verdict.length, 2)
  })

  test("folderAccess: open, ask_first, closed — without touching the disk beyond lstat", () => {
    p.settings.allowedFolders = []
    assert.equal(j.folderAccess(p.projects), "open")
    p.worked.push(path.join(p.home, "notes"))
    assert.equal(j.folderAccess(path.join(p.home, "notes")), "ask_first")
    p.worked.pop()
    assert.equal(j.folderAccess("/etc"), "closed")
    assert.equal(j.folderAccess(path.join(p.home, ".ssh")), "closed")
  })
})

describe("CS-48: a Mac's protected places", () => {
  let p: Place
  before(async () => {
    p = await place()
  })
  after(async () => {
    await removeScratch(p.root)
  })

  /** A disk that counts every touch of `Documents` and hangs or refuses there, as macOS does while asking. */
  function macFs(mode: "eperm" | "hang" | "ok"): { fs: Fsx; touches: () => number; release: () => void } {
    let touches = 0
    const waiting: (() => void)[] = []
    const prot = (q: string) => q === path.join(p.home, "Documents") || q.startsWith(path.join(p.home, "Documents") + "/")
    const gate = async <T>(q: string, real: () => Promise<T>): Promise<T> => {
      if (!prot(q)) return real()
      touches++
      if (mode === "eperm") throw Object.assign(new Error("EPERM"), { code: "EPERM" })
      if (mode === "hang") await new Promise<void>((r) => waiting.push(r))
      return real()
    }
    const f: Fsx = {
      lstat: (q: string) => gate(q, () => realFs.lstat(q)),
      readlink: (q) => gate(q, () => realFs.readlink(q)),
      open: (q, fl) => gate(q, () => realFs.open(q, fl)),
      readdir: (q) => gate(q, () => realFs.readdir(q)),
      mkdir: (q, o) => gate(q, () => realFs.mkdir(q, o)),
      mayRead: (q) => gate(q, () => realFs.mayRead(q)),
    }
    return { fs: f, touches: () => touches, release: () => waiting.splice(0).forEach((r) => r()) }
  }

  test("CS-48: judging a protected folder never touches it", async () => {
    await fsp.mkdir(path.join(p.home, "Documents", "thesis"), { recursive: true })
    const m = macFs("hang")
    const j = p.judge({ platform: "darwin", fs: m.fs, touchLimitMs: 50 })
    p.settings.allowedFolders = [path.join(p.home, "Documents")]
    p.worked.push(path.join(p.home, "Documents", "thesis"))
    assert.equal(j.folderAccess(path.join(p.home, "Documents", "thesis")), "open")
    const r = await j.resolve(path.join(p.home, "Documents", "thesis"), false)
    assert.equal(r.kind, "protected")
    assert.equal(m.touches(), 0)
    // Opening it (the person asked) touches it; the computer asks; after the limit the answer says so.
    const v = await j.verdict(path.join(p.home, "Documents", "thesis"), "list")
    assert.deepEqual(v, { open: false, why: "mac_switch_off", allowIn: "files_and_folders" })
    assert.equal(m.touches(), 1)
    assert.equal(j.computerAsking(), path.join(p.home, "Documents"))
    m.release()
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(j.computerAsking(), undefined)
    p.worked.pop()
    p.settings.allowedFolders = []
  })

  test("CS-48: refused by the computer answers mac_switch_off with where to allow it", async () => {
    await fsp.mkdir(path.join(p.home, "Documents"), { recursive: true })
    const m = macFs("eperm")
    const j = p.judge({ platform: "darwin", fs: m.fs })
    p.settings.allowedFolders = [path.join(p.home, "Documents")]
    const o = await j.openJudged(path.join(p.home, "Documents"), "list", "folder")
    assert.equal(o.ok, false)
    if (!o.ok) {
      assert.equal(o.why, "mac_switch_off")
      assert.equal(o.allowIn, "files_and_folders")
    }
    p.settings.allowedFolders = []
  })

  test("on a Mac allowed places compare without case, as its disk does", async () => {
    const j = p.judge({ platform: "darwin" })
    const v = await j.verdict(p.projects.toUpperCase().replace(p.root.toUpperCase(), p.root), "list")
    // The upper-cased path doesn't exist on this Linux disk: the comparison is what matters, so judge the real one.
    assert.equal(v.open, false)
    assert.equal(j.judgeReal(path.join(path.dirname(p.projects), "CODE", "x"), "view").open, true)
  })
})

test("realFs is the node disk", () => {
  assert.equal(typeof realFs.lstat, "function")
  assert.ok(fs.existsSync(path.dirname(new URL(import.meta.url).pathname)))
})
