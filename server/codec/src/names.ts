/**
 * Names that are more than text: a place on the internet, a branch, an account, the page of a sign-in. One reading of each for every part of the server
 * (nobody reads a place's name on their own), beside what they are built from.
 */
import { PLACE_NAME } from "../../../contract/ts/reach.ts"
import { ACCOUNT_NAME_MAX_CHARS } from "./limits.ts"

/**
 * What can't be seen: whatever Unicode says a program may leave undrawn (`Default_Ignorable_Code_Point`: joiners, fillers, tags, every sign of direction;
 * UAX #44) but the variation selectors a picture sign has, control characters but tab and line feed, halves of a character and the marks of a note
 * between lines. The same as `conversations/src/guard.ts` makes visible, so whatever that lets through is a name here too.
 */
const HIDDEN = /[[\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cs}\uFFF9-\uFFFB]--[\uFE00-\uFE0F\t\n]]/v

/** Whether `text` still holds a hidden, direction-changing or control character (tab and line feed aside). */
export function hasHiddenCharacters(text: string): boolean {
  return HIDDEN.test(text)
}

/** One line, nothing hidden, not blank. */
export function isOneLine(name: string): boolean {
  return name.trim() !== "" && !/[\t\n\r\u2028\u2029]/.test(name) && !hasHiddenCharacters(name)
}

/** The longest name of a place, its port with it (`readPlaceName`). */
const PLACE_NAME_MAX = 260

/**
 * Can `name` name a place (PROTOCOL.md §11.13)? It must be whole, small, `xn--` beyond ASCII, with a port or without. A
 * number, a single word and the home network's names can't (SAFETY.md TS-60, TS-61). With `many` it may begin with
 * `*.`, as lists have it. The contract's reader judges alike. Two things it leaves to others: whether anybody can have
 * a site under it, to whoever has that list, and where it leads, to the resolver.
 */
export function isPlaceName(name: string, options: { many?: boolean } = {}): boolean {
  if (typeof name !== "string" || name.length > PLACE_NAME_MAX || !PLACE_NAME.test(name)) return false
  if (options.many !== true && name.startsWith("*")) return false
  return Number(name.split(":")[1] ?? 443) <= 65535
}

/** What git takes as a branch's name (`git check-ref-format --branch`), and nothing that can't be seen. */
export function isBranchName(name: string): boolean {
  if (/[\u0000-\u0020\u007F~^:?*[\\\u2028\u2029]/.test(name) || hasHiddenCharacters(name)) return false
  if (name === "@" || name === "HEAD" || name.startsWith("-") || name.endsWith(".") || name.includes("..") || name.includes("@{")) return false
  return name.split("/").every((part) => part !== "" && !part.startsWith(".") && !part.endsWith(".lock"))
}

/**
 * Whether work may be pushed as a branch of this name (DESIGN.md §10.17, SAFETY.md TS-73): only `[A-Za-z0-9._/-]`, at most 200,
 * nothing git or its command line could read as anything else. That it isn't the place's default branch, and isn't there
 * yet, is for whoever pushes.
 */
export function isPushBranch(name: string): boolean {
  return typeof name === "string" && /^[A-Za-z0-9._/-]{1,200}$/.test(name) && !name.startsWith("refs/") && isBranchName(name)
}

/** Whether `name` may be an account's (§11.5): 1 to 36 characters on one line, nothing hidden. That it is taken is for whoever has the list. */
export function isAccountName(name: string): boolean {
  return typeof name === "string" && name.length <= ACCOUNT_NAME_MAX_CHARS && isOneLine(name)
}

/** "p…a@example.org": at most the first and last letter of the first part, then the place. */
const HALF_COVERED = /^[^@\s…]?…[^@\s…]?@[^@\s]+$/u

/** Whether an account's address is covered in half, as it must be before it goes anywhere (SAFETY.md TS-15). */
export function isHalfCovered(whose: string): boolean {
  return typeof whose === "string" && HALF_COVERED.test(whose) && !hasHiddenCharacters(whose)
}

/** `https`, a host in plain lower-case letters with nothing before it and no port, then only what can be seen. */
const SIGNIN_PAGE = /^https:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?:[/?#][\x21-\x7E]*)?$/

/**
 * Whether the page an agent printed may be offered to open (DESIGN.md §10.5, SAFETY.md TS-97): `https`, at one of `hosts` (those the
 * maker documents, handed in by whoever reads the terminal). Left out, only the shape is looked at: a host that shows what it
 * is, without letters that pass for others. What isn't offered is still in the terminal the person sees.
 */
export function isSignInPage(page: string, hosts?: readonly string[]): boolean {
  const host = typeof page === "string" ? SIGNIN_PAGE.exec(page)?.[1] : undefined
  if (host === undefined || page.includes("\\") || host.split(".").some((part) => part.startsWith("xn--")) || !URL.canParse(page) || new URL(page).hostname !== host) return false
  return hosts === undefined || hosts.includes(host)
}
