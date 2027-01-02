/** What Gradle tells the notices (`gradle/resolved.gradle.kts`), in a small project of made-up parts; the real app's own list is read too. */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { sumOf } from "../src/files.ts"
import { APP, HERE, place, put, ran, RESOLVED, well } from "./kit.ts"

interface Part { group: string; name: string; version: string; url: string; licences: { name: string; url: string }[]; needs: string[]; files: { path: string; sha256: string }[] }
interface Resolved { form: string; configuration: string; parts: Part[] }

test("each part with its files' sums, what it needs, and the licence its POM or a parent of it names; one without a POM is there without a licence, and said", () => {
  const at = place("resolved")
  const pom = (name: string, more: string): void => void put(join(at, `repo/org/made/up/${name}/1.0/${name}-1.0.pom`), `<project><modelVersion>4.0.0</modelVersion><groupId>org.made.up</groupId><artifactId>${name}</artifactId><version>1.0</version>${more}</project>`)
  const jar = (repo: string, name: string): string => sumOf(readFileSync(put(join(at, `${repo}/org/made/up/${name}/1.0/${name}-1.0.jar`), `jar of ${name}`)))
  const parent = (name: string): string => `<parent><groupId>org.made.up</groupId><artifactId>${name}</artifactId><version>1.0</version></parent>`
  pom("top", "<packaging>pom</packaging><url>https://made.example/${x}</url><licenses><license><name>Made-Up-1.0</name><url>https://made.example/licence</url></license></licenses>")
  pom("middle", `${parent("top")}<packaging>pom</packaging>`)
  pom("a", `${parent("middle")}<url>https://a.example</url><dependencies><dependency><groupId>org.made.up</groupId><artifactId>b</artifactId><version>1.0</version></dependency></dependencies>`)
  pom("b", "<licenses><license><url>https://b.example/licence</url></license></licenses>")
  const sums = { a: jar("repo", "a"), b: jar("repo", "b"), c: jar("bare", "c") }
  put(join(at, "settings.gradle.kts"), "")
  put(join(at, "build.gradle.kts"), `
repositories {
  maven { url = uri("repo"); content { excludeModule("org.made.up", "c") } }
  maven { url = uri("bare"); metadataSources { artifact() }; content { includeModule("org.made.up", "c") } }
}
val runtimeClasspath by configurations.creating
dependencies { runtimeClasspath("org.made.up:a:1.0"); runtimeClasspath("org.made.up:c:1.0") }
apply(from = "${join(HERE, "gradle/resolved.gradle.kts")}")
`)
  const env = { JAVA_HOME: process.env.JAVA_HOME ?? "/opt/jdk", ...(process.env.GRADLE_USER_HOME ? { GRADLE_USER_HOME: process.env.GRADLE_USER_HOME } : {}), HOME: at }
  const said = well(ran(join(APP, "gradlew"), ["--offline", "--no-daemon", "-Dorg.gradle.jvmargs=-Xmx512m", "-p", at, "writeResolved"], env, APP))
  assert.match(said, /no POM could be had for 1 parts, so their licences are missing: org\.made\.up:c:1\.0/)
  const got = JSON.parse(readFileSync(join(at, "build/resolved.json"), "utf8")) as Resolved
  assert.equal(got.form, "nebrio-resolved-1")
  assert.deepEqual(got.parts.map((p) => [p.name, p.version, p.url, p.licences, p.needs, p.files.map((f) => f.sha256)]), [
    ["a", "1.0", "https://a.example", [{ name: "Made-Up-1.0", url: "https://made.example/licence" }], ["org.made.up:b:1.0"], [sums.a]],
    ["b", "1.0", "", [{ name: "https://b.example/licence", url: "https://b.example/licence" }], [], [sums.b]],
    ["c", "1.0", "", [], [], [sums.c]],
  ])
})

test("the real app's list has a part for each jar that isn't ours", () => {
  const { parts, configuration } = JSON.parse(readFileSync(RESOLVED, "utf8")) as Resolved
  assert.equal(configuration, "runtimeClasspath")
  assert.ok(parts.length > 50 && parts.some((p) => p.name.startsWith("skiko-awt-runtime-")) && parts.some((p) => p.group === "org.jetbrains.kotlin"))
  assert.deepEqual(parts.filter((p) => !p.files.every((f) => /^[0-9a-f]{64}$/.test(f.sha256))), [])
})
