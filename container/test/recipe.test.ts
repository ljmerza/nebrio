/**
 * The recipe, read by a program, since none that builds is here. Each rule is tried on a recipe with its fault too, so that it is known to see it.
 */
import assert from "node:assert/strict"
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs"
import path from "node:path"
import { test } from "node:test"
import { COMMAND, PHONE_ADDRESS_VARIABLE, PROJECTS_MOUNT, STATE_VARIABLE, PORTS_VARIABLE, STATUS_MS } from "../own.ts"
import { FIRST_PORT } from "../../server/program/src/port-row.ts"
import { broughtFrom, followed, read, readDockerfile, readYaml, seenIn, sees, linesFor, type Recipe, type Step } from "./kit/recipe.ts"
import { CONTAINER, folder, TREE } from "./kit/tree.ts"

const text = read(path.join(CONTAINER, "Dockerfile"))
const ignore = read(path.join(CONTAINER, "Dockerfile.dockerignore"))
const compose = read(path.join(CONTAINER, "compose.yaml"))
const phone = read(path.join(CONTAINER, "compose.phone.yaml"))
const projects = read(path.join(CONTAINER, "compose.projects.yaml"))
const page = read(path.join(CONTAINER, "README.md"))

/** What goes to other computers while it runs. */
const FETCHES = /\b(?:apt-get (?:update|install)|curl|git clone|npm (?:ci|install)|wget)\b/
const last = (r: Recipe): Step[] => linesFor(r, r.stages.at(-1)!)
const of = (steps: Step[], word: string): Step[] => steps.filter((s) => s.word === word)
const env = (r: Recipe): Record<string, string> => Object.fromEntries(of(last(r), "ENV").flatMap((s) => s.text.split(/\s+/)).map((p) => [p.split("=")[0]!, p.split("=").slice(1).join("=")]))

/** What is wrong with a recipe. */
function wrong(t: string): string[] {
  const r = readDockerfile(t)
  const out: string[] = []
  const all = r.stages.flatMap((s) => s.steps)
  const say = (s: Step | null, what: string): void => void out.push(`${s ? `line ${s.line}: ` : ""}${what}`)

  // Who it runs as, and what it opens by itself.
  const user = of(last(r), "USER")
  if (user.length !== 1 || user[0]!.text !== "${USER_ID}:${USER_ID}") say(user[0] ?? null, "it doesn't end as the user of USER_ID")
  if (user[0] && last(r).some((s) => s.line > user[0]!.line && ["ADD", "COPY", "RUN"].includes(s.word))) say(user[0], "something is made after USER")
  for (const s of all) if (s.word === "EXPOSE" || s.word === "VOLUME") say(s, `${s.word} does by itself what the owner is to ask for`)

  // Nothing secret: no word for it, no sign-in, and neither the server nor an agent is run, so that nobody makes a key.
  for (const s of all) {
    if (["ARG", "ENV", "LABEL"].includes(s.word) && /KEY|TOKEN|SECRET|PASSWORD/i.test(s.text)) say(s, "a secret has a place in it")
    if (s.word === "RUN" && /(?:^|&&|;|\|)\s*(?:\S*\/)?(?:claude|codex|nebrio|nb)(?:\s|$)|first\.sh(?:\s|$)(?!.*chmod)|ssh-keygen|openssl/.test(s.text.replace(/chmod \S+ [^&;|]*/g, ""))) say(s, "a program is run that makes keys or signs in")
  }

  // What a step fetches is there to see: every other one is cut off from the network.
  for (const s of of(all, "RUN")) {
    const cut = s.flags.includes("--network=none")
    if (FETCHES.test(s.text) === cut) say(s, cut ? "it fetches without a network" : "it fetches nothing and has a network")
  }

  // The agents as their makers ship them (SAFETY TS-95): from the maker's own package, the version the registry names, untouched afterwards.
  for (const [name, pack] of [["claude-code", "@anthropic-ai/claude-code"], ["codex", "@openai/codex"]] as const) {
    const stage = r.stages.find((s) => s.name === name)
    if (!stage || !r.stages.some((s) => s.name === `shelf-${name}`)) {
      say(null, `${name} can't be chosen`)
      continue
    }
    if (of(stage.steps, "ADD").map((s) => s.text).join() !== `https://registry.npmjs.org/${pack}/latest /newest.json`) say(null, `${name}: the newest version isn't asked for, so a rebuild may bring an old one`)
    const run = of(stage.steps, "RUN")
    if (run.length !== 1 || !run[0]!.text.startsWith(`npm install --global --no-audit --no-fund --prefix /opt/nebrio-agents/${name} "${pack}@$(`)) say(run[0] ?? null, `${name} isn't put in as its maker says`)
    if (!run[0]?.text.endsWith(`-exec sha256sum {} + > /opt/nebrio-agents/${name}.sha256`)) say(run[0] ?? null, `${name}: its fingerprints aren't kept`)
  }
  for (const s of last(r)) if (s.word === "RUN" && /\/opt\/nebrio-agents/.test(s.text.replace(/for program in \/opt\/nebrio-agents\/\*\/bin\/\*; do if \[ -e "\$program" \]; then ln -s "\$program" \/usr\/local\/bin\/; fi; done/, ""))) say(s, "an agent's files are touched")

  // Its notices (DESIGN §11.6): made of all that lies in it, with what its owner asked for, and nothing comes after them.
  const image = r.stages.at(-1)!
  const brings = of(image.steps, "COPY")
  const made = r.stages.find((s) => brings[0] && broughtFrom(brings[0]).includes(s.name))
  const make = made && of(made.steps, "RUN")[0]
  if (!make || brings.length !== 1 || brings[0]!.text !== "/made/ /opt/nebrio-host/program/" || of(image.steps, "RUN").length || of(image.steps, "ADD").length) say(null, "its notices aren't the last thing put into it")
  else {
    if (broughtFrom(make).join() !== image.from) say(make, "the notices are made of something else than the image")
    if (!/^node \S+\/main\.ts make nebrio-host-image --built \/filled .*--asked "\$PACKAGES" --out \/made$/.test(make.text) || !of(made.steps, "ARG").some((a) => a.text.startsWith("PACKAGES="))) say(make, "the notices aren't made as its program wants it, or don't hear what the owner asked for")
  }

  // Debian's packages: only what is asked for, no lists left, by the alphabet, each with its reason.
  for (const s of of(all, "RUN")) {
    const m = /apt-get install (.*?)(?: &&|$)/.exec(s.text)
    if (!m) continue
    const words = m[1]!.split(/\s+/)
    const packs = words.filter((w) => !w.startsWith("-") && !w.startsWith("$"))
    if (!words.includes("--no-install-recommends")) say(s, "packages bring others along")
    if (packs.join() !== [...packs].sort().join()) say(s, "the packages aren't in the alphabet's order")
    if (last(r).includes(s)) {
      if (!/rm -rf \/var\/lib\/apt\/lists/.test(s.text)) say(s, "the lists of packages stay")
      if (!/find \/var\/log -type f -delete$/.test(s.text)) say(s, "the image keeps the record of its own making")
      for (const p of packs) if (!new RegExp(`^#   ${p.replace(/[+]/g, "\\+")} {2,}\\S`, "m").test(t)) say(s, `${p} has no reason`)
    }
  }
  return out
}

test("TS-95: the recipe holds to its rules, the agents' programs among them", () => assert.deepEqual(wrong(text), []))

test("each rule sees its fault", () => {
  const change = (from: string | RegExp, to: string): string => {
    const t = text.replace(from, to)
    assert.notEqual(t, text, String(from))
    return wrong(t).join("\n")
  }
  assert.match(change("USER ${USER_ID}:${USER_ID}", "USER root"), /doesn't end as the user/)
  assert.match(change("ENTRYPOINT", "RUN --network=none touch /x\nENTRYPOINT"), /after USER/)
  assert.match(change("WORKDIR /data\n", "WORKDIR /data\nEXPOSE 6327\n"), /EXPOSE/)
  assert.match(change("WORKDIR /data\n", "WORKDIR /data\nVOLUME /data\n"), /VOLUME/)
  assert.match(change("ARG AGENTS=both", "ARG AGENTS=both\nFROM scratch AS x\nARG ANTHROPIC_API_KEY"), /secret/)
  assert.match(change("ENV container=oci", "RUN --network=none /opt/nebrio-host/program/nebrio status\nENV container=oci"), /makes keys/)
  assert.match(change("ENV container=oci", "RUN --network=none true && claude --version\nENV container=oci"), /makes keys/)
  assert.match(change("RUN --network=none rm -r", "RUN rm -r"), /has a network/)
  assert.match(change("RUN npm ci", "RUN --network=none npm ci"), /without a network/)
  assert.match(change("ADD https://registry.npmjs.org/@openai/codex/latest", "ADD https://example.com/codex"), /codex: the newest/)
  assert.match(change("/latest /newest.json\nRUN npm install --global", "/latest /newest.json\nRUN npm install --ignore-scripts --global"), /isn't put in as its maker says/)
  assert.match(change("ENV container=oci", "RUN --network=none sed -i s/a/b/ /opt/nebrio-agents/codex/bin/codex\nENV container=oci"), /are touched/)
  assert.match(change("COPY --from=notices /made/ /opt/nebrio-host/program/\n", ""), /notices aren't the last/)
  assert.match(change("ENV container=oci", "RUN --network=none touch /x\nENV container=oci"), /notices aren't the last/)
  assert.match(change("from=filled,", "from=program,"), /made of something else/)
  assert.match(change(' --asked "$PACKAGES"', ""), /don't hear what the owner asked for/)
  assert.match(change(" curl git less", " git curl less"), /alphabet/)
  assert.match(change(" \\\n && find /var/log -type f -delete", ""), /record of its own making/)
  assert.match(change("#   less             git shows long output with it\n", ""), /less has no reason/)
})

test("AGENTS names the agents that lie in the image, and of the others nothing is fetched", () => {
  const r = readDockerfile(text)
  assert.deepEqual(r.words, { AGENTS: "both" })
  for (const [word, there] of [[undefined, ["claude-code", "codex"]], ["claude-code", ["claude-code"]], ["codex", ["codex"]], ["none", []]] as const) {
    const f = followed(r, word === undefined ? {} : { AGENTS: word })
    assert.deepEqual(f.stages.map((s) => s.name).filter((n) => n === "claude-code" || n === "codex").sort(), there, word)
    // Whatever is chosen, one image from outside, and no stage by a name that nothing has.
    assert.deepEqual(f.outside, ["node:24-trixie-slim"])
  }
})

test("the Node of the image is the oldest the server is made for", () => {
  const { engines } = JSON.parse(read(path.join(TREE, "package.json")))
  assert.equal(/^node:(\d+)-/.exec(followed(readDockerfile(text)).outside[0]!)?.[1], /^>=(\d+)$/.exec(engines.node)?.[1])
})

test("what is built outside npm is named in the server's manifest, and is built here", () => {
  const native = Object.entries<{ native?: string }>(JSON.parse(read(path.join(TREE, "package.json"))).nebrio.packages).filter(([, p]) => p.native).map(([n]) => n)
  const rebuilt = /npm rebuild (.*)/.exec(readDockerfile(text).stages.find((s) => s.name === "program")!.steps.find((s) => s.text.includes("npm rebuild"))!.text)![1]!.split(" ")
  assert.deepEqual(rebuilt, native)
})

test("the build sees what the server is made of, and nothing personal or for trying", (t) => {
  const see = sees(ignore)
  const seen = seenIn(TREE, see)
  for (const f of [".npmrc", "contract/package.json", "nb", "nebrio", "package-lock.json", "package.json", "server/box/src/image/Dockerfile", "server/program/src/main.ts", "version.json"]) assert.ok(seen.includes(f), f)
  // The program of the notices works during the build, with its lists.
  for (const f of ["notices/by-hand/texts/MPL-2.0.txt", "notices/products/image.json", "notices/src/main.ts"]) assert.ok(seen.includes(f), f)
  assert.deepEqual(seen.filter((f) => /(^|\/)test\/|\.test\.ts$|^tools\/|fixtures|\.kt$/.test(f)), [])
  const at = folder(t)
  for (const f of [".env", ".git/config", "container/.env", "container/test/x.test.ts", "container/try/app.ts", "data/devices.json", "nebrio-host/identity/server.key", "server.key"]) {
    mkdirSync(path.dirname(path.join(at, f)), { recursive: true })
    writeFileSync(path.join(at, f), "x")
  }
  assert.deepEqual(seenIn(at, see), [])
  assert.deepEqual(seenIn(CONTAINER, (f) => see(`container/${f}`)), ["address.ts", "first.sh", "healthy.ts", "own.ts", "prepare.ts"])
})

test("the paths in the recipe are those the programs go by", () => {
  const r = readDockerfile(text)
  const inImage = (p: string): string => path.join(CONTAINER, path.relative("/opt/nebrio-host/program/container", p))
  const entry = JSON.parse(of(last(r), "ENTRYPOINT")[0]!.text) as string[]
  assert.equal(entry.length, 1)
  assert.ok(statSync(inImage(entry[0]!)).mode & 0o100)
  const health = of(last(r), "HEALTHCHECK")[0]!
  const [node, script] = JSON.parse(health.text.replace(/^CMD /, "")) as string[]
  assert.equal(node, "node")
  assert.ok(existsSync(inImage(script!)))
  // Docker's patience is longer than the look's own, so that its sentence arrives.
  assert.ok(Number(/--timeout=(\d+)s/.exec(health.flags.join(" "))![1]) * 1000 > STATUS_MS)
  const e = env(r)
  assert.equal(e[STATE_VARIABLE], "/data/state")
  assert.equal(e.HOME, "/data/home")
  assert.equal(e.container, "oci")
  assert.match(text, new RegExp(`--home-dir ${e.HOME} `))
  assert.equal(path.basename(COMMAND), "nebrio")
})

// ---- Compose and the page
const service = (t: string): any => (readYaml(t) as any).services["nebrio-host"]

test("CS-19: Compose publishes nothing by itself, and then on the one address phones use", () => {
  assert.equal(service(compose).ports, undefined)
  // The two of the row that phones use, the same outside and inside; the third, for hooks, never.
  const usual = `${FIRST_PORT}-${FIRST_PORT + 1}`
  assert.equal(service(compose).environment[PORTS_VARIABLE], `\${${PORTS_VARIABLE}:-}`)
  assert.deepEqual(service(phone).ports, [`\${${PHONE_ADDRESS_VARIABLE}}:\${${PORTS_VARIABLE}:-${usual}}:\${${PORTS_VARIABLE}:-${usual}}`])
  assert.match(service(phone).environment[PHONE_ADDRESS_VARIABLE], /^\$\{NEBRIO_PHONE_ADDRESS:\?/)
  // Nowhere on the page a port that is opened to everybody.
  for (const m of page.matchAll(/ -p (\S+)/g)) assert.match(m[1]!, /^192\.168\.1\.20:(\d+-\d+):\1$/)
})

test("Compose builds with the recipe's words, keeps /data, never mounts Docker's socket and leaves time to end", () => {
  const s = service(compose)
  const named = new Set([...text.matchAll(/^ARG ([A-Z_]+)/gm)].map((m) => m[1]))
  assert.deepEqual(new Set(Object.keys(s.build.args)), named)
  assert.deepEqual(s.volumes, ["nebrio-host-data:/data"])
  assert.equal((readYaml(compose) as any).volumes["nebrio-host-data"].name, "${NEBRIO_CONTAINER:-nebrio-host}-data")
  assert.deepEqual([s.cap_drop, s.security_opt], [["ALL"], ["no-new-privileges:true"]])
  assert.ok(existsSync(path.resolve(CONTAINER, s.build.context, s.build.dockerfile)))
  assert.match(service(projects).volumes[0], new RegExp(`:${PROJECTS_MOUNT}$`))
  for (const t of [text, compose, phone, projects]) assert.doesNotMatch(t, /docker\.sock/)
  const end = Number(/^END_SECONDS=(\d+)$/m.exec(read(path.join(CONTAINER, "first.sh")))![1])
  assert.equal(end, 10)
  assert.equal(s.stop_grace_period, "30s")
  assert.match(page, /--stop-timeout 30 /)
})

test("the page names what there is: files, build words, variables, sentences", () => {
  for (const m of page.matchAll(/compose(?:\.[a-z]+)?\.yaml/g)) assert.ok(existsSync(path.join(CONTAINER, m[0])), m[0])
  const known = `${text}${compose}${phone}${projects}`
  const rows = page.slice(page.indexOf("## What else"), page.indexOf("## Update"))
  for (const m of rows.matchAll(/`([A-Z_]+)=/g)) assert.ok(known.includes(m[1]!), m[1])
  const programs = ["first.sh", "healthy.ts", "prepare.ts"].map((f) => read(path.join(CONTAINER, f))).join("").replaceAll("${i.data}", "/data")
  const asked = page.slice(page.indexOf("| You see"), page.indexOf("## Without Compose"))
  for (const m of asked.matchAll(/^\| "([^"]+)"/gm)) assert.ok(programs.includes(m[1]!), m[1])
  // The command the server and its sample name for a rebuild.
  const sample = JSON.parse(read(path.join(TREE, "contract/fixtures/agent_changed~cannot-update-here.json")))
  assert.ok(page.includes(sample.agent.update.switch.command))
})

test("TS-96: the page says that Nebrio isn't the makers', and nothing of ours has their name", () => {
  assert.match(page, /isn't made by, or connected with, the makers of the agents/)
  assert.doesNotMatch(`${compose}${phone}`, /(image|container_name|name): .*(claude|codex)/i)
})
