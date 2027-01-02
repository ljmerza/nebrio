/** The counter beside a session, as the programs they are (DESIGN §10.33; SAFETY TS-152, TS-158): what it counts, and what a session could make to fool or hang it. */
import { test } from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { randomBytes } from "node:crypto"
import { spawn, spawnSync } from "node:child_process"
import { once } from "node:events"
import type { TestContext } from "node:test"
import { askCounter, OwnCount, readCount, type Count } from "../src/own-count.ts"
import { SCRATCH, WORK } from "./helpers/work.ts"

const MB = 1024 * 1024
const PROGRAM = path.join(WORK, "src", "door", "count.py")
const SHELL = fs.readFileSync(path.join(WORK, "src", "door", "count.sh"), "utf8")

/** A run's folder with what is counted in it. */
function place(t: TestContext, ...folders: string[]): string {
  const d = path.join(SCRATCH, `count-${randomBytes(4).toString("hex")}`)
  for (const n of ["count", ...folders]) fs.mkdirSync(path.join(d, n), { recursive: true })
  t.after(() => {
    spawnSync("chmod", ["-R", "u+rwx", d])
    spawnSync("rm", ["-rf", d])
  })
  return d
}
let n = 0
function answer(d: string, places: string[], most = 0): ReturnType<typeof readCount> {
  const r = spawnSync("python3", ["-I", "-S", PROGRAM, path.join(d, "count"), String(++n), String(most), ...places], { encoding: "utf8" })
  assert.equal(r.status, 0, r.stderr)
  const c = readCount(d)
  assert.equal(c?.n, n)
  return c
}
function count(d: string, places: string[], most = 0): Count {
  const c = answer(d, places, most)
  assert.ok(c && !("cannot" in c), JSON.stringify(c))
  return c
}
const python = (code: string, ...args: string[]): void => {
  const r = spawnSync("python3", ["-c", code, ...args], { encoding: "utf8" })
  assert.equal(r.status, 0, r.stderr)
}
const near = (bytes: number, mb: number): void => assert.ok(bytes >= mb * MB && bytes < (mb + 1) * MB, `${bytes} isn't ${mb} MB`)

test("it counts what is shut, hidden deep or named by no word, and each place by itself", (t) => {
  const d = place(t, "own/a/b", "stores", "copy")
  fs.writeFileSync(path.join(d, "own/a/b/x"), Buffer.alloc(3 * MB, 1))
  fs.writeFileSync(Buffer.concat([Buffer.from(path.join(d, "own/")), Buffer.from([0xff, 0x0a])]), Buffer.alloc(MB, 1))
  fs.writeFileSync(path.join(d, "stores/y"), Buffer.alloc(2 * MB, 1))
  fs.writeFileSync(path.join(d, "copy/z"), Buffer.alloc(4 * MB, 1))
  fs.writeFileSync(path.join(d, "signin"), Buffer.alloc(2 * MB, 1))
  // As many folders in one another as no path can name.
  python("import os,sys\nos.chdir(sys.argv[1])\nfor i in range(60):\n  os.mkdir('d'*100); os.chdir('d'*100)\nopen('z','wb').write(b'1'*(5<<20))", path.join(d, "own"))
  const c = count(d, [`own=${d}/own`, `also=${d}/stores`, `work=0:${d}/copy`, `signin=${d}/signin`])
  near(c.own[0]![0], 9)
  assert.equal(c.own[0]![1], 1 + 2 + 1 + 1 + 60 + 1)
  near(c.also[0]![0], 2)
  near(c.work[0]![0], 4)
  assert.ok(c.signin >= 2 * MB && c.room!.bytes > 0 && c.room!.total > c.room!.bytes && c.memory!.total > c.memory!.free)
})

test("a file with holes counts what it takes, one with several names once wherever they are, a link nothing of what it leads to", (t) => {
  const d = place(t, "own", "copy", "elsewhere")
  python("import sys\nf=open(sys.argv[1],'wb'); f.truncate(1<<40); f.write(b'1'*(1<<20))", path.join(d, "own/holes"))
  fs.writeFileSync(path.join(d, "copy/one"), Buffer.alloc(3 * MB, 1))
  for (const to of ["copy/two", "own/three", "copy/four"]) fs.linkSync(path.join(d, "copy/one"), path.join(d, to))
  fs.writeFileSync(path.join(d, "elsewhere/big"), Buffer.alloc(20 * MB, 1))
  fs.symlinkSync(path.join(d, "elsewhere"), path.join(d, "copy/away"))
  fs.symlinkSync("..", path.join(d, "copy/round"))
  const c = count(d, [`own=${d}/own`, `work=0:${d}/copy`])
  near(c.own[0]![0] + c.work[0]![0], 4)
  assert.equal(c.own[0]![1] + c.work[0]![1], 2 + 2 + 2, "the two folders, the two files, the two links")
})

test("what stands in its way doesn't hang it: pipes, sockets, folders many thousands deep, more files than it may have", { timeout: 60_000 }, (t) => {
  const d = place(t, "own", "deep")
  python("import os,socket,sys\nos.chdir(sys.argv[1])\nos.mkfifo('pipe')\ns=socket.socket(socket.AF_UNIX); s.bind('sock')\nfor i in range(3000): open(f'f{i}','w').close()", path.join(d, "own"))
  python("import os,sys\nos.chdir(sys.argv[1])\nfor i in range(900):\n  os.mkdir('d'); os.chdir('d')\nopen('z','wb').write(b'1'*(5<<20))", path.join(d, "deep"))
  const c = count(d, [`own=${d}/own`, `also=${d}/deep`])
  assert.equal(c.own[0]![1], 3003)
  near(c.also[0]![0] - 901 * 4096, 5)
  const capped = count(d, [`own=${d}/own`, `also=${d}/deep`], 1000)
  assert.equal(capped.capped, true)
  assert.equal(count(d, [`own=${d}/own`], 3003).capped, false, "exactly as many as it may have")
})

test("what can't be counted is said as that, never as little: a place that is gone, one deeper than it can hold open, one it mayn't see", { timeout: 60_000 }, (t) => {
  const d = place(t, "own", "deep")
  assert.ok("cannot" in answer(d, [`own=${d}/own`, `also=${d}/gone`])!)
  assert.ok("cannot" in answer(d, [`own=${d}/own`, `open=${d}/nowhere`])!, "nor can it see what is held open")
  // Deeper than the descriptors this shell is given.
  python("import os,sys\nos.chdir(sys.argv[1])\nfor i in range(400):\n  os.mkdir('d'); os.chdir('d')", path.join(d, "deep"))
  const r = spawnSync("sh", ["-c", 'ulimit -n 200; exec python3 -I -S "$@"', "sh", PROGRAM, path.join(d, "count"), String(++n), "0", `own=${d}/deep`], { encoding: "utf8" })
  assert.equal(r.status, 0, r.stderr)
  assert.ok("cannot" in readCount(d)!)
  if (process.getuid!() !== 0) {
    fs.mkdirSync(path.join(d, "own/shut"), { mode: 0 })
    assert.ok("cannot" in answer(d, [`own=${d}/own`])!)
  }
})

test("it names the folders that hold the most, by place; in a folder that was there before only what is new", (t) => {
  const d = place(t, "copy/build/recordings/a", "copy/node_modules", "folder/old", "folder/new")
  fs.writeFileSync(path.join(d, "copy/build/recordings/a/x"), Buffer.alloc(6 * MB, 1))
  fs.writeFileSync(path.join(d, "copy/node_modules/y"), Buffer.alloc(2 * MB, 1))
  fs.writeFileSync(path.join(d, "folder/old/z"), Buffer.alloc(9 * MB, 1))
  spawnSync("sleep", ["0.05"])
  const since = Date.now()
  spawnSync("sleep", ["0.05"])
  fs.writeFileSync(path.join(d, "folder/new/w"), Buffer.alloc(3 * MB, 1))
  const { most, work } = count(d, [`work=0:${d}/copy`, `work=${since}:${d}/folder`])
  assert.deepEqual(most.filter((m) => m[1] === "work0").slice(0, 2).map((m) => m[2]), ["", "build"])
  const its = (where: string): number => most.find((m) => m[1] === "work1" && m[2] === where)?.[0] ?? 0
  near(its("new"), 3)
  assert.equal(its("old"), 0)
  near(work[1]![0], 12)
})

test("a file that was deleted while a program holds it open counts as written, once, whoever holds it: a program, a thread with files of its own, or two; no longer than it is held, and nothing on another disk", { timeout: 60_000 }, async (t) => {
  const d = place(t, "own", "proc")
  // Three files that have no name any more: one shared with a child, one never named, one that only a thread of its own files has. Beside them one that still has its name, and what lies in memory.
  const holds = `
import ctypes, os, signal, sys, threading
own = sys.argv[1]
def gone(name, mb):
    f = os.open(own + "/" + name, os.O_RDWR | os.O_CREAT, 0o600)
    os.write(f, b"1" * (mb << 20)); os.fsync(f); os.unlink(own + "/" + name)
    return f
a = gone("a", 3)
b = os.open(own, os.O_TMPFILE | os.O_RDWR, 0o600); os.write(b, b"1" * (2 << 20)); os.fsync(b)
named = os.open(own + "/named", os.O_RDWR | os.O_CREAT, 0o600); os.write(named, b"1" * (1 << 20)); os.fsync(named)
m = os.memfd_create("memory"); os.write(m, b"1" * (9 << 20))
child = os.fork()
if child == 0:
    # Goes with its parent, whatever becomes of that.
    ctypes.CDLL(None).prctl(1, 9); os.close(0); signal.pause()
ready = threading.Event()
def alone():
    assert ctypes.CDLL(None, use_errno=True).unshare(0x400) == 0
    gone("c", 4); ready.set(); threading.Event().wait()
threading.Thread(target=alone, daemon=True).start(); ready.wait()
print(child, flush=True); sys.stdin.readline()
os.kill(child, 9); os.waitpid(child, 0); os._exit(0)
`
  const p = spawn("python3", ["-c", holds, path.join(d, "own")], { stdio: ["pipe", "pipe", "inherit"] })
  t.after(() => p.kill("SIGKILL"))
  const child = String((await once(p.stdout, "data"))[0]).trim()
  for (const pid of [String(p.pid), child, "999999999"]) fs.symlinkSync(`/proc/${pid}`, path.join(d, "proc", pid))
  const places = [`own=${d}/own`, `open=${d}/proc`]
  const held = count(d, places)
  near(held.held[0], 9)
  assert.equal(held.held[1], 3)
  near(held.own[0]![0], 1)
  const ended = once(p, "exit")
  p.stdin.end("\n")
  await ended
  assert.deepEqual(count(d, places).held, [0, 0])
})

test("the shell beside a session counts once for each time it is asked, and nothing runs in between", { timeout: 60_000 }, async (t) => {
  const d = place(t, "own")
  assert.equal(askCounter(d, 1, 0), false, "nobody is there yet")
  const p = spawn("sh", ["-c", SHELL, "sh", fs.readFileSync(PROGRAM, "utf8"), path.join(d, "count"), `own=${d}/own`], { stdio: "ignore" })
  t.after(() => p.kill("SIGKILL"))
  const own = new OwnCount(d, askCounter)
  const rested = { away: false, stillMs: 3000, most: 0 }
  while (!fs.existsSync(path.join(d, "count/ask"))) await new Promise((r) => setTimeout(r, 10))
  const asked = async (): Promise<Count> => {
    own.ask(performance.now(), 0)
    for (;;) {
      const got = own.look(performance.now(), rested)
      if ("count" in got) return got.count
      assert.ok(got.stillMs < 20_000, "no answer")
      await new Promise((r) => setTimeout(r, 20))
    }
  }
  const first = await asked()
  fs.writeFileSync(path.join(d, "own/x"), Buffer.alloc(3 * MB, 1))
  const second = await asked()
  near(second.own[0]![0] - first.own[0]![0], 3)
  // At rest it is a shell and no more.
  const kids = (): string => fs.readFileSync(`/proc/${p.pid}/task/${p.pid}/children`, "utf8").trim()
  // The answer is there a moment before the program that wrote it is gone.
  while (kids() !== "") await new Promise((r) => setTimeout(r, 10))
  const rss = Number(/VmRSS:\s+(\d+)/.exec(fs.readFileSync(`/proc/${p.pid}/status`, "utf8"))![1])
  assert.ok(rss < 5 * 1024, `${rss} kB`)
  const gone = once(p, "exit")
  p.kill("SIGKILL")
  await gone
  assert.equal(askCounter(d, 9, 0), false, "a counter that died is known at once")
})

test("one that gives no sign is asked for anew once, and what isn't counted grows older; Docker away stops that, and a sign begins it again", (t) => {
  const d = place(t)
  const asked: number[] = []
  const own = new OwnCount(d, (_d, n) => asked.push(n) > 0)
  const o = { away: false, stillMs: 30_000, most: 5 }
  own.ask(0, 5)
  assert.deepEqual(own.look(9_000, o), { stillMs: 9_000, renew: false })
  assert.deepEqual(own.look(10_000, o), { stillMs: 10_000, renew: true })
  assert.deepEqual(own.look(11_000, o), { stillMs: 11_000, renew: false })
  own.look(20_000, o)
  assert.deepEqual(asked, [1, 2, 3], "the one that came in its place is asked too")
  assert.deepEqual(own.look(29_000, { ...o, away: true }), { stillMs: 0, renew: false })
  fs.writeFileSync(path.join(d, "count/going"), "1")
  assert.deepEqual(own.look(40_000, o), { stillMs: 0, renew: false })
  // One that couldn't be made doesn't count as an answer.
  fs.writeFileSync(path.join(d, "count/count"), JSON.stringify({ n: 3, cannot: "OSError" }))
  assert.equal((own.look(55_000, o) as { stillMs: number }).stillMs, 15_000)
})
