/** The last changes of each agent's settings (STORAGE §2.6 `setup-history/<agent>.json`), as the writers of the files keep and undo them. */
import type { SetupHistory } from "../ports.ts"
import type { ServerStorage } from "../../../storage/src/index.ts"

export function setupHistory(storage: Pick<ServerStorage, "setupHistory">): SetupHistory {
  return {
    last: async (agent) => (await storage.setupHistory(agent)).last(),
    add: async (agent, c) => (await storage.setupHistory(agent)).add(c),
    dropLast: async (agent) => void (await (await storage.setupHistory(agent)).dropLast()),
    clear: async (agent) => {
      const h = await storage.setupHistory(agent)
      if (h.last()) await h.store.update((d) => void (d.changes = []))
    },
  }
}
