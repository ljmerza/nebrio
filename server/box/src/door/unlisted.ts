/**
 * What agents send their maker that nobody here has listed (SAFETY TS-109, DESIGN §10.22): the door lets it through, as a
 * door that refuses the agent's next version protects nobody, and counts its name, never what it holds. `nebrio doctor` shows the
 * names, so that whoever keeps the list of what reaches out sees what has come new. In memory only, over all of the server's sessions;
 * nothing of it is logged. The names are the session's own words: only what looks like one is shown, and only so many.
 */

/** Lines the agents were seen to send, and the ones every program sends. */
export const HEADERS_KNOWN: ReadonlySet<string> = new Set([
  "accept", "accept-encoding", "accept-language", "authorization", "connection", "content-encoding", "content-length", "content-type", "host", "user-agent", "x-api-key",
  "anthropic-beta", "anthropic-dangerous-direct-browser-access", "anthropic-version", "x-app", "x-client-request-id",
  "x-stainless-arch", "x-stainless-helper", "x-stainless-helper-method", "x-stainless-lang", "x-stainless-os", "x-stainless-package-version", "x-stainless-retry-count", "x-stainless-runtime", "x-stainless-runtime-version", "x-stainless-timeout",
  "x-claude-code-session-id", "x-claude-code-agent-id", "x-claude-code-parent-agent-id", "x-claude-code-agent-type", "x-claude-1p-request-class", "x-claude-code-request-class", "x-claude-code-prompt-id",
  "x-claude-code-sandy-plover", "x-claude-code-prev-tool-durations", "x-cc-compaction-request", "x-claude-code-compaction", "x-cc-context-compacted", "x-claude-code-context-compacted",
])

/** Keys of a request to the maker, wherever they stand in it but in data of the agent's own tools, whose keys aren't looked at. */
export const FIELDS_KNOWN: ReadonlySet<string> = new Set([
  // The request itself.
  "context_management", "fallbacks", "max_tokens", "messages", "metadata", "model", "output_config", "output_format", "service_tier", "speed", "stop_sequences", "stream", "system", "temperature", "thinking", "tool_choice", "tools", "top_k", "top_p",
  // What stands in those.
  "budget_tokens", "cache_control", "clear_at_least", "clear_tool_inputs", "disable_parallel_tool_use", "display", "edits", "effort", "exclude_tools", "format", "instructions", "keep", "pause_after_compaction", "schema", "scope", "task_budget", "remaining", "total", "trigger", "ttl", "type", "value",
  // Tools.
  "allowed_callers", "defer_loading", "description", "display_height_px", "display_number", "display_width_px", "eager_input_streaming", "enable_zoom", "input_examples", "input_schema", "max_characters", "name", "strict", "tool", "tool_name",
  // Messages and what they are made of.
  "caller", "citations", "cited_text", "content", "context", "data", "document_index", "document_title", "enabled", "encrypted_content", "encrypted_index", "end_block_index", "end_char_index", "end_page_number", "error_code", "file_type", "id", "input", "is_error", "media_type", "num_lines", "page_age",
  "return_code", "role", "search_result_index", "signature", "source", "start_block_index", "start_char_index", "start_line", "start_page_number", "stderr", "stdout", "text", "title", "tool_id", "tool_references", "tool_use_id", "total_lines", "url",
])

/** Names kept apart; past them it is only said that there were more. */
const NAMES_MAX = 200
/** New ones looked at in one request: a version brings a handful. */
const EACH_MAX = 100
/** So many are named in one refusal: about what a glance takes in; the rest are counted. */
const SHOWN = 12
const PLAIN = /^[A-Za-z0-9_.$-]{1,60}$/
const NAME_HELD_BACK = "(a name that isn't shown)"

export interface UnlistedName {
  what: "header" | "field"
  name: string
  times: number
}

export class Unlisted {
  readonly #names = new Map<string, UnlistedName>()
  /** There were more names than are kept. */
  more = false

  /** One request that went on, with the names in it. */
  passed(headers: Iterable<string>, fields: Iterable<string>): void {
    for (const h of headers) if (!HEADERS_KNOWN.has(h)) this.#one("header", h)
    let n = 0
    for (const f of fields) {
      if (++n > EACH_MAX) return void (this.more = true)
      this.#one("field", f)
    }
  }
  #one(what: UnlistedName["what"], raw: string): void {
    const name = PLAIN.test(raw) ? raw : NAME_HELD_BACK
    const key = `${what} ${name}`
    const was = this.#names.get(key)
    if (was) was.times++
    else if (this.#names.size < NAMES_MAX) this.#names.set(key, { what, name, times: 1 })
    else this.more = true
  }

  /** All of them, in one order. */
  list(): UnlistedName[] {
    return [...this.#names.values()].map((x) => ({ ...x })).sort((a, b) => a.what.localeCompare(b.what) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  }

  /** In one sentence for `nebrio doctor`, within the 500 letters a line of it may have; null: there is nothing to say. */
  says(): string | null {
    const all = [...this.#names.values()].sort((a, b) => b.times - a.times)
    if (all.length === 0) return null
    const lead = "Isolated sessions sent their agent's maker lines or fields this version doesn't know. They were let through: "
    const names: string[] = []
    let room = 500 - lead.length - 40
    for (const x of all.slice(0, SHOWN)) {
      const one = `${x.name} (${x.what})`
      if (one.length + 2 > room) break
      room -= one.length + 2
      names.push(one)
    }
    const rest = all.length - names.length
    return `${lead}${names.join(", ")}${this.more ? " and more" : rest > 0 ? ` and ${rest} more` : ""}.`
  }
}
