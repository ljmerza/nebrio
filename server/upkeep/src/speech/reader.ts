/**
 * The server's own recogniser in a process of its own (`engine.ts` starts and ends it): it holds the model,
 * so the server doesn't, and what goes wrong in it ends it alone. `node reader.ts <folder> <threads>`.
 *
 * It is told each file with its size and SHA-256 first, and loads nothing before every one is exactly that and nothing else
 * lies beside them (SAFETY TS-22). Then it is asked `{id, pcm}` and answers `{id, words}`, one at a time, over a pipe. It
 * writes no file and says nothing anywhere else (TS-21).
 */
import { createHash } from "node:crypto"
import { closeSync, lstatSync, openSync, readdirSync, readSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"

const [home, threads] = process.argv.slice(2) as [string, string]

// Should the system keep crash dumps all the same: without this process's memory in them.
try {
  if (process.platform === "linux") writeFileSync("/proc/self/coredump_filter", "0")
} catch {
  // the limit set at its start holds
}

/** Every file under the folder; null when something there is neither a file nor a folder. */
function files(dir: string, under = ""): Map<string, number> | null {
  const out = new Map<string, number>()
  for (const name of readdirSync(join(dir, under))) {
    const rel = under ? `${under}/${name}` : name
    const s = lstatSync(join(dir, rel))
    if (s.isFile()) out.set(rel, s.size)
    else if (s.isDirectory()) {
      const more = files(dir, rel)
      if (!more) return null
      for (const [k, v] of more) out.set(k, v)
    } else return null
  }
  return out
}

function sha256(path: string): string {
  const h = createHash("sha256")
  const b = Buffer.allocUnsafe(4 * 1024 * 1024)
  const fd = openSync(path, "r")
  try {
    for (let n; (n = readSync(fd, b)) > 0; ) h.update(b.subarray(0, n))
  } finally {
    closeSync(fd)
  }
  return h.digest("hex")
}

function asNamed(named: { path: string; bytes: number; sha256: string }[]): boolean {
  const there = files(home)
  return there !== null && there.size === named.length && named.every((f) => there.get(f.path) === f.bytes) && named.every((f) => sha256(join(home, f.path)) === f.sha256)
}

function load(): (pcm: Uint8Array) => string {
  const model = join(home, "model")
  const part = (name: string): string => join(model, readdirSync(model).find((f) => f.startsWith(name) && f.endsWith(".onnx"))!)
  const sherpa = createRequire(join(home, "index.js"))("sherpa-onnx-node")
  const recognizer = new sherpa.OfflineRecognizer({
    featConfig: { sampleRate: 16_000, featureDim: 80 },
    modelConfig: {
      transducer: { encoder: part("encoder"), decoder: part("decoder"), joiner: part("joiner") },
      tokens: join(model, "tokens.txt"),
      numThreads: Number(threads),
      provider: "cpu",
      modelType: "nemo_transducer",
    },
  })
  return (pcm) => {
    const b = Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)
    const samples = new Float32Array(b.length >> 1)
    for (let i = 0; i < samples.length; i++) samples[i] = b.readInt16LE(2 * i) / 32_768
    const stream = recognizer.createStream()
    stream.acceptWaveform({ sampleRate: 16_000, samples })
    recognizer.decode(stream)
    return String(recognizer.getResult(stream).text)
  }
}

let read: ((pcm: Uint8Array) => string) | null = null

process.on("message", (m: { files: { path: string; bytes: number; sha256: string }[] } | { id: number; pcm: Uint8Array }) => {
  if ("files" in m) {
    // One that can't be read isn't a wrong one: it throws, and this process ends without having started.
    if (!asNamed(m.files)) return void process.send!({ wrong: true }, () => process.exit(0))
    read = load()
    process.send!({ ready: true })
  } else if (read) process.send!({ id: m.id, words: read(m.pcm) })
})
// The server went away.
process.on("disconnect", () => process.exit(0))
