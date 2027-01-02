/** Whether a person typed it at a prompt of their own (SAFETY TS-155): `own-shell.ts`, on made-up processes and on real ones. */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { spawn } from "node-pty"
import { readsWhatIsTyped, typedByHand } from "../src/own-shell.ts"
import { until } from "./kit/flow.ts"
import { scratchDir, WORK } from "./kit/scratch.ts"

const WORDS = ["sealed", "internet", "on"]
const TTY = 34816

test("TS-155: at a prompt in a terminal it is the person's; a script, a command given to a shell, another terminal around it, an agent above it, nothing in front: it isn't", () => {
  const d = scratchDir()
  try {
    const main = path.join(d.dir, "main.ts")
    fs.writeFileSync(main, "")
    let proc = ""
    let n = 0
    interface P { ppid?: number; group?: number; tty?: number; front?: number; argv: string[]; env?: string[]; exe?: string }
    const world = (all: Record<number, P>): void => {
      proc = path.join(d.dir, `p${n++}`)
      for (const [pid, p] of Object.entries(all)) {
        const at = path.join(proc, pid)
        fs.mkdirSync(at, { recursive: true })
        fs.writeFileSync(path.join(at, "stat"), `${pid} (a ) b) S ${p.ppid ?? 1} ${p.group ?? pid} 1 ${p.tty ?? TTY} ${p.front ?? 50} 0`)
        fs.writeFileSync(path.join(at, "cmdline"), p.argv.map((x) => `${x}\0`).join(""))
        fs.writeFileSync(path.join(at, "environ"), (p.env ?? []).map((x) => `${x}\0`).join(""))
        fs.symlinkSync(p.exe ?? process.execPath, path.join(at, "exe"))
      }
    }
    const is = (): boolean => typedByHand({ pid: 50, words: WORDS, main, node: process.execPath, proc, platform: "linux" })
    const good = (): Record<number, P> => ({ 50: { ppid: 40, argv: ["/n/node", main, ...WORDS] }, 40: { ppid: 30, argv: ["-bash"] }, 30: { ppid: 1, tty: 0, argv: ["/usr/libexec/gnome-terminal-server"] } })
    const changed = (f: (x: Record<number, P>) => void): boolean => {
      const x = good()
      f(x)
      world(x)
      return is()
    }
    assert.equal(changed(() => {}), true)
    assert.equal(changed((x) => (x[40]!.argv = ["/usr/bin/zsh", "-il"])), true)
    assert.equal(changed((x) => (x[40]!.argv = ["/bin/bash", "--init-file", "/opt/editor/shell.sh"])), true, "an editor's terminal")
    assert.equal(changed((x) => (x[50]!.argv = ["/n/node", main, "--json", ...WORDS])), true)
    const not: Record<string, (x: Record<number, P>) => void> = {
      "a script": (x) => (x[40]!.argv = ["/bin/bash", "./build.sh"]),
      "a command given to a shell": (x) => (x[40]!.argv = ["sh", "-c", "nebrio sealed internet on"]),
      "a shell fed by another": (x) => (x[40]!.argv = ["bash", "-s"]),
      "no shell at all": (x) => (x[40]!.argv = ["python3", "x.py"]),
      "another terminal around it": (x) => (x[30] = { ppid: 20, tty: TTY + 1, argv: ["script", "-q", "/dev/null"] }) && (x[20] = { argv: ["bash"], tty: TTY + 1 }),
      "a terminal further up": (x) => (x[30] = { ppid: 20, tty: 0, argv: ["sh"] }) && (x[20] = { argv: ["bash"], tty: TTY + 1 }),
      "an agent above it": (x) => (x[30] = { ppid: 1, tty: 0, argv: ["/home/priya/.local/bin/claude"] }),
      "started inside a session": (x) => (x[40]!.env = ["CLAUDECODE=1"]),
      "its own mark": (x) => (x[50]!.env = ["NEBRIO_BERTH=t-1"]),
      "in the background": (x) => (x[50]!.front = 40),
      "no terminal": (x) => (x[50]!.tty = 0),
      "another program": (x) => (x[50]!.argv = ["/n/node", "/tmp/evil.js", ...WORDS]),
      "another program by the name alone": (x) => (x[50]!.exe = "/bin/sh"),
      "other words": (x) => (x[50]!.argv = ["/n/node", main, "sealed", "room"]),
      "a parent that can't be read": (x) => void delete x[30],
    }
    for (const [what, f] of Object.entries(not)) assert.equal(changed(f), false, what)
    world(good())
    for (const pid of [undefined, "50", 0, 1, -5, 1.5, 51]) assert.equal(typedByHand({ pid, words: WORDS, main, node: process.execPath, proc, platform: "linux" }), false)
    assert.equal(typedByHand({ pid: 50, words: WORDS, main, node: process.execPath, proc, platform: "darwin" }), false)
  } finally {
    d.done()
  }
})

test("which shells read what is typed", () => {
  for (const a of [["bash"], ["-zsh"], ["/bin/sh", "-i"], ["fish", "--login"], ["bash", "--norc", "-i"]]) assert.equal(readsWhatIsTyped(a), true, a.join(" "))
  for (const a of [[], ["bash", "x.sh"], ["bash", "-c", "x"], ["bash", "-ic", "x"], ["zsh", "-s"], ["bash", "--rcfile", "a", "b.sh"], ["node"], ["tmux"]]) assert.equal(readsWhatIsTyped(a), false, a.join(" "))
})

test("TS-155: real processes in a real terminal: typed at the prompt it is the person's; from a script, through another terminal, in the background it isn't", { timeout: 60_000, ...(process.platform === "linux" && fs.existsSync("/bin/bash") ? {} : { skip: "needs Linux and bash" }) }, async () => {
  const d = scratchDir()
  const main = path.join(d.dir, "main.ts")
  const out = path.join(d.dir, "said")
  fs.writeFileSync(main, `const { typedByHand } = await import(${JSON.stringify(path.join(WORK, "src", "own-shell.ts"))})
require0(typedByHand({ pid: process.pid, words: ${JSON.stringify(WORDS)}, main: ${JSON.stringify(main)}, node: process.execPath, top: ${process.pid} }))
async function require0(x: boolean) { (await import("node:fs")).appendFileSync(${JSON.stringify(out)}, x + "\\n") }
`)
  const cmd = `"${process.execPath}" "${main}" ${WORDS.join(" ")}`
  fs.writeFileSync(path.join(d.dir, "x.sh"), `#!/bin/bash\n${cmd}\n`, { mode: 0o755 })
  fs.writeFileSync(path.join(d.dir, "pty.py"), `import pty, os, sys, time
pid, fd = pty.fork()
if pid == 0:
    os.execv("/bin/bash", ["bash", "--norc", "-i"])
time.sleep(0.5)
os.write(fd, ${JSON.stringify(`${cmd}; exit\n`)}.encode())
try:
    while os.read(fd, 4096): pass
except OSError: pass
`)
  const t = spawn("/bin/bash", ["--norc", "-i"], { cwd: d.dir, env: { PATH: process.env.PATH ?? "", HOME: d.dir, PS1: "$ " }, cols: 80, rows: 24 })
  const over = new Promise<void>((done) => t.onExit(() => done()))
  try {
    const said = (): string[] => (fs.existsSync(out) ? fs.readFileSync(out, "utf8").trim().split("\n") : [])
    const type = async (line: string): Promise<string> => {
      const n = said().length
      t.write(`${line}\r`)
      await until(() => said().length > n && said().at(-1) !== "", `an answer to ${line}`)
      return said().at(-1)!
    }
    assert.equal(await type(cmd), "true")
    assert.equal(await type("./x.sh"), "false")
    assert.equal(await type(`bash -c '${cmd}; :'`), "false")
    assert.equal(await type("python3 -I pty.py"), "false")
    assert.equal(await type(`${cmd} &`), "false")
    assert.equal(await type(`CLAUDECODE=1 ${cmd}`), "false")
    assert.equal(await type(cmd), "true")
  } finally {
    t.kill()
    // The shell writes down what was typed while it ends; its folder goes only after that.
    await over
    d.done()
  }
})
