/** A folder that can't be opened, whoever asks: as one of another user, whose rights nobody here can change. */
import fs from "node:fs"
import type { TestContext } from "node:test"

export function shutFor(t: TestContext, folder: string) {
  fs.chmodSync(folder, 0o000)
  const real = fs.chmodSync
  return t.mock.method(fs, "chmodSync", ((p: fs.PathLike, mode: fs.Mode) => {
    if (String(p) === folder) throw Object.assign(new Error("EPERM"), { code: "EPERM" })
    real(p, mode)
  }) as typeof fs.chmodSync)
}
