/**
 * Which `codex` the owner's shell line starts (NS-7): the one their own shell would, by its whole path, for `shellFile({ agents: { codex } })` of the
 * terminals. It is asked when the line is put in, in the owner's shell, where `PATH` is theirs.
 */
import fs from "node:fs"
import path from "node:path"
import { codexCandidates } from "../codex/run.ts"

/**
 * The first `codex` on `PATH`, else in the usual places; a link is left as it is, so that an update of it is followed. Never from a folder named
 * relatively, from one any user can write to, or from a Windows drive; undefined when there is none.
 */
export function codexForShell(o: { pathVar?: string; home?: string } = {}): string | undefined {
  const folders = (o.pathVar ?? process.env.PATH ?? "").split(path.delimiter).filter((d) => path.isAbsolute(d) && !/[\0\r\n]/.test(d))
  return codexCandidates({ pathVar: folders.join(path.delimiter), ...(o.home !== undefined ? { home: o.home } : {}) }).find(onlyOwners)
}

/** Neither the program nor its folder, as named or as they really are, can be changed by just anyone. */
function onlyOwners(file: string): boolean {
  try {
    const real = fs.realpathSync(file)
    return [path.dirname(file), path.dirname(real), real].every((p) => (fs.statSync(p).mode & 0o002) === 0) && fs.statSync(real).isFile()
  } catch {
    return false
  }
}
