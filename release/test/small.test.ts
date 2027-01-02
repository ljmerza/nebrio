/** The parts by themselves: names, numbers, what refuses to run elsewhere, and the readers these tests lean on. */
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { APP_FILE_MOST, NOTES, SERVER_ARCHIVE_MOST } from "../../server/upkeep/src/numbers.ts"
import { MANIFEST_FILE, fileForPhone as servers, serverArchive as serversArchive } from "../../server/upkeep/src/names.ts"
import { versionCode as serversCode } from "../../server/upkeep/src/versions.ts"
import { isVersion, MANIFEST, olderNames, olderTakes, fileForPhone, releaseFiles, serverArchive, versionCode } from "../src/files.ts"
import * as own from "../src/numbers.ts"
import { readSettings } from "../src/settings.ts"
import { evaluate, type Known } from "./expressions.ts"
import { place, put, ROOT } from "./world.ts"
import { readYaml } from "./yaml.ts"

test("the release and the server mean the same: names, codes, and how large a file may be", () => {
  assert.equal(own.SERVER_ARCHIVE_MOST, SERVER_ARCHIVE_MOST)
  assert.equal(own.APP_FILE_MOST, APP_FILE_MOST)
  assert.equal(own.NOTES_MOST, NOTES.chars)
  assert.equal(MANIFEST, MANIFEST_FILE)
  for (const v of ["12.34.999", "1.0.0", "1.1.0"]) {
    assert.equal(fileForPhone(v), servers(v))
    assert.equal(serverArchive(v), serversArchive(v))
    assert.equal(versionCode(v), serversCode(v))
  }
})

test("CS-52: Android's code grows with the version, and what would break that is no version", () => {
  const grows = ["0.99.0", "0.999.999", "1.0.0", "1.0.1", "1.0.999", "1.1.0", "1.999.999", "2.0.0"].map(versionCode)
  assert.deepEqual([...grows].sort((a, b) => a - b), grows)
  assert.equal(new Set(grows).size, grows.length)
  for (const v of ["3.0", "1.0.1000", "1.1000.0", "03.0.0", "v1.0.0", "1.0.0-beta", "", undefined, 3]) assert.equal(isVersion(v), false, String(v))
})

test("T-9.4: none of the names of DESIGN §11.2 is one that the older program's updater takes, with a v before the number or without", () => {
  for (const v of ["10.0.0", "1.0.0", "1.10.2"]) assert.deepEqual(olderTakes(v, [...releaseFiles(v).map((f) => f.name), MANIFEST, "SHA256SUMS"]), [])
  assert.deepEqual(olderNames("v2.99.0"), ["nebrio-v2.99.0.json", "nebrio-v2.99.0.apk", "nebrio-client-v2.99.0-android.apk", "nebrio-server-v2.99.0-linux.tar.gz"])
  for (const n of [...olderNames("v1.0.0"), ...olderNames("1.0.0"), "Nebrio-1.0.0.apk"]) assert.deepEqual(olderTakes("1.0.0", [n]), [n])
})

test("every value that only the owner can give is asked for while it is empty, by its file and its name", (t) => {
  const at = place(t, "empty")
  for (const [file, v] of [["server/upkeep/releases.json", { repository: "", number: 0 }], ["release/owner.json", { commitAddress: "", phoneCertificate: "" }], ["package/maker.json", {}], ["package/node.json", {}], ["notices/own-licence.json", {}]] as const) put(join(at, file), JSON.stringify(v))
  const { missing } = readSettings(at)
  assert.equal(missing.length, 7)
  for (const says of ['server/upkeep/releases.json: "repository"', 'server/upkeep/releases.json: "number"', 'release/owner.json: "commitAddress"', 'release/owner.json: "phoneCertificate"', "package/maker.json", "package/node.json", "notices/own-licence.json"]) assert.ok(missing.some((m) => m.startsWith(says)), says)
})

test("what installs and removes programs runs on the build service's throwaway computers only", (t) => {
  const at = place(t, "elsewhere")
  for (const [step, args] of [["try-host", [at, at]], ["try-desktop-line", [at, at]], ["try-packages", ["linux-x86_64", at, at]], ["try-phone", ["x", at]]] as const) {
    for (const env of [{}, { GITHUB_ACTIONS: "true", RUNNER_ENVIRONMENT: "self-hosted" }]) {
      // Without a PATH nothing could be started even if it went on.
      const r = spawnSync("/bin/sh", [`release/steps/${step}.sh`, ...args], { cwd: ROOT, env: { PATH: join(at, "none"), HOME: at, ANDROID_HOME: at, ...env }, encoding: "utf8" })
      assert.notEqual(r.status, 0, step)
      assert.match(r.stderr, /runs on a throwaway computer of the build service and nowhere else/, step)
    }
  }
})

test("Node that isn't kept ready is fetched, and used only when it is the pinned one to the byte", (t) => {
  const at = place(t, "node")
  const bin = join(at, "bin")
  mkdirSync(bin)
  for (const n of ["cat", "gzip", "sed", "sha256sum", "tar"]) put(join(bin, n), `#!/bin/sh\nexec /usr/bin/${n} "$@"\n`, 0o755)
  put(join(at, "x/node-v24.1.0-linux-x64/bin/node"), "#!/bin/sh\n", 0o755)
  spawnSync("tar", ["-czf", join(at, "n.tar.gz"), "-C", join(at, "x"), "node-v24.1.0-linux-x64"])
  put(join(bin, "curl"), `#!/bin/sh\nwhile [ "$1" != --output ]; do shift; done\necho "$3" >'${at}/asked'\nexec /bin/cp '${at}/n.tar.gz' "$2"\n`, 0o755)
  const sum = spawnSync("sha256sum", [join(at, "n.tar.gz")], { encoding: "utf8" }).stdout.slice(0, 64)
  mkdirSync(join(at, "temp"))
  const run = (pinned: string): { status: number | null; stderr: string } => {
    put(join(at, "top/package/node.json"), JSON.stringify({ version: "24.1.0", sums: { "linux-x64": pinned } }, null, 2))
    writeFileSync(join(at, "path"), "")
    return spawnSync("/bin/sh", [join(ROOT, "release/steps/node.sh")], { cwd: join(at, "top"), env: { PATH: bin, RUNNER_OS: "Linux", RUNNER_ARCH: "X64", RUNNER_TOOL_CACHE: join(at, "none"), RUNNER_TEMP: join(at, "temp"), GITHUB_PATH: join(at, "path") }, encoding: "utf8" })
  }
  const bad = run("0".repeat(64))
  assert.equal(bad.status, 1)
  assert.match(bad.stderr, /isn't the one whose sum stands in/)
  assert.equal(readFileSync(join(at, "path"), "utf8"), "")
  const good = run(sum)
  assert.equal(good.status, 0, good.stderr)
  assert.equal(readFileSync(join(at, "asked"), "utf8"), "https://nodejs.org/dist/v24.1.0/node-v24.1.0-linux-x64.tar.gz\n")
  assert.equal(readFileSync(join(at, "path"), "utf8"), `${join(at, "temp/node-v24.1.0-linux-x64/bin")}\n`)
})

test("the reader of the workflow file reads what such files are made of, and refuses the rest", () => {
  assert.deepEqual(readYaml('a:\n  - run: echo "x" # said beside it\n  - { b: c d, e: 1 }\nf: |\n  one\n    two\ng:\n'), { a: [{ run: 'echo "x"' }, { b: "c d", e: 1 }], f: "one\n  two\n", g: null })
  assert.throws(() => readYaml("a: &x 1\nb: *x\n"))
  assert.throws(() => readYaml("a: b: c\n"))
})

test("conditions are read as the build service reads them", () => {
  const k: Known = { contexts: { github: { ref: "refs/heads/main" }, needs: { a: { result: "success" }, b: { result: "skipped" } } }, functions: { cancelled: () => false } }
  assert.equal(evaluate("!cancelled() && needs.a.result == 'success' && github.ref == 'refs/heads/main'", k), true)
  assert.equal(evaluate("!cancelled() && needs.b.result != 'skipped'", k), false)
})
