/**
 * What an isolated session's Claude Code is started with above every project's settings (`--settings`), as far as it says where it goes and how it signs in:
 * for `tools/try-real.ts`, which has no container. One argument as JSON: the maker's port on this computer, the made-up key, the agent's folder.
 */
import { saidWhole } from "../../../box/src/leads-away.ts"

const o = JSON.parse(process.argv[2]!) as { port: number; key: string; config: string }
const { env, helpers } = saidWhole({ maker: { host: "127.0.0.1", port: o.port, prefix: "" }, kind: "home_network", way: "key_outside", word: { name: "ANTHROPIC_API_KEY", value: o.key }, config: o.config }, [])
process.stdout.write(JSON.stringify({ ...helpers, env }))
