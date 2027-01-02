/**
 * The AppImage: a small program (the runtime, by the AppImage makers) with the app behind it as a squashfs. The runtime is fetched by `src/runtime.ts` and
 * has to be the one that `runtime.json` names.
 */
import { appendFileSync, chmodSync, copyFileSync, lstatSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { building, type Given } from "./build.ts"
import { readElf } from "./elf.ts"
import { copy, copyFolder, run, sumOf, write } from "./files.ts"
import { entry } from "./linux.ts"
import { DESKTOP, PACKING_THREADS } from "./numbers.ts"
import { readRuntime, type RuntimeNamed } from "./runtime.ts"

const APP_RUN = fileURLToPath(new URL("../linux/AppRun", import.meta.url))

export interface AppImageGiven extends Given { runtime: string; named?: RuntimeNamed }

/** Where an ELF file ends by its own words: the runtime looks for what is behind it there (ELF header: e_shoff, e_shentsize, e_shnum). */
export const elfEnd = (file: Buffer): number => Number(file.readBigUInt64LE(40)) + file.readUInt16LE(58) * file.readUInt16LE(60)

export function buildAppImage(given: AppImageGiven): string {
  return building(given, "linux", (b) => {
    const name = b.name("linux", "AppImage")
    b.place(name)
    const runtime = readFileSync(given.runtime)
    // The AppImage specification's mark of its second kind.
    if (runtime.toString("latin1", 8, 11) !== "AI\x02") throw new Error(`${given.runtime} isn't an AppImage runtime`)
    if (readElf(runtime).processor !== b.processor) throw new Error(`${given.runtime} is for ${readElf(runtime).processor}, and the app for ${b.processor}`)
    if (elfEnd(runtime) !== runtime.length) throw new Error(`${given.runtime} has something behind it already, or is cut`)
    const named = given.named ?? readRuntime()
    if (named.version === "" || named.sums[b.processor] !== sumOf(runtime)) b.notReady(`${given.runtime} isn't the runtime that runtime.json names${named.version === "" ? ": it names none yet (node src/runtime.ts pin <version>)" : ""}`)

    const root = join(b.work, "root")
    copyFolder(b.image.folder, join(root, "usr"))
    copy(APP_RUN, join(root, "AppRun"), true)
    // Whoever puts it into the menus writes the path of the file in here. `AppRun` is what the specification has it say.
    write(join(root, `${DESKTOP}.desktop`), entry("AppRun").replace(/^TryExec=.*\n/m, ""))
    for (const picture of [`${DESKTOP}.png`, ".DirIcon"]) copy(join(b.image.folder, "lib", `${DESKTOP}.png`), join(root, picture), false)
    const check = b.addNotices(`${DESKTOP}-linux-${b.processor}-AppImage`, root, `usr/${b.image.app}`)
    b.dated(root)

    // The hardest zstd has without asking for more memory at each start, in the largest blocks a squashfs has: fetched often, packed once.
    const squashed = join(b.work, "app.squashfs")
    run("mksquashfs", [root, squashed, "-root-owned", "-noappend", "-no-xattrs", "-no-progress", "-comp", "zstd", "-Xcompression-level", "19", "-b", "1M", "-processors", String(PACKING_THREADS)], { env: { SOURCE_DATE_EPOCH: String(given.date) } })
    const made = join(b.work, "made")
    copyFileSync(given.runtime, made)
    appendFileSync(made, readFileSync(squashed))
    chmodSync(made, 0o755)
    const again = join(b.work, "again")
    run("unsquashfs", ["-no-progress", "-no-xattrs", "-offset", String(runtime.length), "-dest", again, made])
    if (!lstatSync(join(again, "AppRun")).isFile()) throw new Error("the AppImage doesn't open again")
    check(again)
    return b.put(made, name)
  })
}
