/** What a file is, told by its first bytes: a name can say anything. */

export type Kind =
  /** Letters for a screen or a printer. */
  | "font"
  /** Runs, or is linked into what runs, on a processor. */
  | "native"
  /** An archive that is opened and looked into. */
  | "archive"
  /** An archive this program can't open, so nobody knows what is in it. */
  | "closed archive"
  | "picture"
  | "text"
  /** Anything else: compiled classes, tables, sounds. */
  | "data"

export const KINDS: readonly Kind[] = ["archive", "closed archive", "data", "font", "native", "picture", "text"]
/** Always somebody's work under a licence of its own, so only an entry written by hand accounts for one. */
export const BY_HAND_ONLY: readonly Kind[] = ["closed archive", "font", "native"]

const starts = (b: Buffer, hex: string): boolean => b.subarray(0, hex.length / 2).toString("hex") === hex
const says = (b: Buffer, at: number, word: string): boolean => b.toString("latin1", at, at + word.length) === word

/** In a Java class these bytes are its version, 45 and above since the first Java; in a Mach-O file for several processors they count those. */
const FIRST_CLASS_VERSION = 45

export function whatItIs(path: string, b: Buffer): Kind {
  if (starts(b, "00010000") && /\.(ttf|otf|ttc)$/i.test(path)) return "font"
  if (says(b, 0, "OTTO") || says(b, 0, "ttcf") || says(b, 0, "true\0") || says(b, 0, "wOFF") || says(b, 0, "wOF2") || starts(b, "8001") || says(b, 0, "%!PS-AdobeFont")) return "font"
  if (/\.(ttf|otf|ttc|woff2?|pf[ab]|eot|bdf|pcf)$/i.test(path)) return "font"
  if (starts(b, "7f454c46") || starts(b, "0061736d") || says(b, 0, "!<arch>\n") || says(b, 0, "Microsoft C/C++ MSF")) return "native"
  if (["feedface", "feedfacf", "cefaedfe", "cffaedfe"].some((m) => starts(b, m))) return "native"
  if (starts(b, "cafebabe") && b.length >= 8) return b.readUInt32BE(4) < FIRST_CLASS_VERSION ? "native" : "data"
  if (says(b, 0, "MZ") && b.length >= 64 && says(b, b.readUInt32LE(60), "PE\0\0")) return "native"
  if (/\.(a|dll|dylib|exe|lib|node|pdb|so|wasm)$/i.test(path)) return "native"
  if (starts(b, "504b0304") || starts(b, "504b0506")) return "archive"
  if (starts(b, "1f8b")) return /\.(tgz|tar\.gz)$/i.test(path) ? "archive" : "closed archive"
  if (says(b, 0, "BZh") || starts(b, "fd377a585a00") || starts(b, "28b52ffd") || starts(b, "377abcaf271c") || says(b, 257, "ustar")) return "closed archive"
  if (starts(b, "89504e470d0a1a0a") || starts(b, "ffd8ff") || says(b, 0, "GIF8") || (says(b, 0, "RIFF") && says(b, 8, "WEBP")) || says(b, 0, "icns") || (starts(b, "00000100") && /\.ico$/i.test(path))) return "picture"
  if (/\.svg$/i.test(path)) return "picture"
  return b.includes(0) ? "data" : "text"
}
