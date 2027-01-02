import { spawnSync } from "node:child_process"

/** Runs another program to its end; what it said comes with the error when it fails. */
export function run(program: string, words: string[], env: NodeJS.ProcessEnv = {}): string {
  const r = spawnSync(program, words, { encoding: "utf8", env: { ...process.env, ...env }, maxBuffer: 1 << 28 })
  if (r.status !== 0) throw new Error(`${program} failed: ${(r.error?.message ?? `${r.stdout}${r.stderr}`).trim()}`)
  return r.stdout
}
