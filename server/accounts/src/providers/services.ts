/**
 * The services the form knows (PROTOCOL.md §11.21, `runs_on.services`): help for filling it in, never a condition. This is the one place they stand
 * in: the app is sent them, the command reads them here. By the alphabet, so that none is put before another.
 *
 * Every line was read in each service's own documentation on 2026-12-29 and not tried with a key: where a page may
 * have changed since, each field of the form can be. Who is paid is said only as far as that page knows it. No models: they change every few weeks
 * and are asked of the service, or typed.
 */
import type { Service } from "../../../codec/src/index.ts"
import { sameHost } from "./address.ts"

const PART_ONLY = "It may not do everything Claude Code does with Anthropic's own models."
const seenBy = (who: string): string => `${who} sees what you and Claude Code write, not Anthropic.`
const paidTo = (who: string): string => `You pay ${who}, by its own terms.`

export const ANTHROPIC = "anthropic"
export const OPENROUTER = "openrouter"

export const SERVICES: readonly Service[] = [
  {
    serviceId: ANTHROPIC, name: "Anthropic, by API key", addresses: [], key: "needed",
    sees: "Anthropic sees what you and Claude Code write.", paid: "You pay Anthropic for what is used, apart from any subscription.", notes: [],
  },
  {
    serviceId: "deepseek", name: "DeepSeek", addresses: [{ address: "https://api.deepseek.com/anthropic" }], key: "needed",
    sees: seenBy("DeepSeek"), paid: paidTo("DeepSeek"),
    notes: [PART_ONLY, "Names beginning claude-opus mean its large model, other claude names its fast one.", "Its large model can't read pictures."],
  },
  {
    serviceId: "kimi", name: "Kimi (Moonshot)", addresses: [{ address: "https://api.moonshot.ai/anthropic", where: "Outside China" }, { address: "https://api.moonshot.cn/anthropic", where: "In China" }], key: "needed",
    sees: seenBy("Moonshot"), paid: paidTo("Moonshot"),
    notes: [PART_ONLY, "Its models have to be named.", "Kimi Code is another product, with another address and key."],
  },
  {
    serviceId: "litellm", name: "LiteLLM", addresses: [{ address: "http://127.0.0.1:4000", where: "On this server" }], key: "needed",
    sees: "Whoever runs the proxy, and the service it passes things on to, see what you and Claude Code write.", paid: "You pay whoever the proxy passes things on to.",
    notes: [PART_ONLY, "A model's name has to be one the proxy knows."],
  },
  {
    serviceId: "minimax", name: "MiniMax", addresses: [{ address: "https://api.minimax.io/anthropic", where: "Outside China" }, { address: "https://api.minimaxi.com/anthropic", where: "In China" }], key: "needed",
    sees: seenBy("MiniMax"), paid: "You pay MiniMax: from its plan or by use, whichever the key is for.",
    notes: [PART_ONLY],
  },
  {
    serviceId: "ollama", name: "Ollama", addresses: [{ address: "http://localhost:11434", where: "On this server" }], key: "any_word",
    sees: "What you and Claude Code write goes to the computer Ollama runs on.", paid: "Nobody is paid for a model that runs on your own computer.",
    notes: [PART_ONLY, "It needs Ollama 0.14.0 or newer.", "Choosing tools and searching the web work only in part."],
  },
  {
    serviceId: OPENROUTER, name: "OpenRouter", addresses: [{ address: "https://openrouter.ai/api" }], key: "needed",
    sees: "OpenRouter, and the maker of the model it passes things on to, see what you and Claude Code write.", paid: "You pay OpenRouter from your credit there.",
    notes: ["OpenRouter says Claude Code works with Anthropic's models there. Others may not do everything."],
  },
  {
    serviceId: "vercel", name: "Vercel AI Gateway", addresses: [{ address: "https://ai-gateway.vercel.sh/claude-code" }], key: "needed",
    sees: "Vercel, and the maker of the model it passes things on to, see what you and Claude Code write.", paid: paidTo("Vercel"),
    notes: [PART_ONLY],
  },
  {
    serviceId: "zai", name: "Z.AI", addresses: [{ address: "https://api.z.ai/api/anthropic" }], key: "needed",
    sees: seenBy("Z.AI"), paid: "You pay Z.AI: from a plan or from credit, depending on your account there.",
    notes: [PART_ONLY],
  },
]

export const serviceOf = (serviceId: string | undefined): Service | undefined => (serviceId === undefined ? undefined : SERVICES.find((s) => s.serviceId === serviceId))

/** Told by its host, so that what was set up before there was a list has its name too, and an address that was changed since isn't taken for that service's.
 *  One that runs on the person's own computers may have any. Undefined: none of these. */
export function serviceFor(e: { address: string; serviceId?: string }): string | undefined {
  const own = serviceOf(e.serviceId)
  if (own?.addresses.every((a) => a.address.startsWith("http:"))) return own.serviceId
  return SERVICES.find((s) => s.addresses.some((a) => a.address.startsWith("https:") && sameHost(a.address, e.address)))?.serviceId
}
