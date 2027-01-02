import { test } from "node:test"
import assert from "node:assert/strict"
import { jsonRemove, jsonSet, JsonEditError, parseJsonc, placeAt } from "../src/text/jsonc.ts"

const SETTINGS = `{
  // The person's own notes stay where they are.
  "model": "opus", // chosen in March
  "permissions": {
    "allow": [
      "Bash(npm test *)",
      "Read(~/notes/**)"
    ],
    /* asks first */
    "defaultMode": "default"
  },
  "env": { "ANTHROPIC_AUTH_TOKEN": "sk-ant-abcdefghijklmnop" },
  "theme": "dark",
}
`

function value(text: string): unknown {
  const root = parseJsonc(text)
  assert.ok(root, "parses")
  return root.value
}

test("JSONC: comments, trailing commas and a byte-order mark are read; values keep their places", () => {
  const root = parseJsonc("\uFEFF" + SETTINGS)
  assert.ok(root)
  assert.deepEqual(root.value, {
    model: "opus",
    permissions: { allow: ["Bash(npm test *)", "Read(~/notes/**)"], defaultMode: "default" },
    env: { ANTHROPIC_AUTH_TOKEN: "sk-ant-abcdefghijklmnop" },
    theme: "dark",
  })
  const n = placeAt(root, ["permissions", "allow", 1])!
  assert.equal(("\uFEFF" + SETTINGS).slice(n.start, n.end), '"Read(~/notes/**)"')
})

test("JSONC: broken files are refused, never half read", () => {
  for (const bad of ["{", '{"a": }', '{"a": 1 "b": 2}', '{"a": 1, "a": 2}', "{/* open", "[1,,2]", '{"a": tru}', "", "{} x", '{"a":"\u0001"}']) {
    assert.equal(parseJsonc(bad), null, bad)
  }
  const deep = "[".repeat(500) + "]".repeat(500)
  assert.equal(parseJsonc(deep), null)
  const proto = value('{"__proto__": {"x": 1}}') as Record<string, unknown>
  assert.equal(Object.getPrototypeOf(proto), Object.prototype)
  assert.deepEqual(Object.keys(proto), ["__proto__"])
})

test("AS-23: changing one value changes only that span; comments, order and layout stay", () => {
  const out = jsonSet(SETTINGS, ["model"], "sonnet")
  assert.equal(out, SETTINGS.replace('"model": "opus"', '"model": "sonnet"'))
  const out2 = jsonSet(SETTINGS, ["permissions", "defaultMode"], "plan")
  assert.equal(out2, SETTINGS.replace('"defaultMode": "default"', '"defaultMode": "plan"'))
})

test("AS-23: a new key goes in as the last member, indented like its neighbours, past a comment on the line", () => {
  const out = jsonSet(SETTINGS, ["effortLevel"], "high")
  assert.deepEqual((value(out) as Record<string, unknown>).effortLevel, "high")
  assert.ok(out.includes('  "theme": "dark",\n  "effortLevel": "high"\n}'), out)
  // A member followed by a comment and no comma.
  const t = '{\n  "a": 1 // one\n}\n'
  assert.equal(jsonSet(t, ["b"], 2), '{\n  "a": 1, // one\n  "b": 2\n}\n')
  // Nested objects made on the way.
  const t2 = jsonSet('{\n    "x": true\n}\n', ["modelSettings", "opus", "effortLevel"], "low")
  assert.equal(t2, '{\n    "x": true,\n    "modelSettings": {\n        "opus": {\n            "effortLevel": "low"\n        }\n    }\n}\n')
  // An empty file object, and a one-line object.
  assert.equal(jsonSet("{}", ["a"], 1), '{\n  "a": 1\n}')
  assert.equal(jsonSet('{ "a": 1 }', ["b"], [1, 2]), '{ "a": 1, "b": [1,2] }')
  // Windows line ends are kept.
  assert.equal(jsonSet('{\r\n  "a": 1\r\n}\r\n', ["b"], 2), '{\r\n  "a": 1,\r\n  "b": 2\r\n}\r\n')
})

test("AS-23: removing a key removes its line and comma, nothing else", () => {
  const out = jsonRemove(SETTINGS, ["theme"])
  assert.equal(out, SETTINGS.replace('  "theme": "dark",\n', ""))
  const v = value(out) as Record<string, unknown>
  assert.equal(v.theme, undefined)
  // The last member: the comma before it goes.
  const t = '{\n  "a": 1,\n  "b": 2\n}\n'
  assert.equal(jsonRemove(t, ["b"]), '{\n  "a": 1\n}\n')
  assert.equal(jsonRemove(t, ["a"]), '{\n  "b": 2\n}\n')
  assert.equal(jsonRemove('{"a":1,"b":2}', ["a"]), '{"b":2}')
  assert.equal(jsonRemove(t, ["zz"]), t)
  // Comments around stay.
  const out2 = jsonRemove(SETTINGS, ["permissions", "defaultMode"])
  assert.ok(out2.includes("/* asks first */"))
  assert.deepEqual((value(out2) as { permissions: unknown }).permissions, { allow: ["Bash(npm test *)", "Read(~/notes/**)"] })
})

test("AS-23: arrays: append, replace and remove items", () => {
  const out = jsonSet(SETTINGS, ["permissions", "allow", 2], "Bash(git status)")
  assert.ok(out.includes('      "Read(~/notes/**)",\n      "Bash(git status)"\n    ],'), out)
  const out2 = jsonSet(SETTINGS, ["permissions", "allow", 0], "Bash(make proofs *)")
  assert.equal(out2, SETTINGS.replace('"Bash(npm test *)"', '"Bash(make proofs *)"'))
  const out3 = jsonRemove(SETTINGS, ["permissions", "allow", 0])
  assert.deepEqual((value(out3) as { permissions: { allow: string[] } }).permissions.allow, ["Read(~/notes/**)"])
  assert.ok(out3.includes('"allow": [\n      "Read(~/notes/**)"\n    ],'), out3)
  const out4 = jsonSet('{"permissions": {"deny": []}}', ["permissions", "deny", 0], "Bash(rm *)")
  assert.deepEqual(value(out4), { permissions: { deny: ["Bash(rm *)"] } })
  assert.throws(() => jsonSet('{"a": 1}', ["a", "b"], 1), JsonEditError)
  assert.throws(() => jsonSet("[1]", [2], 1), JsonEditError)
  assert.throws(() => jsonSet("{", ["a"], 1), JsonEditError)
})

test("AS-23: whatever two edits follow each other, every value they don't name stays", () => {
  const names = ["env", "language", "model", "theme"]
  const edits = names.flatMap((name) => [undefined, 12, { deep: [3, "x"] }, []].map((value) => ({ name, value })))
  for (const a of edits) for (const b of edits) for (const c of names.map((name) => ({ name, value: "last" }))) {
    let text = SETTINGS
    const meant = value(SETTINGS) as Record<string, unknown>
    for (const e of [a, b, c]) {
      text = e.value === undefined ? jsonRemove(text, [e.name]) : jsonSet(text, [e.name], e.value)
      if (e.value === undefined) delete meant[e.name]
      else meant[e.name] = e.value
      assert.deepEqual(value(text), meant)
    }
    for (const note of ["// The person's own notes stay where they are.", "// chosen in March", "/* asks first */"]) assert.ok(text.includes(note), text)
  }
})
