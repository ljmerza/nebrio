/**
 * The text guards of DESIGN §6.3, in their order: mask what looks like a secret, clean what can't be seen or turns the
 * reading round, then cut. Masking comes first so that a key cut in half is still recognised. Nothing here keeps or
 * reports the text it is given.
 */
import { withoutPiles, type ShortText } from "../../codec/src/index.ts"
import { KEY_SHAPES } from "./key-shapes.ts"

/** What a masked secret becomes: the one cover of the whole program (PROTOCOL §11.17). In a setup it can have a number, by which the server finds its place again. */
export const HIDDEN = "⟦hidden⟧"

/** Finds one hidden stretch at or after `from`: where it begins and ends, and from where on it is hidden (what stands before that stays). */
interface Found {
  at: number
  end: number
  hideFrom: number
}
type Rule =
  /** Replace the whole match, or keep a group and hide the rest. */
  | { re: RegExp; keep?: (m: string[]) => string }
  | { find: (text: string, from: number) => Found | undefined }

/**
 * Words in a name that say its value is secret, by the alphabet: those of gitleaks' rule `generic-api-key`, but for `access`, `auth` and `key` alone, which
 * name too much that is none; for these stand the pairs in use. What begins as another does (`secret_key`, `client_secret`) is found by that one.
 */
const SECRET_WORDS = "access[_-]?key|api[_-]?key|credentials?|creds|passcode|passphrase|passwd|password|private[_-]?key|pwd|secret|token"
/**
 * An option whose name says that it is given a secret, up to its value: `--token `, `--api-key=`, `"--password", `. Not one that is given no value or says
 * where the secret stands (`--password-stdin`, `--token-file`), nor one that counts a model's tokens.
 */
const OPTION = String.raw`(?<![\w.-])--?(?:pass|pw|auth|authorization|bearer|jwt|otp|pat|passin|passout|(?=[\w.-]{0,60}(?:${SECRET_WORDS}|(?:account|auth|encryption|master|signing)[_-]?key))(?!no-|[\w.-]{0,60}(?:tokeni[sz]|[_-](?:budget|count|dir|env|expiry|file|length|limit|name|path|stdin|timeout|ttl|type|uri|url)(?![\w.-]))|(?:[\w.-]{0,60}[_-])?(?:budget|context|input|max|min|new|num|output|thinking)[\w.-]{0,60}tokens(?![\w.-]))[A-Za-z][\w.-]*)(?![\w.-])["']?(?:[ \t]*=[ \t]*|[ \t]*,[ \t]*|(?:[ \t]|\\\r?\n)+)`
/** One word of a command line: in quotes (those of a quoted command, too), or up to the next blank or sign of the shell. Another option is none. */
const VALUE = String.raw`(?:\\(["'])(?:(?!\\\3)[\s\S])*(?:\\\3|$)|"(?:[^"\\]|\\[\s\S])*(?:"|$)|'[^']*(?:'|$)|(?!--?[A-Za-z][A-Za-z-]*(?![^\s=])|--?(?:\s|$))(?:\\[\s\S]|"[^"\s]+"|'[^'\s]+'|[^\s"'\\;|&<>()])+)`

/** A word of a command, hidden, in the quotes it stood in. */
function hiddenWord(word: string): string {
  const quote = /^\\?["']/.exec(word)?.[0] ?? ""
  return `${quote}${HIDDEN}${word.length > quote.length && word.endsWith(quote) ? quote : ""}`
}

/**
 * The shapes that may begin at any word of a long run (`a-a-a-…`). As a regular expression each would be tried anew from every word on, to the end of
 * the run, and a text made for it would hold the server up for minutes. But what follows a run is the same for every beginning in it, so only the first
 * one counts: these look at a run once.
 */
const stretchesOf = (chars: string): ((text: string, from: number) => { at: number; end: number } | undefined) => {
  // The first place where a word begins or ends, as `\b` says; from there to the end of the run.
  const re = new RegExp(String.raw`\b[${chars}]+`, "g")
  return (text, from) => {
    re.lastIndex = from
    const m = re.exec(text)
    return m ? { at: m.index, end: re.lastIndex } : undefined
  }
}
const at = (re: RegExp, text: string, from: number): number | undefined => {
  re.lastIndex = from
  return re.test(text) ? re.lastIndex : undefined
}
/** Goes from run to run until `look` finds something in one. */
const inRuns = (chars: string, look: (text: string, run: { at: number; end: number }) => Found | undefined): ((text: string, from: number) => Found | undefined) => {
  const next = stretchesOf(chars)
  return (text, from) => {
    for (let run = next(text, from); run; run = next(text, run.end)) {
      const found = look(text, run)
      if (found) return found
    }
    return undefined
  }
}

const SECRET_NAME = new RegExp(SECRET_WORDS, "i")
/** After the name: its own closing quote, the sign, and the quote the value stands in, both with their backslashes where a quoted text holds them. */
const GIVEN = /(?:\\*["'])?\s*[:=]\s*(\\*["'])?/y
const GIVEN_VALUE = /[^\s"',;&]{4,}/y
/** To the quote the value began with, spaces and all, or to the line's end where that never comes. */
const QUOTED: Readonly<Record<string, RegExp>> = { '"': /(?:[^"\\\r\n]|\\[^\r\n]){4,}/y, "'": /(?:[^'\\\r\n]|\\[^\r\n]){4,}/y }
/** The same within a text that is quoted itself: the first backslash with a quote ends it. */
const QUOTED_INSIDE = /(?:[^"'\\\r\n]|\\(?!["'\\\r\n])[^\r\n]){4,}/y
/** A name that counts a model's tokens (`input_tokens`, `maxTokens`, `token_count`): with nothing but a number for a value it is no secret. */
const COUNTS_TOKENS = /[Tt]okens(?![a-z])|TOKENS|[Tt]oken[_.-]?(?:[Bb]udget|[Cc]ount|[Ee]stimate|[Ll]imit|[Tt]otal|[Uu]sage|[Uu]se)/
const ONLY_A_NUMBER = /^[\d._]+[kKmM]?[\])}]*$/
/** name=value and "name": "value" where the name says secret */
const namedSecret = inRuns("A-Za-z0-9_.-", (text, run) => {
  // The name first: a value may be as long as the text, and is read only where it is hidden then.
  const name = text.slice(run.at, run.end)
  if (!SECRET_NAME.test(name)) return undefined
  GIVEN.lastIndex = run.end
  const given = GIVEN.exec(text)
  if (!given) return undefined
  const value = GIVEN.lastIndex
  const quote = given[1]
  const end = at(quote === undefined ? GIVEN_VALUE : quote.length > 1 ? QUOTED_INSIDE : QUOTED[quote]!, text, value)
  if (end === undefined) return undefined
  if (COUNTS_TOKENS.test(name) && !SECRET_NAME.test(name.replace(COUNTS_TOKENS, "")) && ONLY_A_NUMBER.test(text.slice(value, end))) return undefined
  return { at: run.at, end, hideFrom: value }
})

const DOMAIN = /[A-Za-z0-9.-]+/y
/** From a dot on: the last part of a domain. */
const LAST_PART = /\.[A-Za-z]{2,}\b/y
const mailAddress = inRuns("A-Za-z0-9._%+-", (text, run) => {
  const domainEnd = text[run.end] === "@" ? at(DOMAIN, text, run.end + 1) : undefined
  if (domainEnd === undefined) return undefined
  const domain = text.slice(run.end + 1, domainEnd)
  for (let dot = domain.lastIndexOf("."); dot > 0; dot = domain.lastIndexOf(".", dot - 1)) {
    const end = at(LAST_PART, text, run.end + 1 + dot)
    if (end !== undefined) return { at: run.at, end, hideFrom: run.at }
  }
  return undefined
})

const TOKEN_BEGINS = /\beyJ/g
const TOKEN_REST = /\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/y
/** A web token in its three parts */
const webToken = inRuns("A-Za-z0-9_-", (text, run) => {
  const rest = at(TOKEN_REST, text, run.end)
  if (rest === undefined) return undefined
  const begins = at(TOKEN_BEGINS, text, run.at)
  return begins !== undefined && run.end - begins >= 8 ? { at: begins - 3, end: rest, hideFrom: begins - 3 } : undefined
})

/** How many bits a character of `run` holds, by how often each one comes in it (Shannon's entropy). */
function bitsPerCharacter(run: string): number {
  const times = new Map<string, number>()
  for (const c of run) times.set(c, (times.get(c) ?? 0) + 1)
  let bits = 0
  for (const n of times.values()) bits -= (n / run.length) * Math.log2(n / run.length)
  return bits
}
/**
 * What looks random, by the rule of TruffleHog 2 (`truffleHog.py`, `find_entropy`), which was made for running text: of every line's words, each
 * run of more than 20 characters of Base64 that holds more than 4.5 bits a character, and each of more than 20 of hexadecimal with more than 3. A
 * shorter one stays: a container's id, a session's, a commit written short. So do long paths, which are words and hold less.
 */
const LOOKS_RANDOM: Rule[] = [
  { re: /[A-Za-z0-9+/=]{21,}/g, keep: ([run]) => (bitsPerCharacter(run!) > 4.5 ? HIDDEN : run!) },
  { re: /[0-9A-Fa-f]{21,}/g, keep: ([run]) => (bitsPerCharacter(run!) > 3 ? HIDDEN : run!) },
]

// The wide ones go first, since a narrow one would leave their edges standing: a block with a key in it, an address with a user, an option, a header.
const KNOWN: Rule[] = [
  { re: /-----BEGIN [\w -]{0,100}?PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [\w -]{0,100}?PRIVATE KEY(?: BLOCK)?-----|$)/gi },
  // Credentials in a web address: scheme://user:password@host
  { re: /\b([a-z][a-z0-9+.-]{1,20}:\/\/)([^\s/@:]+):([^\s/@]+)@/gi, keep: (m) => `${m[1]}${HIDDEN}@` },
  { re: new RegExp(`(${OPTION})(${VALUE})`, "gi"), keep: (m) => `${m[1]}${hiddenWord(m[2]!)}` },
  // A header given to a command in quotes: whatever its scheme, all that follows
  { re: /((?:-H|--header)(?:[ \t]*=[ \t]*|[ \t]*)\\?(["'])[ \t]*(?:proxy-)?authorization[ \t]*:[ \t]*(?:(?:bearer|basic|token)[ \t]+)?)(?:(?!\\?\2)[^\n])+/gi, keep: (m) => `${m[1]}${HIDDEN}` },
  // Authorization headers and bearer tokens
  { re: /\b(authorization\s*[:=]\s*)(?:(bearer|basic|token)\s+)?["']?[^\s"',;]+/gi, keep: (m) => `${m[1]}${m[2] ? m[2] + " " : ""}${HIDDEN}` },
  { re: /\b(bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, keep: (m) => `${m[1]}${HIDDEN}` },
  // `curl -u name:password`: gitleaks' rule `curl-auth-user`, within what one command line holds
  { re: /\b(curl\b[^\n|;]{0,400}?[ \t](?:-u|--user)(?:=|[ \t]*)["']?[^\s"':]{0,200}:)(?!\/\/)[^\s"']+/g, keep: (m) => `${m[1]}${HIDDEN}` },
  ...KEY_SHAPES.map((re): Rule => ({ re })),
  { find: webToken },
  { find: namedSecret },
  { find: mailAddress },
]

/** Masks anything that looks like a secret. `covered` says whether anything was. */
export function mask(text: string): { text: string; covered: boolean } {
  let out = text
  let covered = false
  for (const rule of [...KNOWN, ...LOOKS_RANDOM]) {
    if ("find" in rule) {
      const parts: string[] = []
      let done = 0
      for (let f = rule.find(out, 0); f; f = rule.find(out, f.end)) {
        parts.push(out.slice(done, f.hideFrom), HIDDEN)
        if (out.slice(f.hideFrom, f.end) !== HIDDEN) covered = true
        done = f.end
      }
      if (done) out = parts.join("") + out.slice(done)
      continue
    }
    out = out.replace(rule.re, (...args) => {
      // (match, ...groups, offset, whole)
      const m = args.slice(0, -2) as string[]
      const hidden = rule.keep ? rule.keep(m) : HIDDEN
      if (hidden !== m[0]) covered = true
      return hidden
    })
  }
  return { text: out, covered }
}

/** Whether a text holds a shape known to be a secret's: what only looks random is common in files' names. */
export function holdsSecret(text: string): boolean {
  return KNOWN.some((r) => ("find" in r ? r.find(text, 0) !== undefined : text.search(r.re) >= 0))
}

/**
 * What a person can't see, or what turns the reading round, by Unicode's own properties (UAX #44): all that a program may leave undrawn
 * (`Default_Ignorable_Code_Point`: joiners, fillers, tags, and every sign of direction), controls, halves of a character (what a byte of a
 * file's name that is no UTF-8 is kept as, U+DC80 to U+DCFF), and the three signs of notes between the lines. Not the sixteen variation
 * selectors ordinary emoji are written with, nor tab and line breaks, which each place treats in its own way.
 */
const UNSEEN = /[[\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cs}\uFFF9-\uFFFB]--[\uFE00-\uFE0F\t\n\r]]/gv
const BREAKS = /[\t\n\r\u2028\u2029]/g

const visible = (ch: string): string => `⟨U+${ch.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟩`

/**
 * Makes what can't be seen visible by its number, as `⟨U+202E⟩`, and drops the marks piled on one letter ({@link withoutPiles}). Tabs and line breaks
 * become spaces when `oneLine`; else they stay, but for the carriage return.
 */
export function clean(text: string, oneLine = true): { text: string; cleaned: boolean } {
  const seen = withoutPiles(text.replace(UNSEEN, visible))
  return { text: oneLine ? seen.replace(/[\t\n\r]/g, " ") : seen.replace(/\r/g, ""), cleaned: seen !== text }
}

/** All that is hidden in a name, its tabs and line breaks too, made visible, and nothing left out. */
export const markHidden = (name: string): string => name.replace(UNSEEN, visible).replace(BREAKS, visible)

/** The same with all that is hidden left out, for a name that is typed rather than shown. */
export const dropHidden = (name: string): string => name.replace(UNSEEN, "")

/** A file's name or path to be read: one that itself holds such a sign can't pass for another that was made visible. */
export function cleanName(name: string): string {
  return withoutPiles(markHidden(name.replace(/⟨(?=U\+[0-9A-F]{4,6}⟩)/g, visible)))
}

/** A copy of `text` that holds nothing else alive (a slice of a long string otherwise keeps the whole string). */
export function own(text: string): string {
  return text.length < 64 ? text : (JSON.parse(JSON.stringify(text)) as string)
}

/** Cuts to at most `max` characters (code points), ending with "…" when cut. Never splits a surrogate pair. */
export function cut(text: string, max: number): { text: string; cut: boolean } {
  const cps = Array.from(text)
  if (cps.length <= max) return { text, cut: false }
  return { text: cps.slice(0, Math.max(0, max - 1)).join("").trimEnd() + "…", cut: true }
}

/** Mask, then clean, then cut: a `ShortText` for showing away from the decision. On one line every run of white space, of any script, is one space. */
export function shortText(text: string, max: number, oneLine = true): ShortText {
  return shortened(mask(text), max, oneLine)
}

/**
 * The same for the name of an MCP server or a tool, which a stranger chose (TS-102). A long one with letters and digits is an ordinary name
 * (`API-post-database-query-2022-06-28`) and no key; one that holds a key of a known shape is masked as any text.
 */
export function shortName(name: string, max: number): ShortText {
  return shortened(holdsSecret(name) ? mask(name) : { text: name, covered: false }, max, true)
}

function shortened(masked: { text: string; covered: boolean }, max: number, oneLine: boolean): ShortText {
  const { text, cleaned } = clean(masked.text, oneLine)
  return { ...cut(text.replace(oneLine ? /\s+/g : / {2,}/g, " ").trim(), max), covered: masked.covered, cleaned }
}

/** Mask only, for text shown whole (the hand-over, search extracts). */
export function maskOnly(text: string): string {
  return mask(text).text
}

/** Cleaning for text shown whole inside the unlocked chat: invisible and direction characters made visible, nothing cut. */
export function cleanWhole(text: string): string {
  return clean(text, false).text
}
