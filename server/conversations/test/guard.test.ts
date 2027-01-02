/**
 * The text guards (DESIGN 6.3) wherever an entry's type says `ShortText`: mask, then clean, then cut.
 */
import { test } from "node:test"
import assert from "node:assert/strict"
import * as fs from "node:fs"
import * as path from "node:path"
import { KEY_SHAPES } from "../src/key-shapes.ts"
import { clean, cut, HIDDEN, holdsSecret, mask, shortText } from "../src/guard.ts"
import { OUTPUT_TAIL } from "../src/limits.ts"
import { outputTail } from "../src/derive.ts"
import { jsonl, readWhole, tempDir } from "./helpers.ts"
import { workedMs } from "../../codec/src/testing/index.ts"

const RLO = String.fromCodePoint(0x202e)
const ZWSP = String.fromCodePoint(0x200b)

test("VS-17: secret-looking text is masked before cutting, so a key cut in half is never shown", () => {
  const key = "sk-ant-api03-" + "AbCdEf0123456789".repeat(4)
  const text = "x".repeat(150) + " " + key + " " + "y".repeat(60)
  const s = shortText(text, 200)
  assert.equal(s.covered, true)
  assert.equal(s.cut, true)
  assert.ok(!s.text.includes("AbCdEf"), s.text)
  // Cut first and the half key would have been kept: that's what masking first prevents.
  assert.ok(cut(text, 200).text.includes("sk-ant-api03-AbCd"))
})

/** Letters and digits that spell nothing: `n` of them out of those a kind uses. */
const some = (n: number, of = "b7Kq2Zx9Fw4Tn6Rc"): string => Array.from({ length: n }, (_, i) => of[(i * 5 + 3) % of.length]).join("")

test("masking: the shapes of keys, tokens, Authorization, credentials in addresses, e-mail, secret names", () => {
  const cases: [string, string][] = [
    ["curl -H 'Authorization: Bearer abc.def.ghi' x", `curl -H 'Authorization: Bearer ${HIDDEN}' x`],
    ["git clone https://priya:quince77@attic.example.org/r.git", `git clone https://${HIDDEN}@attic.example.org/r.git`],
    [`export GITHUB_TOKEN=ghp_${some(36)}`, `export GITHUB_TOKEN=${HIDDEN}`],
    ["mail priya@example.org now", `mail ${HIDDEN} now`],
    [`aws AKIA${some(16, "Q7XJ2MKT5RBN9WDH")}`, `aws ${HIDDEN}`],
    ['{"password": "damson jam"}', `{"password": "${HIDDEN}"}`],
    ["password='damson and quince' next", `password='${HIDDEN}' next`],
    ['db_password: "it\'s damson \\"jam\\"", user: "priya"', `db_password: "${HIDDEN}", user: "priya"`],
    ['"{\\"password\\": \\"damson jam\\", \\"user\\": \\"priya\\"}"', `"{\\"password\\": \\"${HIDDEN}\\", \\"user\\": \\"priya\\"}"`],
    ['secret = "damson jam and no end\nnext line', `secret = "${HIDDEN}\nnext line`],
    ["password: damson jam", `password: ${HIDDEN} jam`],
    ['"token": "48213796"', `"token": "${HIDDEN}"`],
    ["access_token_count_secret=48213", `access_token_count_secret=${HIDDEN}`],
    ["plain words stay", "plain words stay"],
  ]
  for (const [i, o] of cases) assert.equal(mask(i).text, o, i)
  assert.equal(mask("-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----").text, HIDDEN)
})

test("every kind of key is covered from the length at which it is taken for one, wherever it stands", () => {
  const hex = (n: number) => some(n, "a93f04bd7c61e825")
  const capitals = (n: number) => some(n, "Q7XJ2MKT5RBN9WDH")
  const keys = [
    `4b1d${some(38)}`, `A3-${capitals(6)}-${capitals(11)}-${capitals(5)}-${capitals(5)}-${capitals(5)}`, `ABSK${some(16)}`, `AGE-SECRET-KEY-1${some(16, "QPZRY9X8GF2TVDW0")}`, `AIza${some(16)}`, `AKCp${some(16)}`,
    ...["A3TK", "ABIA", "ACCA", "AKIA", "ASIA"].map((x) => x + capitals(16)), `API-${capitals(26)}`, `CLOJARS_${some(16)}`, `EAAA${some(16)}`, `EAAC${some(16)}`, `EZAK${some(16)}`, `EZTK${some(16)}`,
    `FLWPUBK_TEST-${hex(8)}`, `FLWSECK_TEST-${hex(8)}`, `GR1348941${some(10)}`, `HRKU-AA${some(16)}`, `LTAI${some(10)}`, `PMAK-${hex(16)}`, `SG.${some(16)}`, `ZXlK${some(16)}`, `_gitlab_session=${some(16)}`,
    `api_org_${some(16, "bKqZxFwTnRc")}`, `bedrock-api-key-${some(16)}`, `cmVmd${some(16)}`, `dapi${hex(16)}`, `doo_v1_${hex(16)}`, `dop_v1_${hex(16)}`, `dor_v1_${hex(16)}`, `dp.pt.${some(16)}`, `dt0c01.${some(16)}`,
    `duffel_live_${some(16)}`, `eyJrIjoi${some(16)}`, `fio-u-${some(16)}`, `fm1a_${some(16)}`, `fm2_${some(16)}`, `fo1_${some(16)}`, ...["gho", "ghp", "ghr", "ghs", "ghu"].map((x) => `${x}_${some(16)}`), `github_pat_${some(16)}`,
    ...["glagent", "glcbt", "gldt", "glffct", "glft", "glimt", "gloas", "glpat", "glptt", "glrt", "glsoat"].map((x) => `${x}-${some(10)}`), `glc_${some(16)}`, `glsa_${some(16)}`, `hf_${some(16, "bKqZxFwTnRc")}`, `hvb.${some(16)}`, `hvs.${some(16)}`,
    `ico-${some(16)}`, `lin_api_${some(16)}`, `npm_${some(16)}`, `ntn_${some(16)}`, `ops_eyJ${some(16)}`, `p8e-${some(16)}`, `pat${some(14)}.${hex(16)}`, `pat.${some(22)}.${some(16)}`, `pk_live_${some(8)}`, `pnu_${some(16)}`, `pplx-${some(16)}`,
    `pscale_oauth_${some(16)}`, `pscale_pw_${some(16)}`, `pscale_tkn_${some(16)}`, `pul-${hex(16)}`, `pypi-${some(16)}`, `rdme_${some(16)}`, `rk_prod_${some(8)}`, `rubygems_${hex(16)}`, `s-s4t2af-${hex(16)}`, `s.${some(24)}`, `sgp_${hex(16)}`,
    `sha256~${some(16)}`, `shippo_live_${hex(16)}`, ...["shpat", "shpca", "shppa", "shpss"].map((x) => `${x}_${hex(16)}`), `sk-${some(16)}`, `sk-ant-${some(12)}`, `sk_test_${some(8)}`, `sm_aat_${some(8)}`, `sm_pat_${some(8)}`, `sm_sat_${some(8)}`,
    `sntrys_${some(16)}`, `sntryu_${some(16)}`, `sq0atp-${some(11)}`, `tk-us-${some(16)}`, `v1.0-${hex(16)}`, `xapp-${some(8)}`, `xkeysib-${hex(16)}`, ...["a", "b", "e", "o", "p", "r", "s"].map((x) => `xox${x}-${some(8)}`), `xoxe.xoxp-${some(8)}`,
    `sc_${some(5)}.${hex(4)}.acc_${hex(10)}.${some(16)}`, `${some(14)}.atlasv1.${some(16)}`, `${some(6)}_${some(29)}_mmk`, `158273940615283|${some(16)}`, `${some(3)}4Q~${some(16)}`,
    `https://hooks.slack.com/services/${some(16)}`, `https://attic.webhook.office.com/webhookb2/${some(16)}`,
  ]
  const met = new Set<RegExp>()
  for (const key of keys) {
    assert.ok(holdsSecret(key), key)
    for (const [before, after] of [["", ""], ["use ", " now"], ["x='", "'"], ["(", ")"], ["https://attic.example.org/?k=", "&on=1"]]) {
      const got = mask(`${before}${key}${after}`)
      assert.ok(got.covered && !got.text.includes(key.slice(-8)), `${before}${key}${after} -> ${got.text}`)
    }
    for (const shape of KEY_SHAPES) if (key.search(shape) >= 0) met.add(shape)
  }
  assert.deepEqual(KEY_SHAPES.filter((s) => !met.has(s)).map(String), [], "each shape has a key here")
})

test("what only begins like a key is left as it is: words, headings, versions, short hashes", () => {
  for (const plain of [
    "4b1d9e2 Prune the hedge", "AKIAH", "API-REFERENCE", "ASIA-PACIFIC", "curl -s https://attic.example.org:8443/x",
    "curl -u name https://attic.example.org/", "dapi-client", "ghp_", "glft-ing", "hf_hub", "npm_config_cache", "pat.match(line)", "pul-up",
    "s.trim()", "SG.rows", "sha256~", "sk-learn", "the task-runner of the desk-lamp", "v1.0-beta", "xoxo-kiss",
  ]) assert.deepEqual(mask(plain), { text: plain, covered: false }, plain)
})

test("how many tokens a model used is no secret", () => {
  const counts = [
    '{"cache_read_input_tokens":903114,"input_tokens":77,"output_tokens":2658}', "the hymn took cached_tokens: 8_100 and reasoning_tokens: 640", "MAX_THINKING_TOKENS=31999",
    "pruning: tokensPerTree = 5.25k", "(tokenUsage: 3M)", "tokensLeft=118", "token-limit = 750K",
  ]
  for (const said of counts) assert.deepEqual(mask(said), { text: said, covered: false }, said)
  // A word where the number should be, a number under the name of a single token, and a count under a name that has a key in it.
  const hidden = { "tokens=medlar-in-march": "tokens=", "token = 905512": "token = ", "secret_tokens: 31077": "secret_tokens: " }
  for (const [said, stays] of Object.entries(hidden)) assert.equal(mask(said).text, `${stays}${HIDDEN}`, said)
})

test("what looks random is covered as TruffleHog 2 does it: in runs of more than 20 characters, more than 3 bits in each of hexadecimal, more than 4.5 of Base64", () => {
  const plain = [
    // Twenty are one too few; of eight signs, each as often as the others, a character holds three bits and no more.
    "9d2c7be1f04a86355e1c", "0f1e2d3c0f1e2d3c0f1e2d3c0f1e2d3c",
    // What people are to copy: a container's id, a session's, a folder of ours. And long names of things.
    "docker rm 3f9b27c0e81d", "claude --resume 0a1b2c3d-1111-4aaa-8bbb-9e8f7a6b5c4d", "agent-folders/claude_code/ac-232d16ce7237",
    "mcp__orchard-ledger__list_all_trees_2026", "/srv/orchard/server/conversations/test/helpers", "ab-".repeat(20), "abcdefghijklmnopqrstuv",
  ]
  for (const said of plain) assert.deepEqual(mask(said), { text: said, covered: false }, said)
  const random = ["9d2c7be1f04a86355e1cb", "4b1f0c9a7e2d83564b1f0c9a7e2d83569d2c7be1", "Qm7xT2vLr9Zk4WcJ8hNf3YbG6sDpAe5R", "k3J+u/Rz81=tVbXo5Wq7LcM2yHe9QdSf"]
  for (const said of random) assert.equal(mask(`pick ${said}, then rest`).text, `pick ${HIDDEN}, then rest`, said)
  // As a name none of them is a secret for sure: files are called so.
  assert.ok(random.every((said) => !holdsSecret(said)))
})

test("curl's option for a name and a password: the password is covered, the name stays", () => {
  assert.equal(mask("curl -s -u priya:quince7 https://attic.example.org/x").text, `curl -s -u priya:${HIDDEN} https://attic.example.org/x`)
  assert.equal(mask("curl --user 'priya:quince7' x").text, `curl --user 'priya:${HIDDEN}' x`)
  assert.equal(mask("-----BEGIN PGP PRIVATE KEY BLOCK-----\nabc\n-----END PGP PRIVATE KEY BLOCK-----").text, HIDDEN)
})

test("the value of an option whose name says it is secret is covered after = and after a space, and nothing beside it", () => {
  const H = HIDDEN
  const cases: [string, string][] = [
    ["run --token abc -v", `run --token ${H} -v`],
    ["run --token=abc -v", `run --token=${H} -v`],
    ["run --token 'plum fig' -v", `run --token '${H}' -v`],
    ['run --api-key="plum fig" -v', `run --api-key="${H}" -v`],
    ["run --client-secret x1;ls", `run --client-secret ${H};ls`],
    ["run -password quince7 | tee log", `run -password ${H} | tee log`],
    ["run --accessToken a --passphrase b --db-password c", `run --accessToken ${H} --passphrase ${H} --db-password ${H}`],
    ["run --password two\\ words on", `run --password ${H} on`],
    ["run --token \\\n  abc on", `run --token \\\n  ${H} on`],
    ["run --password -x9 on", `run --password ${H} on`],
    // As a list, and inside another command's quotes.
    ['["run","--token","abc","on"]', `["run","--token","${H}","on"]`],
    ['sh -c "run --token abc" && echo "all done"', `sh -c "run --token ${H}" && echo "all done"`],
    ['sh -c "run --token \\"plum fig\\" on"', `sh -c "run --token \\"${H}\\" on"`],
    ['run --token "cut off in the mid', `run --token "${H}`],
    ["curl -H 'Authorization: Bearer abc' u", `curl -H 'Authorization: Bearer ${H}' u`],
    ["curl --header \"Authorization: Digest user=me, r=abc\" u", `curl --header "Authorization: ${H}" u`],
  ]
  for (const [i, o] of cases) {
    assert.deepEqual(mask(i), { text: o, covered: true }, i)
    assert.equal(mask(o).text, o, "covered once more it is the same")
  }
  // No value, another option, another command, a place, a number: nothing of these is a secret.
  for (const plain of ["a token abc", "docker login --password-stdin registry.example.org", "run --max-tokens 4096", "run --no-password on", "run --token", "run --token --verbose", "run --token -v", "run --token-file /run/token", "run --token\nls -la", "run --tokenizer small", "x--token abc"])
    assert.deepEqual(mask(plain), { text: plain, covered: false }, plain)
  // A short text shows it so, too: covered before it is cut.
  assert.deepEqual(shortText("run --token abcdefghij", 14), { text: "run --token ⟦…", cut: true, covered: true, cleaned: false })
  // However long, it takes no time: what a command is may be a stranger's.
  const began = workedMs()
  for (const long of [" --pass-pass", "--token ", "--token \"", "--token \\\"", "--token a\"", "-H 'authorization: "]) mask(long.repeat(20_000))
  assert.ok(workedMs() - began < 2000)
})

test("VS-2: cleaning: invisible, control and direction characters made visible; piled-up marks dropped; one line", () => {
  const c = clean(`a${RLO}b${ZWSP}c\u0007d\ne` + "o" + "́".repeat(6))
  assert.equal(c.cleaned, true)
  assert.equal(c.text, "a⟨U+202E⟩b⟨U+200B⟩c⟨U+0007⟩d eó́")
  assert.equal(clean("plain").cleaned, false)
  // Accents as marks of their own, and scripts that write vowels and tones so: Vietnamese, Hindi, Thai, Hebrew with points, Burmese.
  for (const t of ["cafe\u0301", "Vie\u0323\u0302t", "\u0939\u093f\u0928\u094d\u0926\u0940", "\u0e17\u0e35\u0e48", "\u05e9\u05c1\u05b8\u05dc\u05d5\u05b9\u05dd", "\u1019\u103c\u103d\u1031\u1037"])
    assert.deepEqual(clean(t), { text: t, cleaned: false })
  assert.equal(clean("\u0e01" + "\u0e4a".repeat(9)).text, "\u0e01" + "\u0e4a".repeat(4))
  const s = shortText(`Ran ${RLO}gnp.exe`, 200)
  assert.deepEqual(s, { text: "Ran ⟨U+202E⟩gnp.exe", cut: false, covered: false, cleaned: true })
  assert.equal(cut("🌳".repeat(10), 5).text, "🌳🌳🌳🌳…", "never splits a pair")
})

test("every ShortText in entries is guarded: summaries, failures, purposes, reports, asks", async () => {
  const t = await tempDir("guarded")
  try {
    const at = { agent: "claude_code" as const, sessionId: "g", path: path.join(t.dir, "g.jsonl") }
    const secret = "ghp_" + "a1B2".repeat(10)
    const long = "word ".repeat(100)
    fs.writeFileSync(
      at.path,
      jsonl([
        { type: "user", uuid: "u", message: { role: "user", content: "go" } },
        { type: "assistant", uuid: "a", parentUuid: "u", message: { id: "m", content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: `curl -H "Authorization: token ${secret}" ${RLO}x ${long}` } }] } },
        { type: "user", uuid: "r", parentUuid: "a", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: `Exit code 1\nfailed with ${secret}`, is_error: true }] }, toolUseResult: `Error: Exit code 1\nfailed with ${secret}\n${"out ".repeat(3000)}${secret}` },
        { type: "assistant", uuid: "b", parentUuid: "r", message: { id: "m2", content: [{ type: "tool_use", id: "t2", name: "Agent", input: { description: `Use ${secret}${ZWSP}`, prompt: "x" } }] } },
        { type: "user", uuid: "s", parentUuid: "b", message: { role: "user", content: [{ type: "tool_result", tool_use_id: "t2", content: "done" }] }, toolUseResult: { agentId: "ag1", content: [{ type: "text", text: `Report with ${secret} ${long}` }], totalTokens: 9 } },
        { type: "assistant", uuid: "c", parentUuid: "s", message: { id: "m3", content: [{ type: "tool_use", id: "t3", name: "AskUserQuestion", input: { questions: [{ question: `Send ${secret}?` }] } }] } },
      ]),
    )
    const r = await readWhole(at)
    const json = JSON.stringify(r.deriver.entries())
    assert.ok(!json.includes("a1B2a1B2"), "no secret anywhere in the entries")
    const run = r.deriver.entries().find((e) => e.kind === "tool" && e.tool === "Bash")!
    assert.ok(run.kind === "tool")
    assert.deepEqual([run.summary.covered, run.summary.cleaned, run.summary.cut], [true, true, true])
    assert.equal(run.failure?.text, "Exit code 1")
    assert.ok(run.output && run.output.cutAtStart && run.output.text.length === OUTPUT_TAIL && run.output.totalChars! > OUTPUT_TAIL)
    const helper = r.deriver.entries().find((e) => e.kind === "helper")!
    assert.ok(helper.kind === "helper" && helper.purpose.covered && helper.purpose.cleaned && helper.report?.covered && helper.report.cut)
    const ask = r.deriver.entries().find((e) => e.kind === "ask")!
    assert.ok(ask.kind === "ask" && ask.short.covered)
  } finally {
    await t.cleanup()
  }
})

test("an output's end: masked before cutting, never starting with half a character", () => {
  const key = "sk-" + "K".repeat(40)
  const text = "a".repeat(OUTPUT_TAIL - 20) + "\n" + key + "🌳".repeat(10)
  const o = outputTail("x".repeat(100) + text)
  assert.ok(!o.text.includes("KKKK"))
  assert.equal(o.cutAtStart, true)
  const odd = outputTail("🌳".repeat(OUTPUT_TAIL))
  assert.ok(!/^[\uDC00-\uDFFF]/.test(odd.text))
})

test("a text made to hold the masker up is masked in one go, not in minutes", () => {
  // Each of these took minutes at this length while a run was looked at anew from every word in it. Counted is this process's own work, not the time that passes.
  const LONG = 200_000
  const before = process.cpuUsage()
  for (const bit of ["-----BEGIN ", "--token \\\"", "--token-", "0Q~", "4b1d", "a-", "a-b ", "a.b", "a:b@", "a@", "a@b-", "aa://b:", "ab.", "curl -u ", "eyJ-", "eyJabcdefgh.", "pat.", "sc_abcde.", "token "]) {
    const text = bit.repeat(LONG / bit.length)
    mask(text)
    holdsSecret(text)
    // The key behind it is hidden all the same.
    assert.ok(!mask(`${text} API_KEY=quince7quince7`).text.includes("quince7"), bit)
  }
  const used = process.cpuUsage(before)
  assert.ok((used.user + used.system) / 1e6 < 30, `${(used.user + used.system) / 1e6} s of work`)
})

test("what begins later in a run, or right behind something hidden, is hidden too", () => {
  for (const [text, hidden] of [
    ["--a-token=abcd", `--a-token=${HIDDEN}`],
    ["x-y@a.org-z@b.org", `${HIDDEN}${HIDDEN}`],
    [`x-eyJ${"a".repeat(8)}.${"b".repeat(8)}.${"c".repeat(8)} z`, `x-${HIDDEN} z`],
    ["a@b.co1 a@.org a@b.c", "a@b.co1 a@.org a@b.c"],
    ['{"db_password" : "quince7"}', `{"db_password" : "${HIDDEN}"}`],
    ["token=abc", "token=abc"],
  ] as const) assert.equal(mask(text).text, hidden)
})
