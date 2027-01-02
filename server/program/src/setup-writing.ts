/**
 * The one writer of the agents' settings (`server/codex`) joined to the one reader and judge of them (`server/upkeep`): neither part knows the other.
 */
import { CODEX_WEB_SEARCH, codexHomeOf, createSetup, type HiddenTerminals, type SetupOptions } from "../../codex/src/index.ts"
import type { MakeSetup } from "../../upkeep/src/ports.ts"

export function setupWriting(o: {
  codex: SetupOptions["codex"]
  /** A folder for the terminal nobody sees in which an MCP server is signed in to, or the terminals themselves. Absent: it can't be done from here. */
  hidden?: string | HiddenTerminals
}): MakeSetup {
  return (handed) => ({
    ...createSetup({ ...handed, codex: o.codex, ...(o.hidden !== undefined ? { hidden: o.hidden } : {}) }),
    canSignIn: o.hidden !== undefined,
    codex: {
      home: () => o.codex.servesFolder() ?? codexHomeOf(handed.home !== undefined ? { home: handed.home } : {}),
      request: (method, params) => o.codex.link.request(method, params),
      webSearch: CODEX_WEB_SEARCH,
    },
  })
}
