/**
 * An agent's sign-in is its own (SAFETY TS-15; DESIGN §10.5): no file it is kept in is opened here, wherever a link leads; one that somebody put into a
 * settings file by hand isn't kept a second time in the history; and none is ever set from a device.
 */
import { basename } from "node:path"
import type { SetupChange } from "../../../codec/src/index.ts"
import { TOKEN_VARIABLE } from "../programs.ts"
import type { JPath } from "../text/jsonc.ts"
import { getIn, isObj } from "./doc.ts"

/** How the tokens of a plan's sign-in to Claude begin. A key bought for its API is no sign-in, and begins otherwise. */
const TOKEN_LIKE = /sk-ant-o[ar]t\d*-/i

export const NOT_FROM_HERE = "Nebrio doesn't pass a subscription's sign-in on. Sign in with the agent's own sign-in instead."

const COVER = /^⟦hidden(?::\d+)?⟧$/

/** The files the agents document for their sign-ins (DESIGN §10.5): Claude Code's and Codex's. */
const SIGN_IN_FILES: ReadonlySet<string> = new Set([".credentials.json", "auth.json"])

/** Whether a real path is one an agent keeps its sign-in in. */
export const leadsToSignIn = (real: string): boolean => SIGN_IN_FILES.has(basename(real).toLowerCase())

/** Whether a text holds something shaped like a sign-in's token. */
export const looksLikeToken = (text: string): boolean => TOKEN_LIKE.test(text)

/** Where a parsed file holds a sign-in: under the variable's name, or a value that looks like one. */
export function signInPlaces(value: unknown, at: JPath = []): { path: JPath; value: string }[] {
  if (typeof value === "string") return value !== "" && (at[at.length - 1] === TOKEN_VARIABLE || TOKEN_LIKE.test(value)) ? [{ path: at, value }] : []
  if (Array.isArray(value)) return value.flatMap((v, i) => signInPlaces(v, [...at, i]))
  return isObj(value) ? Object.entries(value).flatMap(([k, v]) => signInPlaces(v, [...at, k])) : []
}

/** Whether `after` holds a sign-in that `before` hadn't at that place. */
export function bringsSignIn(before: unknown, after: unknown): boolean {
  return signInPlaces(after).some((s) => getIn(before, s.path) !== s.value)
}

/** Whether a change as a device sent it carries one, for the agent's own command as much as for a file. */
export function carriesSignIn(change: SetupChange): boolean {
  if (TOKEN_LIKE.test(JSON.stringify(change))) return true
  if (change.kind === "set_env") return change.name === TOKEN_VARIABLE && change.value !== undefined
  if (change.kind === "tool_server_add" || change.kind === "tool_server_put" || change.kind === "set_setting") return names(change)
  return false
}

function names(v: unknown): boolean {
  if (Array.isArray(v)) return v.some(names)
  if (!isObj(v)) return typeof v === "string" && v.includes(`${TOKEN_VARIABLE}=`)
  if (v.name === TOKEN_VARIABLE) return true
  // One that is in the file already comes back as its cover, and stays where it is.
  return Object.entries(v).some(([k, x]) => (k === TOKEN_VARIABLE && !(typeof x === "string" && COVER.test(x))) || names(x) || (k === "key" && typeof x === "string" && x.split(".").includes(TOKEN_VARIABLE)))
}
