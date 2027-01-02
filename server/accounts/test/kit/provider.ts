/**
 * A stand-in provider on a loopback port the system picks: an OpenRouter-like key page and catalogue, or an
 * Anthropic-compatible model list. It can answer, refuse keys, run out of credit, report a cap, rate-limit, be slow,
 * redirect, know no list of models, be something else altogether, or not be there at all. `open`: it asks for no key and takes whatever comes, as one in a home network does. It records every request: the path and whether a key came with it (which key).
 */
import http from "node:http"
import type { AddressInfo } from "node:net"

export type ProviderMode = "no_cap" | "no_credit" | "no_list" | "not_this_api" | "open" | "own_cap" | "rate_limited" | "redirect" | "refuses" | "slow" | "something_else" | "works"

export interface StandinProvider {
  url: string
  port: number
  mode: ProviderMode
  /** Keys it accepts. */
  keys: Set<string>
  requests: { path: string; key?: string; headers: string[]; at: number }[]
  credit: number
  /** Whose budget is the narrowest for the key, in OpenRouter's words for it. */
  scope: string
  close(): Promise<void>
}

export async function startProvider(o: { mode?: ProviderMode; keys?: string[]; credit?: number; scope?: string } = {}): Promise<StandinProvider> {
  const p: StandinProvider = {
    url: "",
    port: 0,
    mode: o.mode ?? "works",
    keys: new Set(o.keys ?? ["sk-or-good-key-0001"]),
    requests: [],
    credit: o.credit ?? 18.6,
    scope: o.scope ?? "key_limit",
    close: async () => {},
  }
  const server = http.createServer((req, res) => {
    const auth = req.headers.authorization?.replace(/^Bearer\s+/i, "") ?? (req.headers["x-api-key"] as string | undefined)
    p.requests.push({ path: req.url ?? "", ...(auth ? { key: auth } : {}), headers: Object.keys(req.headers).sort(), at: Date.now() })
    const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(status, { "content-type": "application/json", ...headers })
      res.end(JSON.stringify(body))
    }
    if (p.mode === "slow") {
      setTimeout(() => send(200, { data: [] }), 20_000).unref()
      return
    }
    if (p.mode === "redirect") {
      res.writeHead(302, { location: "http://127.0.0.1:1/elsewhere" })
      res.end()
      return
    }
    if (p.mode === "something_else") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" })
      res.end("<html><title>The choir's rehearsals</title></html>")
      return
    }
    const url = req.url ?? ""
    if (p.mode === "no_list" && url === "/v1/messages") {
      if (!auth || !p.keys.has(auth)) return send(401, { type: "error", error: { type: "authentication_error", message: "this key isn't known here" } })
      return send(400, { type: "error", error: { type: "invalid_request_error", message: "model: Field required" } })
    }
    if (p.mode === "no_list") return send(404, { error: "no" })
    if (url === "/api/v1/models" || url === "/v1/models") {
      if (url === "/api/v1/models") {
        // OpenRouter's public catalogue: read without a key.
        send(200, {
          data: [
            { id: "quince/large", name: "Quince Large", context_length: 200000, supported_parameters: ["seed", "tools"], pricing: { prompt: "0.0000024", completion: "0.0000088" } },
            { id: "quince/small:free", name: "Quince Small (free)", context_length: 32000, supported_parameters: ["tools"], pricing: { prompt: "0", completion: "0" } },
            { id: "quince/notools", name: "No tools", supported_parameters: ["top_k"], pricing: { prompt: "0.0000007", completion: "0.0000019" } },
            { id: "quince/large:batch", name: "Quince Large batch", supported_parameters: ["tools"], pricing: { prompt: "0.0000012", completion: "0.0000044" } },
          ],
        })
        return
      }
      if (p.mode === "not_this_api") return send(404, { error: "no" })
      if (p.mode !== "open" && (!auth || !p.keys.has(auth) || p.mode === "refuses")) return send(401, { error: { message: "this key isn't known here" } })
      if (p.mode === "no_credit") return send(402, { error: { message: "Insufficient credits" } })
      if (p.mode === "rate_limited") return send(429, { error: "slow down" }, { "retry-after": "120" })
      return send(200, { data: [{ id: "medlar-large", display_name: "Medlar Large", type: "model" }, { id: "medlar-small", display_name: "Medlar Small", type: "model" }] })
    }
    if (url === "/api/v1/key" || url === "/v1/key") {
      if (p.mode === "not_this_api") return send(404, { error: "no" })
      if (!auth || !p.keys.has(auth) || p.mode === "refuses") return send(401, { error: { message: "this key isn't known here" } })
      if (p.mode === "rate_limited") return send(429, { error: "slow down" }, { "retry-after": "120" })
      // The page has no word on the account's balance: with nothing on it, OpenRouter refuses.
      if (p.mode === "no_credit") return send(402, { error: { code: 402, message: "Insufficient credits" } })
      // A key its owner set no cap for: how much it may still spend is `null`, and nothing says what the account has.
      if (p.mode === "no_cap") return send(200, { data: { label: "sk-or-…0001", limit: null, limit_remaining: null, usage_daily: 0.94 } })
      const remaining = p.mode === "own_cap" ? 0 : p.credit
      return send(200, { data: { label: "sk-or-…0001", limit: 25, limit_remaining: remaining, usage_daily: 0.94, free_model_daily_requests: { remaining: 61 }, effective_budget: { remaining_usd: remaining, scope: p.scope } } })
    }
    send(404, { error: "no such page" })
  })
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()))
  p.port = (server.address() as AddressInfo).port
  p.url = `http://127.0.0.1:${p.port}`
  p.close = () =>
    new Promise<void>((r) => {
      server.closeAllConnections()
      server.close(() => r())
    })
  return p
}
