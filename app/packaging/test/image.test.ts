/** The app as Gradle builds it: the real one, and what is refused. */
import assert from "node:assert/strict"
import { cpSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { filesIn } from "../src/files.ts"
import { nativeInJar, openImage } from "../src/image.ts"
import { dependencies } from "../src/needs.ts"
import { readElf } from "../src/elf.ts"
import { APP, elf, image, machO, must, place, put, REAL } from "./kit.ts"

const at = place("image")
const jdk = join(process.env.JAVA_HOME ?? "/opt/jdk", "bin")

test("the real app opens: one processor, its version, its Java with a licence text for each module", () => {
  const real = openImage(REAL, "linux")
  assert.equal(real.version, (JSON.parse(readFileSync(join(APP, "../version.json"), "utf8")) as { version: string }).version)
  assert.ok(real.needs.has("bin/nebrio-desktop") && real.needs.has("lib/app/libskiko-linux-x64.so"))
  assert.ok(real.java.version.startsWith("21."))
  // Cut: not the tools and headers of a whole JDK.
  assert.deepEqual(readdirSync(join(REAL, "lib/runtime")).sort(), ["conf", "legal", "lib", "release"])
})

/** Modules no line of the app or its libraries names, each with what goes wrong without it. */
const UNSEEN: Record<string, string> = {
  "java.naming": "TLS looks into names of certificates with it",
  "jdk.accessibility": "screen readers on Windows",
  "jdk.charsets": "what Windows' own programs answer, in its old code pages",
  "jdk.crypto.ec": "the app's key and TLS on elliptic curves; found at run time",
  "java.instrument": "coroutines' debug agent names it",
  "java.management": "the memory's own look at itself",
}

test("the Java it brings is cut to what is used: all that the jars name is there, and each module besides has its reason", () => {
  const jars = readdirSync(join(REAL, "lib/app")).filter((f) => f.endsWith(".jar")).map((f) => join(REAL, "lib/app", f))
  // OkHttp's jar is a module by name, and `jdeps` wants those it requires as modules too.
  const required = jars.filter((f) => /\/(?:kotlin-stdlib|okio-jvm)-\d/.test(f))
  assert.equal(required.length, 2)
  const used = must(join(jdk, "jdeps"), ["--ignore-missing-deps", "--multi-release", "21", "--print-module-deps", "--module-path", required.join(":"), "--class-path", jars.join(":"), ...jars]).trim().split("\n").at(-1)!.split(",")
  const there = openImage(REAL, "linux").java.modules
  assert.deepEqual(used.filter((m) => !there.includes(m)), [])
  // What a module asks for comes with it.
  const through = new Set<string>()
  const add = (m: string): void => {
    if (through.has(m)) return
    through.add(m)
    for (const [, needs] of must(join(jdk, "java"), ["--describe-module", m]).matchAll(/^requires (?!static)(\S+)/gm)) add(needs!)
  }
  for (const m of [...used, ...Object.keys(UNSEEN)]) add(m)
  assert.deepEqual(there.filter((m) => !through.has(m)), [])
})

test("no library lies packed in a jar, and nothing of this computer or of its builder is in the app", () => {
  for (const f of readdirSync(join(REAL, "lib/app")).filter((n) => n.endsWith(".jar"))) assert.deepEqual(nativeInJar(readFileSync(join(REAL, "lib/app", f))), [], f)
  const words = filesIn(REAL).filter((f) => !/\.(jar|so)$|lib\/runtime\/lib\/modules$/.test(f)).filter((f) => /\/home\/[a-z]|\/job\//.test(readFileSync(join(REAL, f), "latin1")))
  assert.deepEqual(words, [])
})

test("what isn't whole, or isn't for this system and one processor, is refused by name", () => {
  const good = image(join(at, "good"), "linux")
  assert.equal(openImage(good, "linux").processor, "x86_64")
  const broken = (name: string, change: (folder: string) => void, says: RegExp): void => {
    const folder = join(at, name)
    cpSync(good, folder, { recursive: true })
    change(folder)
    assert.throws(() => openImage(folder, "linux"), says, name)
  }
  broken("mixed", (f) => put(join(f, "lib/app/libx.so"), elf("arm64")), /mixed of two processors/)
  broken("foreign", (f) => put(join(f, "lib/app/libx.dylib"), machO("x86_64")), /libx\.dylib is a program for mac/)
  broken("no-text", (f) => rmSync(join(f, "lib/runtime/legal/java.desktop"), { recursive: true }), /without the licence texts of java\.desktop/)
  broken("no-launcher", (f) => rmSync(join(f, "bin"), { recursive: true }), /has no bin\/nebrio-desktop/)
  broken("no-version", (f) => put(join(f, "lib/app/nebrio-desktop.cfg"), "[Application]\n"), /says no version/)
  broken("packed", (f) => {
    put(join(at, "in-jar/linux/libx.so"), elf("x86_64"))
    must(join(jdk, "jar"), ["--create", "--file", join(f, "lib/app/x.jar"), "-C", join(at, "in-jar"), "."])
  }, /x\.jar holds linux\/libx\.so/)
  assert.throws(() => openImage(good, "mac"), /has no Contents\/MacOS\/Nebrio/)
  assert.equal(openImage(image(join(at, "mac"), "mac", "arm64"), "mac").processor, "arm64")
  assert.equal(openImage(image(join(at, "windows"), "windows"), "windows").processor, "x86_64")
})

test("what it needs of the system is read from its files, and what it brings isn't asked for", () => {
  const real = dependencies(openImage(REAL, "linux").needs)
  assert.deepEqual([real.wrong, real.tooNew], [[], []])
  assert.deepEqual(real.debian, ["libasound2 | libasound2t64", "libc6 (>= 2.17)", "libfontconfig1", "libgl1", "libstdc++6 (>= 6)", "libx11-6", "libxext6", "libxi6", "libxrender1", "libxtst6"])
  assert.ok(real.rpm.includes("libc.so.6(GLIBC_2.17)(64bit)") && real.rpm.includes("libGL.so.1()(64bit)") && !real.rpm.some((r) => /jvm|awt/.test(r)))

  const of = (libraries: Record<string, string[]>, looksIn?: string) => dependencies(new Map([["a.so", readElf(elf("arm64", libraries, looksIn))]]))
  assert.match(of({ "libodd.so.1": [] }).wrong[0]!, /needs libodd\.so\.1/)
  assert.match(of({ "libc.so.6": [] }, "$ORIGIN:/home/builder/lib").wrong[0]!, /looks for libraries in \/home\/builder\/lib/)
  assert.deepEqual(of({ "libc.so.6": [] }, "$ORIGIN/server").wrong, [])
  assert.match(of({ "libc.so.6": ["GLIBC_2.38"] }).tooNew[0]!, /GLIBC_2\.38.*the oldest systems have 2\.31/)
})
