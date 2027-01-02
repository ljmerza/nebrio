/**
 * What this server's release names for listening (SAFETY TS-22): the sherpa-onnx engine (Apache-2.0) and NVIDIA's
 * Parakeet TDT 0.6b v2 (CC BY 4.0), with their sizes and checksums (taken from the npm registry and
 * GitHub's release page). They aren't in the server's package: a server fetches them when the person asks, from the addresses below and nowhere else.
 */
import { createHash } from "node:crypto"
import { GB } from "../numbers.ts"

/** One download: what it is checked by, and where its one folder's contents go under the recogniser's own. */
export interface SpeechPiece {
  url: string
  /** Where its address may lead on to; anywhere else is refused. */
  origins: string[]
  bytes: number
  algorithm: "sha256" | "sha512"
  /** SHA-256 in hex; SHA-512 in base64, as the package registry publishes it. */
  digest: string
  into: string
}

export interface SpeechRelease {
  /** Another engine or model is another version: one that differs from this isn't used. */
  version: string
  /** `SpeechStatus.credit`: whose work it is and under which licence, a line each. */
  credit: string
  /** What it knows (BCP 47). */
  languages: string[]
  pieces: SpeechPiece[]
}

/**
 * Measured: 1.3 to 1.9 GB of memory while somebody speaks, which a computer sold with 4 GB has beside its other work; such a
 * one says it has a little less, so `memory` is what it is held to and `memorySaid` what is said. The files take 0.5 GB as
 * they come and 0.7 GB unpacked, side by side for a moment; the rest keeps the disk from being full.
 */
export const SPEECH_NEEDS = { memory: 3.5 * GB, memorySaid: 4 * GB, disk: 2 * GB }

/** Both licences ask that the makers are named where their work is offered; the release's notices say the same. */
const CREDIT = "Speech model: Parakeet TDT 0.6b v2 by NVIDIA, licensed CC BY 4.0.\nProgram that runs it: sherpa-onnx by the k2-fsa project, Apache-2.0 licence."

const NPM = "https://registry.npmjs.org"
const ENGINE = "2.0.4"
const MODEL = "sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8"

const engine = (name: string, bytes: number, digest: string): SpeechPiece => ({ url: `${NPM}/${name}/-/${name}-${ENGINE}.tgz`, origins: [NPM], bytes, algorithm: "sha512", digest, into: `node_modules/${name}` })

/** The engine's build for each kind of computer; any other has none. */
const BUILDS: Record<string, SpeechPiece> = {
  "linux-x64": engine("sherpa-onnx-linux-x64", 11_957_555, "jN2ZD8zg7WNLJtE9+qBytyQ6okyppEEfnjOZYE2dRQL1fLlfCwpA94y2W1RoF99dI6KxYHanvWILIqs0jsRSBQ=="),
  "linux-arm64": engine("sherpa-onnx-linux-arm64", 14_753_238, "iou2bxfwlEhQ+mx5D44dBL3RtpkZGdPmpFUrNEy2wORZRVJHZKSI4o+GyafWw/IkCpRF9eCGGZtFM0K1Nx6eMA=="),
  "darwin-arm64": engine("sherpa-onnx-darwin-arm64", 10_822_267, "s4NckU2HXB+cdWVELMnSGcTEzPUXB4lHGipESIuCWnUdsLWE68YmGuxczykgaWqci5uHFp2Szd19YRcjsSAv4Q=="),
  "darwin-x64": engine("sherpa-onnx-darwin-x64", 12_045_255, "5xy7EAeHETMxumpvH9XVNCu6ObK9SuSdqgYUoU73Ov3POAh7VM0axUGjPrfenRrdfkoomcs2jaTg48NvHama1Q=="),
}
const COMMON: SpeechPiece[] = [
  engine("sherpa-onnx-node", 15_399, "VAwp1vsgjFH7k9OyLiAldKujzEGW7fUqXxBLgYfxIA4nQoJL5sHbpuMA+xfT0bo6XIIlOMPQUMTHaVR96++BhA=="),
  {
    url: `https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/${MODEL}.tar.bz2`,
    // GitHub hands its releases' files out from these.
    origins: ["https://github.com", "https://release-assets.githubusercontent.com", "https://objects.githubusercontent.com"],
    bytes: 482_440_461,
    algorithm: "sha256",
    digest: "6fc4426b54aa549a0019b8a75b8dea59164e71790a37ac56a045ad57f915f714",
    into: "model",
  },
]

export const SYSTEMS: readonly string[] = Object.keys(BUILDS)

/** The engine is built against glibc: Alpine's musl can't run it. */
const hasGlibc = (): boolean => process.platform !== "linux" || !!(process.report.getReport() as { header?: { glibcVersionRuntime?: string } }).header?.glibcVersionRuntime

/** What the release has for this kind of computer (`linux-x64`), or null. */
export function releaseFor(system: string = `${process.platform}-${process.arch}`, o: { glibc?: boolean } = {}): SpeechRelease | null {
  if (!Object.hasOwn(BUILDS, system) || !(o.glibc ?? hasGlibc())) return null
  const pieces = [BUILDS[system]!, ...COMMON]
  const mark = createHash("sha256").update(pieces.map((p) => p.digest).join("\n")).digest("hex").slice(0, 12)
  return { version: `sherpa-onnx-${ENGINE}-parakeet-tdt-0.6b-v2-${mark}`, credit: CREDIT, languages: ["en"], pieces }
}
