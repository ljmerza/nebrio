import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { join } from "node:path"
import { test } from "node:test"
import { World, type Shell } from "./world.ts"

const names = ["install-host.sh", "install-desktop.sh"] as const

/** The uninstaller as the desktop installer writes it out. */
const uninstaller = (text: string): string => /<<'NEBRIO_END_OF_FILE'\n([\s\S]*?)NEBRIO_END_OF_FILE\n/.exec(text)?.[1] ?? ""

for (const name of [...names, "uninstall-desktop.sh"] as const) {
  // Some 45,000 beginnings, each tried in a process of its own that one shell forks: about half a millisecond each.
  test(`TS-123: ${name}, cut after every byte, runs nothing`, { timeout: 600_000 }, async (t) => {
    const world = new World(t)
    world.release({ desktop: true })
    const scripts = world.scripts()
    const text = name === "uninstall-desktop.sh" ? uninstaller(scripts["install-desktop.sh"]) : scripts[name]
    world.put("cut.sh", text, world.root)
    const before = world.picture()
    // A beginning that ran would leave a mark: nothing is done without asking `uname` or writing. Whether a shell takes
    // it for whole is looked at besides, by the code: a beginning of comments alone is whole and does nothing.
    const driver = `
      LC_ALL=C
      whole=$(/usr/bin/cat "$1"; echo x); whole=\${whole%x}
      whole=\${whole%?}
      cut=\${whole%?}
      taken=0 tried=0
      while [ -n "$cut" ]; do
        (eval "$cut") >/dev/null 2>&1 </dev/null && taken=$((taken + 1))
        tried=$((tried + 1))
        cut=\${cut%?}
      done
      echo "$tried $taken"`
    const child = spawn("/usr/bin/dash", ["-c", driver, "sh", join(world.root, "cut.sh")], { env: world.env, cwd: join(world.root, "work"), detached: true, stdio: ["ignore", "pipe", "inherit"] })
    let out = ""
    for await (const piece of child.stdout.setEncoding("utf8")) out += piece as string
    const [tried = 0, taken = 0] = out.trim().split(" ").map(Number)
    const bytes = Buffer.byteLength(text)
    assert.equal(tried, bytes - 2, "every beginning was tried: all but the last line end and the last sign")
    // Whole are only the beginnings within the comments above the brace.
    assert.ok(taken <= text.indexOf("\n{\n") + 1, `${taken} beginnings were taken for whole`)
    assert.deepEqual(world.marks, [])
    assert.deepEqual(world.asked, [])
    assert.deepEqual(world.picture(), before)
  })
}

for (const shell of ["dash", "bash", "busybox"] satisfies Shell[]) {
  test(`TS-123: cut within its last line and coming through a pipe, ${shell} does nothing`, { timeout: 180_000 }, async (t) => {
    const world = new World(t)
    world.release({ desktop: true })
    const before = world.picture()
    for (const name of names) {
      const text = world.scripts()[name]
      const last = text.lastIndexOf("\nmain ")
      for (let end = last; end < text.length - 2; end++) {
        const result = await world.runText(text.slice(0, end + 1), ["--yes"], shell)
        assert.notEqual(result.code, 0)
        assert.equal(result.out, "")
      }
      assert.deepEqual(world.marks, [])
    }
    assert.deepEqual(world.picture(), before)
  })
}

test("TS-123: the last line is the only one that begins anything", async (t) => {
  const world = new World(t)
  for (const name of names) {
    const text = world.scripts()[name]
    assert.ok(text.endsWith('\nmain "$@"; }\n'))
    // With another last line the whole of it is read and nothing happens.
    const result = await world.runText(text.replace(/main "\$@"; }\n$/, ":; }\n"))
    assert.deepEqual([result.code, result.all, world.marks], [0, "", []])
  }
})
