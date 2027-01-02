/** What the four parts that run a container (start, watch, end, again) stand on together, each made once. */
import type { CodexBoxContainers } from "./codex-box.ts"
import type { MemoryHere, Places } from "./halves.ts"
import type { Machine } from "./machine.ts"
import type { ChoosingHere, CopiesHere, MakeFinish, PackagesHere } from "./ports.ts"
import type { Records } from "./records.ts"
import type { Runs } from "./run.ts"
import type { SessionVolumes } from "./session-volumes.ts"

export interface Side {
  m: Machine
  records: Records
  runs: Runs
  copies: CopiesHere
  packages: PackagesHere
  volumes: SessionVolumes
  /** Null: Codex can't be started isolated on this computer. */
  codexBox: CodexBoxContainers | null
  choosing: ChoosingHere
  places: Places
  /** Who gives out the computer's memory; made after this. */
  memory: () => MemoryHere
  /** When one is done is known above. */
  makeFinish: MakeFinish
}
