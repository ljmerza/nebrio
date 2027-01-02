/**
 * The whole server, for real (SPEC "Tests"): the assembly on a state folder of its own, the way in on a loopback port the
 * system picks, a phone paired through the owner's socket, TLS with its certificate, the live connection; a session with
 * the made-up agent started, an ask answered, a file listed and downloaded, an upload attached, a setting changed, and
 * the session stopped; and the server stopped and started again while the session runs.
 */
import { test } from "./kit/test.ts"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { startServer } from "../src/server.ts"
import { pidAlive } from "../src/lock.ts"
import { authed, connect } from "./kit/device.ts"
import { askYes, pairedAndLive, stateOf, until, wayInPort } from "./kit/flow.ts"
import { claudeStandIn, endAllTerminals, freePort, makeWorld, serverOptions, standInProcesses } from "./kit/scratch.ts"

test("the whole server: pair, start a session, answer its ask, list and download a file, attach an upload, change a setting; restart the server under the running session: the phone reconnects and nothing is lost; end the session", async () => {
  const w = makeWorld()
  const claude = claudeStandIn(w)
  const options = serverOptions(w, { ports: { wayIn: await freePort(), hooks: 0, web: null }, programs: { claude, codex: null }, computer: standInProcesses() })
  let r = await startServer(options)
  assert.ok(r.ok)
  let s = r.ok ? r.server : null!
  try {
    // ---- pairing through the owner's socket, TLS with the device's certificate, the live connection
    const { phone, live } = await pairedAndLive(s)
    assert.equal(live.snapshot.deviceId, phone.deviceId)
    assert.equal(live.snapshot.server.serverId, s.status().serverId)
    assert.deepEqual(live.snapshot.server.speaks, [1])
    assert.equal(live.snapshot.devices.length, 1)
    assert.equal(live.snapshot.server.projectsFolder, path.join(w.home, "projects"))

    // ---- a session with the made-up agent
    const folder = path.join(w.home, "projects", "orchard")
    fs.mkdirSync(folder)
    fs.writeFileSync(path.join(folder, "NOTES.md"), "# Orchard\napples and pears\n")
    const started = await askYes(live, "session.start", { folder, agent: "claude_code", caution: "ask", firstMessage: { messageId: "msg-first", text: "good morning", attachments: [] } }, 60_000)
    assert.ok(started.ok, JSON.stringify(started))
    const sid: string = started.ok.sessionId
    const card = await live.wait((f) => f.type === "session_changed" && f.session.id === sid && f.session.place === "own_terminal", 20_000, true)
    assert.equal(card.session.project.folder, folder)
    assert.equal(card.session.control, "types")

    await until(() => fs.readFileSync(path.join(w.claudeConfigDir, "projects", folder.replace(/[^A-Za-z0-9]/g, "-"), `${sid}.jsonl`), "utf8").includes("Seen to: good morning"), "its first turn")
    await until(() => stateOf(s, sid) === "at_rest", "it at rest after its first turn")

    // ---- an ask, answered from the phone
    const sent = await live.ask("message.send", { sessionId: sid, messageId: "msg-ask", text: "please ask before you touch anything", attachments: [] })
    assert.equal(sent.ok?.delivered, "typed", JSON.stringify(sent))
    const asking = await live.wait((f) => f.type === "session_changed" && f.session.id === sid && f.session.asks.length > 0, 20_000, true)
    const ask = asking.session.asks[0]
    assert.equal(ask.kind, "tool")
    assert.equal(ask.tool, "Bash")
    const answered = await live.ask("ask.answer", { sessionId: sid, askId: ask.id, digest: ask.digest, reply: { kind: "allow_once" }, via: "app" })
    assert.equal(answered.ok?.settled.outcome, "allowed_once", JSON.stringify(answered))
    await until(() => fs.existsSync(path.join(folder, "asked.txt")), "the agent to go on after the yes")
    await until(() => {
      const last = live.frames.filter((f) => f.type === "session_changed" && f.session.id === sid).at(-1)
      return last && last.seq > answered.seq && last.session.state.kind === "at_rest" && last.session.asks.length === 0 && stateOf(s, sid) === "at_rest"
    }, "the turn to end after the yes")

    // ---- a file listed and downloaded
    const listed = await live.ask("files.list", { path: folder, hidden: false, foldersOnly: false })
    assert.ok(listed.ok, JSON.stringify(listed))
    const names = listed.ok.entries.map((e: { name: string }) => e.name)
    assert.ok(names.includes("NOTES.md") && names.includes("asked.txt"), names.join(","))
    const dl = await authed(phone, "GET", `/v1/files/content?path=${encodeURIComponent(path.join(folder, "NOTES.md"))}`)
    assert.equal(dl.status, 200)
    assert.equal(dl.body.toString(), "# Orchard\napples and pears\n")

    // ---- an upload, attached to a message
    const uploadId = "up-5e1d0c"
    const up = await authed(phone, "PUT", `/v1/uploads/${uploadId}`, "a list of trees\n", { "content-type": "text/plain", "x-file-name": "trees.txt" })
    assert.equal(up.status, 200, up.body.toString())
    const upName = (up.json() as { name: string }).name
    const withFile = await live.ask("message.send", {
      sessionId: sid, messageId: "msg-file", text: "read the attached list", attachments: [{ kind: "upload", uploadId, name: upName, size: 16, picture: false }],
    })
    assert.equal(withFile.ok?.delivered, "typed", JSON.stringify(withFile))
    assert.deepEqual(withFile.ok.missing, [])
    const transcript = await until(() => {
      const dir = path.join(w.claudeConfigDir, "projects")
      for (const d of fs.readdirSync(dir)) {
        const f = path.join(dir, d, `${sid}.jsonl`)
        if (fs.existsSync(f) && fs.readFileSync(f, "utf8").includes("read the attached list")) return fs.readFileSync(f, "utf8")
      }
      return null
    }, "the message with its file to reach the agent")
    const typed = transcript.split("\n").find((l) => l.includes("read the attached list"))!
    const attachedPath = /\/[^\s"\\]*attachments\/up-5e1d0c\/[^\s"\\]+/.exec(typed)?.[0]
    assert.ok(attachedPath, `the agent was told where the file is: ${typed.slice(0, 300)}`)
    assert.equal(fs.readFileSync(attachedPath, "utf8"), "a list of trees\n")

    // ---- a setting changed: every device hears it
    const changed = await live.ask("settings.change", { setting: "continue_after_signin", on: false })
    assert.deepEqual(changed.ok, { done: true, already: false })
    const told = await live.wait((f) => f.type === "settings_changed", 10_000, true)
    assert.equal(told.settings.continueAfterSignIn, false)
    assert.equal(s.storage.settings.get().continueAfterSignIn, false)

    // ---- the server stops and starts again while the session runs
    const terminal = s.watcher.get(sid)!.terminalId!
    const agentPid = s.terminals.tracker(terminal)!.client.info.pid!
    const before = s.status().serverId
    const port = wayInPort(s)
    const closed = live.closed
    await s.stop()
    assert.equal(await closed, 4110, "every phone is told the server is restarting")
    assert.ok(pidAlive(agentPid), "the session's agent runs on while the server is down")
    r = await startServer({ ...options, ports: { ...options.ports, wayIn: port } })
    assert.ok(r.ok)
    s = r.ok ? r.server : null!
    assert.equal(s.status().serverId, before)
    const again = await connect(phone)
    assert.notEqual(again.snapshot.bootId, live.snapshot.bootId)
    const back = await until(() => again.frames.concat([again.snapshot]).flatMap((f) => (f.type === "snapshot" ? f.sessions : f.type === "session_changed" ? [f.session] : [])).find((x: any) => x.id === sid && x.place === "own_terminal"), "the session to be found again")
    assert.equal(back.control, "types")
    assert.equal(s.watcher.get(sid)?.terminalId, terminal, "the same held terminal")
    assert.equal(again.snapshot.settings.continueAfterSignIn, false, "the setting is kept")
    assert.equal(again.snapshot.devices.length, 1)
    // Nothing lost: the conversation so far, and the session still takes messages.
    const chat = await again.ask("chat.follow", { conversation: { sessionId: sid } })
    assert.ok(chat.ok, JSON.stringify(chat))
    const texts = chat.ok.entries.map((e: any) => e.text ?? e.markdown ?? "").join("\n")
    for (const t of ["Seen to: please ask", "please ask before you touch anything", "read the attached list"]) assert.ok(texts.includes(t), `${t} in ${texts.slice(0, 400)}`)
    // Which of them the phone sent is known over the restart too, a session's first message among them (§6.5: `messageId`).
    const people = chat.ok.entries.filter((e: any) => e.kind === "person")
    assert.deepEqual(people.map((e: any) => [e.messageId, e.from]), [["msg-first", "phone"], ["msg-ask", "phone"], ["msg-file", "phone"]])
    // A file that went with one is what it was sent as, not a path behind the words.
    const fileMessage = people.find((e: any) => e.messageId === "msg-file") as any
    assert.deepEqual([fileMessage.text, fileMessage.attachments], ["read the attached list", [{ kind: "upload", uploadId, name: upName, size: 16, picture: false }]])
    assert.ok(!fs.readFileSync(path.join(w.state, "sent-messages.json"), "utf8").includes("morning"), "their words aren't kept")
    // The watcher looks at the held terminal's screen once it is found again: a moment later the session is at rest.
    await until(() => stateOf(s, sid) === "at_rest", `the session at rest after the restart (${JSON.stringify(s.watcher.get(sid)?.summary.state)})`)
    const after = await again.ask("message.send", { sessionId: sid, messageId: "msg-after", text: "still there?", attachments: [] })
    assert.equal(after.ok?.delivered, "typed", JSON.stringify(after))
    await until(() => fs.readFileSync(path.join(w.claudeConfigDir, "projects", folder.replace(/[^A-Za-z0-9]/g, "-"), `${sid}.jsonl`), "utf8").includes("Seen to: still there?"), "the agent's reply after the restart")

    // ---- the session stopped
    const ended = await askYes(again, "session.end", { sessionId: sid }, 30_000)
    assert.ok(ended.ok, JSON.stringify(ended))
    await until(() => !pidAlive(agentPid), "the agent to end")
    again.close()
  } finally {
    await s.stop()
    await endAllTerminals(w.state)
    w.done()
  }
})
