/**
 * Where a test makes its folders: in a short place of its own in the system's folder for such things (`TMPDIR`, or `/tmp`), never below the tree.
 * The tree may have been cloned at any depth, and a socket's path has 107 bytes at most; what an isolated session puts under a test's folder takes 70
 * of them, hence the short name. And a repository the tree lies in is then none around what a test makes. Everybody takes away what they made; the
 * place itself stays, empty.
 */
import { lstatSync, mkdirSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const mine = process.getuid?.() ?? 0
export const PLACE: string = join(realpathSync(tmpdir()), `nb-${mine}`)

mkdirSync(PLACE, { recursive: true, mode: 0o700 })
const there = lstatSync(PLACE)
// Anybody may make a folder there: one of somebody else's isn't taken for ours.
if (!there.isDirectory() || there.uid !== mine) throw new Error(`${PLACE} is somebody else's: name another folder in TMPDIR`)
