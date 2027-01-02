/**
 * What the Mac's package is made of (DESIGN §11.1), put ready as a folder that `service/build-mac.sh` hands to Apple's tools:
 *
 *   root/nebrio-host/       what Apple's installer lays down in the person's own folder: program, node, and what puts them in place
 *   scripts/                what it runs before and after
 *   resources/, Distribution
 *
 * One package for both processors: the Mac's part of node-pty comes ready for both, and Node lies in it twice.
 */
import { chmodSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { Build, type Given } from "./build.ts"
import { readMachO, type Processor } from "./elf.ts"
import { HOST, MAC_PACKAGE, MACOS_OLDEST } from "./numbers.ts"
import { copy, everything } from "./take.ts"
import { macConclusion, macWelcome } from "./words.ts"

export interface MacGiven extends Given {
  nodeArchives: Record<Processor, string>
}

const MAC = fileURLToPath(new URL("../mac", import.meta.url))
const NODE_SYSTEM = { arm64: "darwin-arm64", x86_64: "darwin-x64" } as const

/** Apple's "Distribution Definition XML": only for the person's own folder, so nobody is asked for a password. */
export const distribution = (version: string): string => `<?xml version="1.0" encoding="utf-8"?>
<installer-gui-script minSpecVersion="1">
  <title>Nebrio ${version}</title>
  <welcome file="welcome.txt" mime-type="text/plain"/>
  <conclusion file="conclusion.txt" mime-type="text/plain"/>
  <options customize="never" require-scripts="false" hostArchitectures="arm64,x86_64"/>
  <domains enable_anywhere="false" enable_currentUserHome="true" enable_localSystem="false"/>
  <volume-check>
    <allowed-os-versions>
      <os-version min="${MACOS_OLDEST}"/>
    </allowed-os-versions>
  </volume-check>
  <choices-outline>
    <line choice="${HOST}"/>
  </choices-outline>
  <choice id="${HOST}" title="Nebrio" visible="false">
    <pkg-ref id="${MAC_PACKAGE}"/>
  </choice>
  <pkg-ref id="${MAC_PACKAGE}" version="${version}" auth="none">${HOST}.pkg</pkg-ref>
</installer-gui-script>
`

function write(at: string, text: string): void {
  mkdirSync(dirname(at), { recursive: true })
  writeFileSync(at, text)
  chmodSync(at, 0o644)
}

/** Puts the folder ready and gives its path. */
export function stageMac(given: MacGiven): string {
  const b = new Build(given)
  try {
    const at = b.place(`${HOST}-${b.version}${given.try ? "-try" : ""}-mac`)
    const stage = join(b.work, "stage")
    const top = join(stage, "root", HOST)
    const program = join(top, "program")
    b.takeProgram({ to: program, system: "mac" })
    const versions = (["arm64", "x86_64"] as const).map((p) => {
      const version = b.takeNode(given.nodeArchives[p], NODE_SYSTEM[p], join(top, "node"), `${p}/bin/node`)
      if (!readMachO(readFileSync(join(top, "node", p, "bin/node"))).includes(p)) throw new Error(`the Node given for ${p} is for another processor`)
      return version
    })
    if (versions[0] !== versions[1]) throw new Error(`the two Nodes are ${versions.join(" and ")}, and should be the same`)
    given.say(`Node ${versions[0]} goes in, for both processors`)
    copy(join(MAC, "finish.mts"), join(top, "finish.mts"), false)
    copy(join(MAC, "setup.command"), join(top, "setup.command"), true)
    for (const name of ["postinstall", "preinstall"]) copy(join(MAC, name), join(stage, "scripts", name), true)
    write(join(stage, "resources/welcome.txt"), macWelcome(b.version))
    write(join(stage, "resources/conclusion.txt"), macConclusion)
    write(join(stage, "Distribution"), distribution(b.version))
    // By build-mac.sh, so that it needn't read JSON.
    write(join(stage, "version"), `${b.version}\n`)
    write(join(stage, "identifier"), `${MAC_PACKAGE}\n`)

    // The notices go by where things lie once Apple's own tool has unpacked the package again; the same is laid out here.
    const as = join(b.work, "as-packed")
    mkdirSync(join(as, `${HOST}.pkg/Payload`), { recursive: true })
    const payload = join(as, `${HOST}.pkg/Payload`, HOST)
    renameSync(top, payload)
    for (const name of ["postinstall", "preinstall"]) copy(join(stage, "scripts", name), join(as, `${HOST}.pkg/Scripts`, name))
    for (const name of ["welcome.txt", "conclusion.txt"]) copy(join(stage, "resources", name), join(as, "Resources", name))
    copy(join(stage, "Distribution"), join(as, "Distribution"))
    b.addNotices("nebrio-host-mac", as, join(payload, "program"))(as)
    renameSync(payload, top)

    for (const f of [...everything(stage), stage]) if (lstatSync(f).isDirectory()) chmodSync(f, 0o755)
    b.dated(stage)
    renameSync(stage, at)
    return at
  } finally {
    b.end()
  }
}
