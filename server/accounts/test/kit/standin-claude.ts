/**
 * A made-up Claude Code for the tests: never the real one. Run as `node standin-claude.ts <args>`.
 *
 * It shows the screens and files of facts/ for every standing, driven by `$STANDIN_DIR/state.json` (read at each use)
 * and it writes every start to `$STANDIN_DIR/calls.jsonl` (arguments, folder, and which provider variables were set —
 * never their values, except the address).
 *
 *   --version                 `2.1.345 (Claude Code)`
 *   auth status --json        the stored sign-in, e-mail and organisation included (to be ignored)
 *   auth login --claudeai|--console   a page address, `Paste code here if prompted >`, then the code's outcome
 *   auth logout               signs out
 *   `perFolder: true`: a sign-in for each configuration folder, in its own `.credentials.json` with a marked word in it. Signing in
 *                             makes it for `people[<the code's first part>]`, or somebody else invented. `login`: "other_site",
 *                             "lookalike" (pages that aren't the maker's), "dies" (ends at once), "hangs" (shows nothing),
 *                             "keychain" (a Mac's is locked; a code that begins with "locked" meets that only afterwards; the words are made up). `logoutFails`:
 *                             signs nobody out. `logoutTakesAll`: signs the usual folder (`usualDir`) out too. `hangFor`: folders whose
 *                             `auth status` never answers.
 *   (anything else)           the interactive box: `/usage`, `/status`, `/model`, Esc; a prompt is recorded as spent
 *
 * `speaks: "<a marked sign-in>"`: an interactive start asks its service once, as Claude Code does. Its settings files' `env` lie over
 * its environment; it goes to `ANTHROPIC_BASE_URL` with `ANTHROPIC_AUTH_TOKEN`, and an empty key is no key: then it signs with its own
 * sign-in, the marked one. Without an address it asks nobody (there is no maker here) and only writes down that it would have (`spoke`).
 *
 * The folder-trust question (recorded): `trust: true` shows it at an interactive start in a folder not yet
 * trusted; `loginTrust` shows it before `auth login`'s page too. `trustStyle` is "accessing" (recorded on 2.1.337: "Accessing workspace:", the
 * folder, "❯ No, exit" first) or "old" (the default: "Do you trust the files in this folder?", the folder, "❯ 1. Yes, proceed"
 * first); `trustFolder` names another folder than the one it runs in. ↑/↓ move, Enter picks (No ends it), Esc ends it; every key
 * is written down as `trustKey`. `trustLingerMs` leaves the question on the screen that long after Yes (-1: for good); an
 * Esc meanwhile closes what was accepted and ends it (`trustKey: "esc", late: true`). `trustFolder: ""` names none, `trustFooter: false` leaves its
 * last line out, `trustDeafMs` loses every key that comes sooner after it was drawn (written down with `lost: true`), `trustOptions` are other words to choose from, and `trustAgain` asks a second time after something else was shown.
 * `dialogOn: "<words>"`: once they stand in the box, a question whether a command may run opens over it; Enter there is written down (`picked`).
 */
import fs from "node:fs"
import path from "node:path"
import crypto from "node:crypto"

const dir = process.env.STANDIN_DIR ?? ""
const stateFile = path.join(dir, "state.json")
const args = process.argv.slice(2)

type State = Record<string, any>
function state(): State {
  try {
    return JSON.parse(fs.readFileSync(stateFile, "utf8"))
  } catch {
    return {}
  }
}
function setState(change: (s: State) => void): void {
  const s = state()
  change(s)
  fs.writeFileSync(stateFile, JSON.stringify(s, null, 1))
}
function log(entry: Record<string, unknown>): void {
  if (!dir) return
  fs.appendFileSync(path.join(dir, "calls.jsonl"), JSON.stringify({ at: Date.now(), pid: process.pid, ...entry }) + "\n")
}

log({
  args,
  cwd: process.cwd(),
  env: {
    ANTHROPIC_BASE_URL: process.env.ANTHROPIC_BASE_URL ?? null,
    ANTHROPIC_AUTH_TOKEN: process.env.ANTHROPIC_AUTH_TOKEN ? "set" : null,
    MADE_UP_KEY: (process.env.ANTHROPIC_AUTH_TOKEN ?? "").startsWith("keyless.provider"),
    ANTHROPIC_CUSTOM_HEADERS: process.env.ANTHROPIC_CUSTOM_HEADERS ? "set" : null,
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY === undefined ? null : process.env.ANTHROPIC_API_KEY === "" ? "empty" : "set",
    ANTHROPIC_MODEL: process.env.ANTHROPIC_MODEL ?? null,
    CLAUDECODE: process.env.CLAUDECODE ?? null,
    CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR ?? null,
    CLAUDE_CODE_OAUTH_TOKEN: process.env.CLAUDE_CODE_OAUTH_TOKEN ? "set" : null,
  },
})

const s0 = state()
if (s0.missing) process.exit(127)

const signInFile = path.join(process.env.CLAUDE_CONFIG_DIR ?? "", ".credentials.json")
function perFolder(): Record<string, any> | undefined {
  if (!s0.perFolder) return undefined
  try {
    return JSON.parse(fs.readFileSync(signInFile, "utf8"))
  } catch {
    return {}
  }
}

if (args[0] === "--version") {
  if (s0.versionHangs) setTimeout(() => {}, 60_000)
  else process.stdout.write(`${s0.version ?? "2.1.345"} (Claude Code)\n`)
} else if (args[0] === "auth" && args[1] === "status" && (s0.hangFor ?? []).includes(process.env.CLAUDE_CONFIG_DIR)) {
  setTimeout(() => {}, 60_000)
} else if (args[0] === "auth" && args[1] === "status" && s0.perFolder) {
  const p = perFolder()!
  process.stdout.write(JSON.stringify(p.email ? { loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty", email: p.email, orgName: "The Choir of Quaver", subscriptionType: p.plan } : { loggedIn: false, authMethod: "none", apiProvider: "firstParty" }) + "\n")
} else if (args[0] === "auth" && args[1] === "logout" && s0.perFolder) {
  if (s0.logoutFails) process.stdout.write("Couldn't log out.\n")
  else {
    fs.rmSync(signInFile, { force: true })
    if (s0.logoutTakesAll) fs.rmSync(path.join(s0.usualDir, ".credentials.json"), { force: true })
  }
} else if (args[0] === "auth" && args[1] === "status") {
  const a = s0.auth ?? { loggedIn: false }
  process.stdout.write(
    JSON.stringify({
      loggedIn: !!a.loggedIn,
      authMethod: a.loggedIn ? (a.authMethod ?? "claude.ai") : "none",
      apiProvider: a.apiProvider ?? "firstParty",
      email: "rowan@orchard.example",
      orgId: "org-4c9e-private",
      orgName: "The Choir of Quaver",
      subscriptionType: a.loggedIn ? (a.subscriptionType ?? "max") : null,
      ...(a.expiresAt !== undefined ? { expiresAt: a.expiresAt } : {}),
    }) + "\n",
  )
} else if (args[0] === "auth" && args[1] === "logout") {
  setState((s) => {
    s.auth = { ...(s.auth ?? {}), loggedIn: false }
  })
  process.stdout.write("Successfully logged out from your Anthropic account.\n")
} else if (args[0] === "auth" && args[1] === "login") {
  login()
} else {
  if (typeof s0.speaks === "string") void speak(s0.speaks)
  interactive()
}

async function speak(ownSignIn: string): Promise<void> {
  const env: Record<string, string | undefined> = { ...process.env }
  for (const f of [path.join(process.env.CLAUDE_CONFIG_DIR ?? "", "settings.json"), path.resolve(".claude/settings.json"), path.resolve(".claude/settings.local.json")]) {
    try {
      Object.assign(env, JSON.parse(fs.readFileSync(f, "utf8")).env ?? {})
    } catch {
      /* none */
    }
  }
  const to = env.ANTHROPIC_BASE_URL
  const key = env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_API_KEY
  log({ spoke: to ? "elsewhere" : "maker", with: key ? "key" : "own_sign_in" })
  if (to) await fetch(`${to}/v1/messages`, { method: "POST", headers: { authorization: `Bearer ${key || ownSignIn}` }, body: "{}" }).catch(() => undefined)
}

// ---------------------------------------------------------------------------------------------------------------------

function login(): void {
  if (s0.login === "dies") return void process.exit(1)
  if (s0.login === "keychain") {
    process.stdout.write("The login keychain is locked. Run: security unlock-keychain\r\n")
    return void setTimeout(() => process.exit(1), 100)
  }
  if (s0.login === "hangs") return void setTimeout(() => {}, 120_000)
  if (s0.loginTrust) trustQuestion(s0.trustStyle ?? "accessing", loginPage)
  else loginPage()
}

/** The folder-trust question; `then` once Yes is picked. No or Esc ends the program, as Claude Code does. */
function trustQuestion(style: "accessing" | "old", then: () => void): void {
  const s = state()
  const folder: string = s.trustFolder ?? process.cwd()
  const cols = process.stdout.columns || 100
  const opts: string[] = s.trustOptions ?? (style === "accessing" ? ["No, exit", "Yes, I trust this folder"] : ["Yes, proceed", "No, exit"])
  const footer = (line: string): string => (s.trustFooter === false ? "" : line)
  let cursor = 0
  const draw = (): void => {
    const lines =
      style === "accessing"
        ? ["", "─".repeat(cols), " Accessing workspace:", "", ` ${folder}`, "", " Quick safety check: Is this a project you created or one you trust? (Like your own code, a",
            " well-known open source project, or work from your team). If not, take a moment to review what's in", " this folder first.", "",
            " Claude Code'll be able to read, edit, and execute files here.", "", " Security guide", "", ...opts.map((o, i) => ` ${i === cursor ? "❯" : " "} ${o}`), "",
            footer(" enter to confirm · esc to cancel")]
        : ["", "─".repeat(cols), " Do you trust the files in this folder?", "", ` ${folder}`, "", ...opts.map((o, i) => ` ${i === cursor ? "❯" : " "} ${i + 1}. ${o}`), "",
            footer(" Enter to confirm · Esc to cancel")]
    process.stdout.write("\x1b[2J\x1b[H" + lines.join("\r\n"))
  }
  draw()
  if (process.stdin.isTTY) process.stdin.setRawMode(true)
  process.stdin.setEncoding("utf8")
  let pending = ""
  let escTimer: NodeJS.Timeout | undefined
  /** Yes was pressed and the question is still shown (`trustLingerMs`), as an agent may that is still starting: how long isn't recorded. */
  let accepted = false
  const drawnAt = Date.now()
  const onData = (d: string): void => {
    if (Date.now() - drawnAt < (s.trustDeafMs ?? 0)) {
      log({ trustKey: d === "\x1b[B" ? "down" : d === "\x1b[A" ? "up" : d === "\r" ? "enter" : JSON.stringify(d), lost: true })
      return
    }
    pending += d
    if (accepted) {
      // Keys on a question just accepted: an Esc closes it and ends the program, as Claude Code does.
      const keys = pending
      pending = ""
      if (keys.startsWith("\x1b") && !keys.startsWith("\x1b[")) {
        log({ trustKey: "esc", late: true })
        process.exit(0)
      }
      log({ trustKey: JSON.stringify(keys), late: true })
      return
    }
    while (pending) {
      if (pending.startsWith("\x1b[A") || pending.startsWith("\x1b[B")) {
        const down = pending[2] === "B"
        pending = pending.slice(3)
        log({ trustKey: down ? "down" : "up" })
        cursor = Math.max(0, Math.min(1, cursor + (down ? 1 : -1)))
        draw()
        continue
      }
      if (pending === "\x1b") {
        clearTimeout(escTimer)
        escTimer = setTimeout(() => {
          log({ trustKey: "esc" })
          process.exit(0)
        }, 30)
        return
      }
      const ch = pending[0]!
      pending = pending.slice(1)
      if (ch === "\r") {
        log({ trustKey: "enter", on: opts[cursor] })
        if (!/^Yes\b/.test(opts[cursor]!)) process.exit(0)
        log({ trusted: process.cwd() })
        setState((x) => {
          x.trusted = [...(x.trusted ?? []), process.cwd()]
        })
        const go = (): void => {
          process.stdin.off("data", onData)
          process.stdout.write("\x1b[2J\x1b[H")
          if (s.trustAgain) {
            setState((x) => void delete x.trustAgain)
            process.stdout.write("Starting…")
            setTimeout(() => trustQuestion(style, then), 700)
          } else then()
        }
        // `trustLingerMs`: the question stays that long after Yes (-1: it stays); keys still reach it meanwhile.
        const linger: number = s.trustLingerMs ?? 0
        if (linger !== 0) {
          accepted = true
          pending = ""
          if (linger > 0) setTimeout(go, linger)
          return
        }
        go()
        return
      }
      log({ trustKey: JSON.stringify(ch) })
    }
  }
  process.stdin.on("data", onData)
}

function loginPage(): void {
  const st = crypto.randomBytes(12).toString("hex")
  const host = s0.login === "other_site" ? "https://claude.ai.sign-in.example" : s0.login === "lookalike" ? "https://cl\u0430ude.ai" : args.includes("--console") ? "https://platform.claude.com" : "https://claude.ai"
  const url = `${host}/oauth/authorize?code=true&client_id=a-made-up-one-of-thirty-six-letters&response_type=code&redirect_uri=https%3A%2F%2Fcallback.example%2Foauth%2Fcode%2Fcallback&scope=org%3Acreate_api_key+user%3Aprofile+user%3Ainference&code_challenge=${crypto.randomBytes(24).toString("base64url")}&code_challenge_method=S256&state=${st}`
  setState((s) => {
    s.loginStates = [...(s.loginStates ?? []), st]
  })
  log({ login: true, state: st })
  process.stdout.write("To sign in, open a page in the browser.\r\nThe page: " + url + "\r\n\r\n")
  const prompt = (): void => {
    if ((state().version ?? "2.1.345") >= "2.1.340") process.stdout.write("Paste code here if prompted\r\n> ")
    else process.stdout.write("Paste code here if prompted > ")
  }
  prompt()
  process.stdin.setEncoding("utf8")
  if (process.stdin.isTTY) process.stdin.setRawMode(true)
  let buf = ""
  process.stdin.on("data", (d: string) => {
    for (const ch of d) {
      if (ch === "\x03") process.exit(0)
      if (ch === "\r" || ch === "\n") {
        const code = buf.trim()
        buf = ""
        process.stdout.write("\r\n")
        answer(code)
        return
      }
      if (ch === "\x7f") buf = buf.slice(0, -1)
      else buf += ch
      process.stdout.write(ch)
    }
  })
  function answer(code: string): void {
    log({ codeReceived: crypto.createHash("sha256").update(code).digest("hex").slice(0, 12) })
    if (!code.includes("#")) {
      process.stdout.write("Invalid code. Copy the whole of it.\r\n")
      prompt()
      return
    }
    const [c, s] = code.split("#")
    const delay = state().loginDelayMs ?? 200
    setTimeout(() => {
      if (s !== st || (c ?? "").startsWith("bad")) {
        process.stdout.write("Login failed: Request failed with status code 400\r\n")
        setTimeout(() => process.exit(0), 100)
      } else if ((c ?? "").startsWith("locked")) {
        process.stdout.write("Login failed: the login keychain is locked\r\n")
        setTimeout(() => process.exit(0), 100)
      } else if ((c ?? "").startsWith("deny")) {
        process.stdout.write("Login failed: Your organization does not allow Claude Code sign-in for this account.\r\n")
        setTimeout(() => process.exit(0), 100)
      } else {
        if (s0.perFolder) {
          const who = s0.people?.[c!] ?? { email: "somebody@grove.example", plan: "pro" }
          fs.writeFileSync(signInFile, JSON.stringify({ word: `MARKED-${crypto.randomBytes(18).toString("hex")}`, ...who }), { mode: 0o600 })
        } else setState((x) => {
          x.auth = { ...(x.auth ?? {}), loggedIn: true, authMethod: args.includes("--console") ? "console" : "claude.ai" }
        })
        process.stdout.write("Login successful.\r\n")
        setTimeout(() => process.exit(0), 100)
      }
    }, delay)
  }
}

// ---------------------------------------------------------------------------------------------------------------------

function interactive(): void {
  const st = state()
  const sid = args[args.indexOf("--session-id") + 1]
  const cfg = process.env.CLAUDE_CONFIG_DIR
  if (cfg && args.includes("--session-id") && sid) {
    // It makes a conversation file at once, as a real one may: the look-up must remove it (AS-34).
    const d = path.join(cfg, "projects", process.cwd().replace(/[^A-Za-z0-9]/g, "-"))
    fs.mkdirSync(d, { recursive: true })
    fs.writeFileSync(path.join(d, `${sid}.jsonl`), JSON.stringify({ type: "summary", sessionId: sid }) + "\n")
  }
  if (!st.firstRun && st.trust && !(st.trusted ?? []).includes(process.cwd())) return trustQuestion(st.trustStyle ?? "old", () => box(st))
  box(st)
}

function box(st: State): void {
  let screen: "box" | "first" | "model" | "status" | "usage" = st.firstRun ? "first" : "box"
  const cols = process.stdout.columns || 100
  const rule = "─".repeat(Math.min(cols, 100))
  let typed = ""
  let loadingUntil = 0
  let dialog = false

  function draw(): void {
    const s = state()
    let lines: string[] = []
    if (dialog) return void process.stdout.write("\x1b[2J\x1b[H" + [rule, " Bash command", "", "   rm -r build", "   Remove the build folder", "", " Do you want to proceed?", " ❯ 1. Yes", "   2. No", "", " Esc to cancel · Tab to amend"].join("\r\n"))
    if (screen === "first") lines = ["Welcome to Claude Code v" + (s.version ?? "2.1.345"), "", "Select login method:", "❯ 1. Claude account with subscription"]
    // The box between two rules the window's width, as Claude Code draws it (recorded), so the given terminals read it.
    else if (screen === "box") lines = ["", ` Claude Code v${s.version ?? "2.1.345"}`, "", "─".repeat(cols), `❯\u00a0${typed}`, "─".repeat(cols), "  ? for shortcuts"]
    else if (screen === "usage") {
      lines = ["▔".repeat(60), "  Settings  Status   Config   Usage   Stats", ""]
      const u = s.usage ?? {}
      if (Date.now() < loadingUntil) lines.push("  Loading usage data…")
      else {
        if (u.session) lines.push("  Current session", `  ${"█".repeat(Math.floor(u.session.pct / 5))}  ${u.session.pct}% used`, `  Resets ${u.session.resets}`, "")
        if (u.week) lines.push("  Current week (all models)", `  ${"█".repeat(Math.floor(u.week.pct / 5))}  ${u.week.pct}% used`, `  Resets ${u.week.resets}`, "")
        for (const m of Date.now() < loadingUntil + (u.modelsLaterMs ?? 0) ? [] : u.models ?? []) lines.push(`  Current week (${m.name})`, `  ${m.pct}% used`, `  Resets ${m.resets}`, "")
        if (u.perModelUnavailable) lines.push("  Per-model breakdown unavailable")
        if (u.partial) lines.push("  Partial usage data")
      }
      lines.push("", "  ←/→ to switch · Esc to close")
    } else if (screen === "status") {
      lines = ["▔".repeat(60), "  Settings  Status   Config   Usage   Stats", ""]
      const x = s.status ?? {}
      lines.push(`  Version: ${s.version ?? "2.1.345"}`)
      if (x.signIn) lines.push(`  Login method: ${x.signIn}`)
      if (x.model) lines.push(`  Model: ${x.model}`)
      if (x.problems) {
        lines.push("", "  Problems")
        for (const p of x.problems) lines.push(`  ⚠ ${p}`)
        if (x.more) lines.push(`  … +${x.more} problems`)
        if (x.problems.length === 0) lines.push("  No problems found")
      }
      lines.push("", "  ←/→ to switch · Esc to close")
    } else if (screen === "model") {
      lines = [rule, "   Select model", "   Switch between Claude models. Your pick becomes the default for new sessions. For other or", "   older models, use --model.", ""]
      const rows: string[] = s.picker ?? [
        "❯ 1. Default (recommended) ✔  Use the default model (currently Opus 5.5) · $4/$20 per Mtok",
        "  2. Opus                     Opus 5.5 · Best for everyday, complex tasks · $4/$20 per Mtok",
        "  3. Sonnet                   Sonnet 5.5 · Efficient for routine tasks · $2/$10 per Mtok",
        "  4. Haiku                    Haiku 5.5 · Fastest for quick answers · $0.10/$0.50 per Mtok",
      ]
      for (const r of rows) lines.push("   " + r)
      lines.push("", "   ◐ Medium effort (default) ←/→ to adjust", "", "   Enter to set as default · s to use this session only · Esc to cancel")
    }
    process.stdout.write("\x1b[2J\x1b[H" + lines.join("\r\n"))
  }

  draw()
  if (process.stdin.isTTY) process.stdin.setRawMode(true)
  process.stdin.setEncoding("utf8")
  process.stdin.on("data", (d: string) => {
    if (dialog) {
      if (d.includes("\r")) log({ picked: true })
      if (d === "\x1b") dialog = false
      return draw()
    }
    if (d === "\x1b") {
      log({ key: "esc", screen })
      if (screen === "usage" || screen === "status" || screen === "model") screen = "box"
      draw()
      return
    }
    for (const ch of d) {
      if (ch === "\x03") process.exit(0)
      if (screen !== "box") continue
      if (ch === "\r") {
        const t = typed.trim()
        typed = ""
        log({ command: t.startsWith("/") ? t : undefined, prompt: !t.startsWith("/") && t !== "" ? true : undefined })
        if (t === "/usage") {
          screen = "usage"
          loadingUntil = Date.now() + (state().usage?.loadingMs ?? 300)
          setTimeout(draw, (state().usage?.loadingMs ?? 300) + 20)
          // A page comes in pieces where the computer has much to do: its lower part a blink after the upper.
          if (state().usage?.modelsLaterMs) setTimeout(draw, (state().usage?.loadingMs ?? 300) + state().usage.modelsLaterMs + 20)
        } else if (t === "/status") screen = "status"
        else if (t === "/model") screen = "model"
      } else if (ch === "\x7f") typed = typed.slice(0, -1)
      else typed += ch
    }
    if (typed && typed === state().dialogOn) dialog = true
    draw()
  })
  process.stdout.on("resize", draw)
}
