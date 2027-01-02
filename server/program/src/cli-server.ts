/**
 * The commands that look after a running server: `status`, `pair`, `devices`, `way-in`, `hooks`, `self-update`, `notices`, `debug`, `reset-pairing`,
 * `stop`; and `service`, which needs none. They ask the server over its two sockets and print what it says. What gives a phone, or an agent's
 * hooks, something is for the owner's own shell only (SAFETY NS-8).
 */
import { wayInWords as noticeWords } from "../../way-in/src/index.ts"
import { FIRST_PORT } from "./port-row.ts"
import type { Ctx } from "./cli-io.ts"
import { EXIT, NO_END, SLOW_MS } from "./numbers.ts"
import { command, open, type Answer } from "./owner-client.ts"
import { lightBackground, qrForLightTerminal } from "./qr-view.ts"
import type { RefusedCause } from "./refused.ts"
import { safeLine } from "./safe-line.ts"
import { serviceFor } from "./cli-own.ts"
import type { ServiceWhat } from "./service.ts"
import { remember, forget } from "./installed.ts"

type Any = Record<string, any>
const when = (ms: number): string => new Date(ms).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })

/** Asks for a yes where somebody is there. */
async function agreed(c: Ctx, question: string, how: string): Promise<number | null> {
  if (c.yes || (await c.ask?.(question))) return null
  return c.no(EXIT.usage, `Everything is as it was. It needs your approval: ${how} --yes`, "needs_yes")
}

function wayInWords(w: Any, why?: string): string {
  const wi = w.wayIn as Any
  const at = (w.addresses as string[] | undefined) ?? []
  if (wi.kind === "on") return `the way in is on, port ${wi.port}${at.length > 0 ? `, at ${at.join(", ")}` : ""}${w.statedAddress ? `; phones are given ${w.statedAddress} as well` : ""}.`
  const says = wi.kind === "failed" ? noticeWords({ kind: "way_in_failed", port: wi.port, why: wi.why }) : (why ?? "The way in is off.")
  return says.replace(/^The /, "the ")
}

export async function runStatus(c: Ctx): Promise<number> {
  const own = await command(c.lies.commandSocket, { cmd: "status" }, SLOW_MS)
  const way = await command(c.lies.wayInSocket, { cmd: "status" }, SLOW_MS)
  if (own.kind !== "answer" && way.kind !== "answer") return c.unreachable(own.kind === "broken" ? own : way)
  const o = own.kind === "answer" ? own.answer : null
  const w = way.kind === "answer" ? (way.answer as Any) : null
  const code = o && w ? EXIT.ok : EXIT.failed
  if (c.json) {
    c.value({ running: true, server: o, wayIn: w })
    return code
  }
  const lines: string[] = []
  const s = o?.status as Any | undefined
  if (s) lines.push(`Nebrio ${s.version} runs on ${s.name} (process ${s.pid}), started ${when(s.startedAt)}.`, `its state is in ${s.state}.`)
  else lines.push("the server runs, but doesn't answer; see `nebrio logs`.")
  if (w) {
    lines.push(wayInWords(w, s?.parts?.way_in?.says))
    lines.push(w.deviceList === "broken" ? `the list of paired devices can't be read (${w.deviceListWhy}). Put it right, or unpair all with \`nebrio reset-pairing\`.` : `paired devices: ${w.devices}; ${w.liveConnections} connected now.${w.pairing ? " A pairing code is up." : ""}`)
  } else lines.push("the way in doesn't answer.")
  if (o && s) {
    // `agentWords` are whole lines, the agent's name in them.
    lines.push(s.agentWords?.claude ?? `Claude Code: ${s.agents.claude ?? "not found"}`, s.agentWords?.codex ?? `Codex: ${s.agents.codex ?? "not found"}`)
    lines.push(s.hooksPort !== null ? `hooks are heard on port ${s.hooksPort}, on this computer only.` : "hooks aren't heard.")
    lines.push(`sessions: ${s.sessions}; terminals held: ${s.terminals}; phones connected: ${s.connections}.`)
    const su = (o.selfUpdate as Any).switch as Any
    lines.push(su.available ? `updating by itself is ${su.on ? "on" : "off"}.` : `it doesn't update itself here. ${su.howToUpdate}`)
    const d = o.debugLog as Any
    if (d.on) lines.push(`the detailed log is on until ${when(d.endsAt)}.`)
    for (const [k, v] of Object.entries(s.parts as Record<string, { state: string; says?: string }>)) if (v.state === "failed" && k !== "way_in") lines.push(`a part couldn't start: ${v.says}`)
    if (Number(o.notices) > 0) lines.push(`notices: ${o.notices}; \`nebrio notices\` shows them.`)
  }
  c.done(null, lines.join("\n"))
  return code
}

/** "Orchard Phone (Larkspur L2)". */
const device = (l: Answer): string => `${typeof l.name === "string" && l.name ? l.name : "a device"}${typeof l.model === "string" && l.model ? ` (${l.model})` : ""}`

/** The way in tells the display everything, its last line too: how long a code lasts is the server's to say. */
export async function runPair(c: Ctx): Promise<number> {
  const { io, said } = c
  const agent = await c.ownShellOnly("A device can't be paired")
  if (agent !== null) return agent
  const conv = await open(c.lies.wayInSocket)
  if ("kind" in conv) return c.unreachable(conv)
  let ended = false
  const off = io.onEnd(() => {
    ended = true
    conv.close()
  })
  try {
    conv.send({ cmd: "pair" })
    const first = await conv.next(SLOW_MS)
    if (!first) return ended ? EXIT.ok : c.unreachable({ kind: "broken", says: "" })
    if (first.ok === false) return c.no(EXIT.failed, first.says)
    if (c.json) c.value({ kind: "code", link: first.link, code: first.code, expiresAt: first.expiresAt, minutes: first.minutes, appSha256: first.appSha256 })
    else {
      const qr = String(first.qr)
      const light = said.has("--light") || (!said.has("--dark") && lightBackground(io.env))
      io.out(`${(light ? qrForLightTerminal(qr) : qr).replace(/\n?$/, "\n")}\n${String(first.link)}\n\n`)
      c.done(null, [...(first.says as string[]), "Ctrl+C ends the code now."].join("\n"))
    }
    for (;;) {
      const l = await conv.next(NO_END)
      if (!l) {
        if (!ended) return c.no(EXIT.noServer, "The server went away, and the code with it. Run the command again once the server runs.", "server_not_running")
        return c.done({ kind: "ended" }, "the code is ended.")
      }
      if (l.kind === "paired") return c.done(l, `paired: ${device(l)}.${l.replacedName ? ` It takes the place of ${String(l.replacedName)}.` : ""}`)
      if (l.kind === "code_over") {
        c.done(l, String(l.says))
        return EXIT.failed
      }
    }
  } finally {
    off()
    conv.close()
  }
}

export async function runDevices(c: Ctx): Promise<number> {
  const [sub = "list", id, ...name] = c.said.words.slice(1)
  if (sub === "list") {
    const a = await c.wayIn({ cmd: "devices" })
    if (typeof a === "number") return a
    if (c.json) c.value(a)
    else {
      const list = a.devices as Any[]
      if (list.length === 0) c.done(null, "no device is paired. `nebrio pair` shows a code for one.")
      for (const d of list) c.io.out(`${d.deviceId}  ${safeLine(`${d.name} (${d.model}, ${d.platform})`)}  paired ${when(d.pairedAt)}${d.connectedNow ? "  connected now" : d.lastConnectedAt ? `  last here ${when(d.lastConnectedAt)}` : ""}\n`)
    }
    return EXIT.ok
  }
  if (sub !== "rename" && sub !== "remove") return c.usage("A device can be renamed or removed: nebrio devices rename|remove <id>. Without either, `nebrio devices` lists them.")
  if (!id || (sub === "rename") !== name.length > 0) return c.usage(sub === "rename" ? "Both are needed, the id of the device and the new name: nebrio devices rename <id> <name>" : "The id is missing; `nebrio devices` lists them: nebrio devices remove <id>")
  const no = (await c.ownShellOnly("Devices can't be changed")) ?? (sub === "remove" ? await agreed(c, `Remove ${id}? It is disconnected at once, and must pair again to come back. [y/N] `, `nebrio devices remove ${id}`) : null)
  if (no !== null) return no
  const a = await c.wayIn(sub === "rename" ? { cmd: "rename", deviceId: id, name: name.join(" ") } : { cmd: "remove", deviceId: id })
  if (typeof a === "number") return a
  return c.done(a, sub === "rename" ? `${id} is renamed.` : [`${id} is removed; its connections are closed.`, ...(a.checklist as string[])].join("\n"))
}

/** The folders beside the projects that have a yes. One is given from a device, where the wish to look arises; taken back it is here too. */
export async function runFolders(c: Ctx): Promise<number> {
  const [sub, folder, ...more] = c.said.words.slice(1)
  if (sub === undefined) {
    const a = await c.owner({ cmd: "folders" })
    if (typeof a === "number") return a
    if (c.json) c.value(a)
    else {
      const list = a.folders as Any[]
      if (list.length === 0) c.done(null, "your devices see the projects folder and no other. A phone asks when somebody wants to look into one.")
      for (const f of list) c.io.out(`${safeLine(f.folder)}  since ${when(f.since)}, asked for on ${safeLine(f.deviceName)}\n`)
    }
    return EXIT.ok
  }
  if (sub !== "take-back" || folder === undefined || more.length > 0) return c.usage("One folder at a time, written as `nebrio folders` lists it: nebrio folders take-back <folder>")
  const a = await c.owner({ cmd: "folders", takeBack: folder.length > 1 ? folder.replace(/\/+$/, "") : folder })
  if (typeof a === "number") return a
  return c.done(a, a.already ? `${folder} isn't among them; \`nebrio folders\` lists them by their whole paths.` : `${folder} is closed to your devices again.`)
}

export async function runWayIn(c: Ctx): Promise<number> {
  const [sub = "status", value, ...rest] = c.said.words.slice(1)
  const clear = c.said.has("--clear")
  const takes = { on: 0, off: 0, status: 0, address: clear ? 0 : 1 }[sub]
  if (sub === "port") return c.usage("The ports are chosen by setup, all three together: nebrio setup --port <first>")
  if (takes === undefined || rest.length > 0 || (value === undefined ? 0 : 1) !== takes || (clear && sub !== "address")) return c.usage("`nebrio way-in` is followed by on, off, status, address <host>:<port> or address --clear.")
  let cmd: Record<string, unknown> = { cmd: "status" }
  if (sub === "on" || sub === "off") cmd = { cmd: "way_in", on: sub === "on" }
  else if (sub === "address") {
    const m = /^(\[[^\]]+\]|[^:]+):(\d{1,5})$/.exec(value ?? "")
    if (!clear && !m) return c.usage(`An address for phones has a host and a port: nebrio way-in address vpn.example:${FIRST_PORT}. With --clear there is none.`)
    cmd = { cmd: "stated_address", ...(m ? { host: m[1]!.replace(/^\[|\]$/g, ""), port: Number(m[2]) } : { clear: true }) }
  }
  // Closing it is anybody's; opening it isn't.
  const no = sub === "status" || sub === "off" ? null : await c.ownShellOnly("The way in can't be opened")
  if (no !== null) return no
  const a = await c.wayIn(cmd)
  if (typeof a === "number") return a
  return c.done(a, sub === "address" ? (clear ? "phones are given the server's own addresses only." : `phones are given ${value} as well.`) : wayInWords(a))
}

export async function runHooks(c: Ctx): Promise<number> {
  const [, sub = "status", ...more] = c.said.words
  if (!["off", "on", "show", "status"].includes(sub) || more.length > 0) return c.usage("`nebrio hooks` takes one word: on, off, show or status.")
  if (sub === "status" || sub === "off") {
    const a = await c.owner({ cmd: "hooks", do: sub })
    if (typeof a === "number") return a
    if (sub === "off") return c.done(a, Number(a.removed) > 0 ? "Nebrio's hooks are out of Claude Code's settings." : "Nebrio's hooks weren't in Claude Code's settings.")
    return c.done(a, a.in ? "Nebrio's hooks are in Claude Code's settings." : "Nebrio's hooks aren't in Claude Code's settings; sessions started at the computer don't ask through the phone. `nebrio hooks show` says what would change.")
  }
  const no = sub === "on" ? await c.ownShellOnly("Hooks can't be put in") : null
  if (no !== null) return no
  const first = await c.owner({ cmd: "hooks", do: "show" })
  if (typeof first === "number") return first
  if (first.written === true) return c.done(first, "Nebrio's hooks are in Claude Code's settings already.")
  const what = String(first.says).trimEnd()
  if (sub === "show") return c.done(first, `${what}\nTo put them in: nebrio hooks on`)
  if (!c.json) c.done(null, what)
  const wait = await agreed(c, "Put them in? [y/N] ", "nebrio hooks on")
  if (wait !== null) return wait
  const a = await c.owner({ cmd: "hooks", do: "on", yes: true })
  return typeof a === "number" ? a : c.done(a, "Nebrio's hooks are in Claude Code's settings. Sessions started at the computer from now on ask through the phone too.")
}

export async function runSmall(c: Ctx): Promise<number> {
  const [cmd, sub, ...more] = c.said.words
  if (more.length > 0) return c.usage(`Those are too many words; see \`nebrio help ${cmd}\`.`)
  switch (cmd) {
    case "self-update": {
      if (sub !== "on" && sub !== "off") return c.usage("Updating by itself is either on or off: nebrio self-update on|off")
      const a = await c.owner({ cmd: "self_update", on: sub === "on" })
      return typeof a === "number" ? a : c.done(a, `updating by itself is ${sub}${a.already ? " already" : ""}.`)
    }
    case "debug": {
      if (sub !== undefined && !["off", "on", "status"].includes(sub)) return c.usage("The debug log can be switched, or looked at: nebrio debug on|off|status")
      const a = await c.owner(sub === "on" || sub === "off" ? { cmd: "debug", on: sub === "on" } : { cmd: "debug_state" })
      if (typeof a === "number") return a
      const d = a.debugLog as Any
      return c.done(a, d.on ? `the detailed log is on until ${when(d.endsAt)}.` : "the detailed log is off.")
    }
  }
  if (sub !== undefined) return c.usage(`\`nebrio ${cmd}\` takes no words; see \`nebrio help ${cmd}\`.`)
  switch (cmd) {
    case "notices": {
      const a = await c.owner({ cmd: "notices", clear: c.said.has("--clear") })
      if (typeof a === "number") return a
      const list = a.notices as { at: number; words: string }[]
      if (c.json) c.value(a)
      else for (const n of list) c.io.out(`${when(n.at)}  ${safeLine(n.words)}\n`)
      if (!c.json && (list.length === 0 || Number(a.cleared) > 0)) c.done(null, list.length === 0 ? "there are no notices." : "they are cleared.")
      return EXIT.ok
    }
    case "reset-pairing": {
      const no = (await c.ownShellOnly("Devices can't be unpaired")) ?? (await agreed(c, "Unpair every device? Each must pair again to come back. [y/N] ", "nebrio reset-pairing"))
      if (no !== null) return no
      const a = await c.wayIn({ cmd: "reset_pairing", confirm: true })
      return typeof a === "number" ? a : c.done(a, ["every device is unpaired. `nebrio pair` pairs one again.", ...((a.checklist as string[] | undefined) ?? [])].join("\n"))
    }
    default: {
      const a = await c.owner({ cmd: "stop" })
      return typeof a === "number" ? a : c.done(a, "the server is stopping; sessions keep running.")
    }
  }
}

export async function runService(c: Ctx): Promise<number> {
  const [, what, ...more] = c.said.words
  if (what === undefined || !["install", "remove", "restart", "start", "status", "stop"].includes(what) || more.length > 0) return c.usage("`nebrio service` needs one thing to do: install, remove, start, stop, restart or status.")
  const r = await serviceFor(c, what as ServiceWhat)
  if (!r.ok) return c.no(EXIT.failed, r.says, "other" as RefusedCause)
  const { state } = c.lies
  if (what === "install" && r.file) remember(state, { kind: "service", path: r.file }, c.io.now())
  if (what === "remove" && r.file) forget(state, "service", r.file)
  return c.done(r, r.says)
}
