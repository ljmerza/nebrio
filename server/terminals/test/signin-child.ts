/**
 * A server in a process of its own, for the sign-ins' tests: it runs a made-up sign-in, shows it to a phone of its own that types a word, says on its
 * standard output only what the test needs, and waits to be killed. Whatever else it prints would be a log.
 *
 *   node test/signin-child.ts <dir> <control socket> <made-up program> <word to type, in hex>
 */
import { createSignInTerminals } from "../src/signin.ts"

const [dir, control, program, word] = process.argv.slice(2) as [string, string, string, string]
const signIns = createSignInTerminals({ dir })
const s = await signIns.start({ attemptId: "sa-1", agent: "claude_code", program: process.execPath, args: [program], folder: dir, hosts: [], baseEnv: { PATH: "/usr/bin:/bin" }, env: { FAKE_CONTROL: control, PLAIN_COOKED: "1" } })
let closed = false
const { end } = signIns.view("sa-1")!({ connectionId: "c", deviceId: "phone-1", send() {}, unsentBytes: () => 0, close: () => void (closed = true) })
await new Promise((r) => setTimeout(r, 300))
end.frame(JSON.stringify({ type: "terminal.input", data: Buffer.from(word, "hex").toString("utf8") }))
process.stdout.write(`up ${s.attemptId} ${closed}\n`)
setInterval(() => {}, 1_000)
