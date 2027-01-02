import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { test } from "node:test"
import { readElf, readMachO } from "../src/elf.ts"
import { dependencies } from "../src/needs.ts"
import { elf, machO, NODE_NEEDS, SERVER } from "./kit.ts"

const needs = (libraries: Record<string, string[]>, looksIn?: string) => dependencies(new Map([["part", readElf(elf("x86_64", libraries, looksIn))]]))

test("what a program needs is read from the program: processor, libraries and the versions of their names", () => {
  for (const processor of ["x86_64", "arm64"] as const) {
    const r = readElf(elf(processor, NODE_NEEDS))
    assert.equal(r.processor, processor)
    assert.deepEqual(Object.fromEntries(r.libraries), NODE_NEEDS)
    assert.deepEqual(r.looksIn, [])
  }
})

test("it reads real programs too: the Node that runs this, and node-pty as it was built here", { skip: process.platform !== "linux" }, () => {
  for (const file of [process.execPath, join(SERVER, "node_modules/node-pty/build/Release/pty.node")]) {
    const r = readElf(readFileSync(file))
    assert.equal(r.processor, process.arch === "x64" ? "x86_64" : "arm64")
    assert.ok(r.libraries.get("libc.so.6")!.every((v) => v.startsWith("GLIBC_")), file)
    assert.ok(r.libraries.get("libstdc++.so.6")!.some((v) => v.startsWith("GLIBCXX_3.4")), file)
  }
})

test("what isn't a program for one of the two processors is refused", () => {
  assert.throws(() => readElf(Buffer.from("#!/bin/sh\n")), /isn't a program/)
  const other = elf("arm64", {})
  other.writeUInt16LE(243, 18)
  assert.throws(() => readElf(other), /made neither for x86_64 nor for arm64/)
  assert.throws(() => readMachO(elf("arm64", {})), /for a Mac/)
  assert.deepEqual([readMachO(machO("arm64")), readMachO(machO("x86_64"))], [["arm64"], ["x86_64"]])
})

test("the dependencies are exact: the newest version any part asks for, under Debian's names", () => {
  const two = new Map([["node", readElf(elf("x86_64", NODE_NEEDS))], ["pty", readElf(elf("x86_64", { "libc.so.6": ["GLIBC_2.31"], "libstdc++.so.6": ["GLIBCXX_3.4.22"] }))]])
  assert.deepEqual(dependencies(two), { depends: ["libc6 (>= 2.31)", "libgcc-s1 (>= 3.4)", "libstdc++6 (>= 6)"], wrong: [], tooNew: [] })
  assert.deepEqual(needs({ "libm.so.6": [] }).depends, ["libc6"])
  // 2.4 is older than 2.31, though its first sign is larger.
  assert.deepEqual(needs({ "libc.so.6": ["GLIBC_2.31", "GLIBC_2.4"] }).depends, ["libc6 (>= 2.31)"])
})

test("a library nobody knows the package of, and a folder of the building computer, are wrong", () => {
  assert.match(needs({ "libmadeup.so.3": [] }).wrong.join(), /libmadeup\.so\.3/)
  assert.match(needs({ "libc.so.6": [] }, "/home/somebody/lib").wrong.join(), /\/home\/somebody\/lib/)
})

test("what the oldest systems don't have is told apart", () => {
  assert.equal(needs({ "libc.so.6": ["GLIBC_2.31"], "libstdc++.so.6": ["GLIBCXX_3.4.28"] }).tooNew.length, 0)
  assert.match(needs({ "libc.so.6": ["GLIBC_2.32"] }).tooNew.join(), /GLIBC_2\.32 .* have 2\.31/)
  assert.match(needs({ "libstdc++.so.6": ["GLIBCXX_3.4.29"] }).tooNew.join(), /GLIBCXX_3\.4\.29/)
  assert.match(needs({ "libc.so.6": ["GLIBC_ABI_DT_RELR"] }).tooNew.join(), /DT_RELR/)
})
