/**
 * The one place that knows where the contract lies. Everything under `test/` takes the contract's readers, writers and samples from here.
 */
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

/** The contract's folder. */
export const CONTRACT = fileURLToPath(new URL("../contract/", import.meta.url))
/** The contract's samples. */
export const SAMPLES = CONTRACT + "fixtures/"

/** One of the contract's documents, such as `PROTOCOL.md`. */
export const contractDocument = (name: string): string => readFileSync(CONTRACT + name, "utf8")

export { registry, requestList, readEvents, terminalFrames, cliRecords, httpBodies, type Entry, type MessageKind } from "../contract/ts/frames.ts"
export { speechFrames, SPEECH_RATE, SPEECH_MAX_CHUNK_BYTES } from "../contract/ts/speech.ts"
export { newContext, ReadError, type ReadContext, type Reader, type ReadMode } from "../contract/ts/read.ts"
export { writeMessage, readMessage, writeOk, writeRefused, requestNames, type Side } from "../contract/ts/write.ts"
export type { Refusal, RefusalCause, Confirmation, Answer } from "../contract/ts/common.ts"
export type { HelloAnswer, ServerNotice, PairRequest, PairAnswer, CertificateAnswer } from "../contract/ts/connection.ts"
export type { ReleaseManifest } from "../contract/ts/cli.ts"
