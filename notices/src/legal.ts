/** What a file says about whose it is: licence texts, the lines that name a holder, and signs of a licence of its own. */
import { posix } from "node:path"

/**
 * The names under which licences and notices lie in packages: those npm always packs ("package.json" in npm's documentation: LICENSE,
 * LICENCE), those Apache's licence asks for (NOTICE, its section 4d), GNU's (COPYING), and what the packages of this program use besides.
 */
const LEGAL_NAME = /(^|[-_. ])(copying|copyright|licen[cs]es?|notices?|ofl|third[-_ ]?party([-_ ]?\w+)?|unlicen[cs]e)([-_. ]|$)/i
const LEGAL_FOLDER = /^(legal|licen[cs]es?)$/i
const CODE = /\.(c|cc|class|cpp|css|cs|dex|go|gypi?|h|hpp|html|java|json|kts?|map|m?[jt]sx?|c[jt]s|py|rs|sh|swift|xml|ya?ml)$/i

export function isLegalFile(path: string): boolean {
  const name = posix.basename(path)
  return !CODE.test(name) && (LEGAL_NAME.test(name) || posix.dirname(path).split("/").some((folder) => LEGAL_FOLDER.test(folder)))
}

/** A notice says who made something. It is passed on, but it isn't the licence. */
export const isOnlyNotice = (path: string): boolean => /notice|copyright|third[-_ ]?party/i.test(posix.basename(path)) && !/licen[cs]e|copying/i.test(posix.basename(path))

/** Licences told by words that stand in their own texts, or in the lines that call on them. */
const FAMILIES: readonly (readonly [string, RegExp])[] = [
  ["AFL", /Academic Free License/i],
  ["Apache", /Apache License|apache\.org\/licenses/i],
  ["Artistic", /Artistic License/i],
  ["BSD", /Redistribution and use in source and binary forms/i],
  ["CC", /creativecommons\.org\/(licenses|publicdomain)|Creative Commons (Attribution|Legal)/i],
  ["CDDL", /Common Development and Distribution License/i],
  ["EPL", /Eclipse Public License/i],
  ["GNU", /GNU (Affero |Lesser |Library )?General Public License/i],
  ["ISC", /Permission to use, copy, modify, and(\/or)? distribute/i],
  ["MIT", /Permission is hereby granted, free of charge/i],
  ["MPL", /Mozilla Public License/i],
  ["OFL", /SIL Open Font License/i],
  ["Unicode", /unicode\.org\/(copyright|license)|UNICODE LICENSE|Unicode Data Files/i],
  ["Zlib", /provided ['"]as-is['"], without any express or implied warranty/i],
]

/** The same words, wherever a line ends and whatever stands before it in a comment. */
const plain = (text: string): string => text.replace(/^[ \t]*(\/\/+|\/?\*+|#+|;+|--)?[ \t]*/gm, "").replace(/\s+/g, " ")

export function families(text: string): Set<string> {
  const words = plain(text)
  return new Set(FAMILIES.filter(([, sign]) => sign.test(words)).map(([name]) => name))
}

/** The words of a licence up to the end of its terms, so that the same licence is known however its lines are broken and with or without its appendix. */
export const terms = (text: string): string => text.replace(/\s+/g, " ").trim().split("END OF TERMS AND CONDITIONS")[0]!.trim()

/** Longer than any line a person writes to name a holder; what goes on beyond it is a program without line ends. */
const LINE_MAX = 300
/** A year, a sign, or "by" after the word; or a name after it at the beginning of a line ("Copyright Contributors to …", "© Somebody"). */
const HOLDER = /(copyright\s*(\(c\)|©|&copy;|\\?u00a9)|copyright:?\s+(by\s+|©\s*)?(\d{4}|by\s)|(^|\s)(\(c\)|©)\s*(copyright\s*)?\d{4})[^\n]*|^copyright (?!(and|holders?|in|is|law|licen[cs]es?|notices?|on|or|owners?|statements?|to)\b)[A-Z][^\n]*|^©\s*[^\W\d_][^\n]*/gim
/** The places a licence's example leaves for a name. */
const EXAMPLE = /[[{<](copyright|name|owner|year|yyyy)[^\n]*[\]}>]|copyright (holder|owner)s?>/i

/** Each line that names a holder, once, in the order of the text. */
export function copyrightLines(text: string): string[] {
  const found = new Set<string>()
  for (const line of text.split(/\r?\n|\\n/)) {
    const bare = line.replace(/^\s*(\/\/+!?|\/?\*+!?|#+|;+|--|<!--)?\s*/, "").replace(/<br\s*\/?>/gi, "")
    HOLDER.lastIndex = 0
    for (const match of bare.matchAll(HOLDER)) {
      if (EXAMPLE.test(match[0])) continue
      const cut = match[0].trim().slice(0, LINE_MAX).split(/\*\/|-->|["`]|;(?=\S)/)[0]!
      const says = clean(cut.replace(/\s+/g, " ").trim())
      if (says) found.add(says)
    }
  }
  return [...found]
}

/** Whom a line names, to tell whether others name them too: without years, "All rights reserved", punctuation, and what stands in brackets. */
export const holder = (line: string): string =>
  line
    .toLowerCase()
    .replace(/\(c\)|©|<[^>]*>|\([^)]*\)/g, " ")
    .replace(/all rights reserved|copyright|\d{4}|present|[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()

/**
 * Text of others is printed in terminals and shown in the apps. Signs that steer or hide are written out as DESIGN §6.3 has it,
 * `⟨U+202E⟩`; tabs, line ends and the new-page sign that GNU's licences hold stay.
 */
export function clean(text: string): string {
  return text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, (c) => (c === "\t" || c === "\n" || c === "\f" ? c : `⟨U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟩`))
}

/** As text, in the one line end; old licences are often in the encoding of Windows' western version and not in UTF-8. */
export function readText(bytes: Buffer): string {
  let text: string
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    text = new TextDecoder("windows-1252").decode(bytes)
  }
  return text.replace(/\r\n?/g, "\n")
}
