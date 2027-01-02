/**
 * A stand-in for Codex's own server as the given Codex piece hands it (`CodexPort`): `account/read`,
 * `account/rateLimits/read`, `model/list`, and what was sent to threads it drives.
 */
import type { CodexPort } from "../../src/ports.ts"

export interface StandinCodex extends CodexPort {
  state: {
    installed: boolean
    account: unknown
    limits: unknown
    models: unknown
    driven: Set<string>
    sent: { sessionId: string; words: string }[]
    requests: string[]
  }
}

export function standinCodex(o: Partial<StandinCodex["state"]> = {}): StandinCodex {
  const state: StandinCodex["state"] = {
    installed: true,
    account: { account: { type: "chatgpt", email: "hazel@orchard.example", planType: "pro" }, requiresOpenaiAuth: true },
    limits: { rateLimits: { primary: { usedPercent: 31, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + 130 * 60 }, secondary: { usedPercent: 8, windowDurationMins: 10080, resetsAt: Math.floor(Date.now() / 1000) + 5 * 86400 }, credits: null, planType: "pro" } },
    models: { data: [{ id: "gpt-quince-codex", model: "gpt-quince-codex", displayName: "GPT-6 Codex", description: "For coding", hidden: false, supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "medium" }, { reasoningEffort: "high" }], defaultReasoningEffort: "medium", isDefault: true }, { id: "secret", model: "secret", displayName: "Hidden", hidden: true }], nextCursor: null },
    driven: new Set(),
    sent: [],
    requests: [],
    ...o,
  }
  return {
    state,
    async ready() {
      if (!state.installed) return { ready: false, says: "There is no Codex on this computer. Install it there first.", notThere: true }
      return { ready: true, version: "0.171.0" }
    },
    link: {
      async request<T>(method: string): Promise<T> {
        state.requests.push(method)
        if (method === "account/read") return state.account as T
        if (method === "account/rateLimits/read") return state.limits as T
        if (method === "model/list") return state.models as T
        throw new Error("not there")
      },
    },
    drives: (id) => state.driven.has(id),
    async send(sessionId, words) {
      state.sent.push({ sessionId, words })
      return { outcome: "done" }
    },
  }
}
