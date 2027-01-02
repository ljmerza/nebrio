/**
 * What the way in calls of other parts, and what it is handed. Typed here, since the caller types; the tests have a fake of each.
 */
import type { AppOffer, MachineKind, Refusal } from "../../codec/src/index.ts"

export interface Clock {
  now(): number
}

export interface Timer {
  /** Calls `fn` once after `ms`; the function returned cancels it. */
  after(ms: number, fn: () => void): () => void
}

/** One accepted WebSocket, as the way in hands it over: who it is has been judged already. */
export interface LiveSocket {
  readonly connectionId: string
  readonly deviceId: string
  /** Sends one text frame. Never throws; does nothing once closed. */
  send(text: string): void
  /** Bytes given to `send` and not yet taken by the network. */
  unsentBytes(): number
  /** Closes with a code of `close-codes.ts`, or 1000 when all is done. Later calls do nothing. */
  close(code: number): void
}

/** The other end of one. The way in calls these in order, never two at once, and nothing after `closed`. */
export interface LiveEnd {
  /** One whole message, as it came: text as a string, a binary frame as bytes. */
  frame(data: string | Uint8Array): void
  /**
   * The way in is about to close this one by itself, with this code (the device was removed, the server stops, …). What is given back is
   * sent as the last frame, before the close and in the same moment: a terminal says `terminal.ended` here (PROTOCOL §11.17). Nothing that
   * still comes from the app is passed on after this. Not called when the piece closes the socket itself.
   */
  lastFrame?(code: number): string | null
  /** The connection is gone, whoever closed it. Called exactly once. */
  closed(code: number): void
}

/** The live core's one entry: called for each `/v1/live` that was let in. */
export type OpenLive = (socket: LiveSocket) => LiveEnd

/**
 * Whoever answers `speech.pass`: uses a pass up, whoever tries it, and gives how to open its take. `null`: it is no good for this device and
 * the certificate it comes with (SAFETY TS-24); why is never said. A pass lasts `PASS_LIFE_MS`.
 */
export type UseSpeechPass = (pass: string, by: { deviceId: string; certificateFingerprint: string }) => ((socket: LiveSocket) => LiveEnd) | null

/** A terminal as the address of its channel names it: a session's, with so many lines from before now, or the one an agent's sign-in runs in. */
export type WhichTerminal = { session: string; earlier: number } | { signIn: string }
/** Whoever has the terminals: how to open this one, or why it can't be. */
export type FindTerminal = (which: WhichTerminal) => { open(socket: LiveSocket): LiveEnd } | { refused: Refusal }

/** The app file on offer, from the piece that fetches releases. */
export interface AppFile {
  offer: AppOffer
  /** Where the file is; opened for each download. */
  path: string
}

/** What the server says of itself to visitors. */
export interface ServerInfo {
  /** The computer's name for itself, as the system or the owner has it. */
  name(): string
  version: string
  machine: MachineKind
}
