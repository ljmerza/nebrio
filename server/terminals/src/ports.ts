/**
 * What this part shows the others, and what it needs of them: each need as narrow as its use, handed in by the host, with a stand-in in the tests.
 */
import type { RefusalOf, TerminalMenu } from "../../codec/src/index.ts"
import type { MenuWhich } from "./screen/reading.ts"

// ---- for the others

export interface Terminals {
  list(): HeldTerminal[]
  /** Told after each change to one, joined to at most ten times a second; with null when it has gone. Returns how to stop. */
  onChange(told: (terminalId: string, now: HeldTerminal | null) => void): () => void
}

export interface HeldTerminal {
  terminalId: string
  agent: "claude_code" | "codex"
  /** The agent's process. */
  pid?: number
  folder: string
  startedAt: number
  /** Asked for when it was started: the conversation it began or picked up, when known. */
  startedFor?: string
  cols: number
  rows: number
  screen: ScreenSays
  ended?: { at: number; exitCode?: number; signal?: string }
}

export type ScreenSays =
  | { kind: "starting" }
  /** The agent's box is there and takes typing. `words` are somebody's words in it: never a hint or a suggestion. */
  | { kind: "box"; working: boolean; words?: string; mode?: string; workingWord?: string }
  /** Something waits for a choice. */
  | { kind: "menu"; which: MenuWhich; menu: TerminalMenu }
  /** It waits for something that can't be read. */
  | { kind: "unreadable" }

// ---- from the others

/** From whoever reads the agents' conversations. */
export interface ConversationLook {
  /**
   * How often the conversation this terminal shows has these words as the person's: sent, or waiting in the agent's own queue. 0 also when it has
   * nothing written yet; null when it can't be told. Spacing doesn't count.
   */
  timesSaid(terminalId: string, words: string): Promise<number | null>
}

/**
 * From whoever reads the agents' conversations: the one masker there is (DESIGN §6.3). It covers what is shaped or named like a secret, and says
 * whether it covered anything. Asked on the whole text, before anything is cut. It never throws.
 */
export type Masker = (text: string) => { text: string; covered: boolean }

/** From whoever watches the sessions (VS-23): whether the terminal still shows the session this caller means. Asked before every key. */
export type StillShows = (terminalId: string) => boolean

/** From the connection: `end` is called once when the device is removed, at once if it is already. Returns how to take that back. */
export type UntilRemoved = (deviceId: string, end: () => void) => () => void

/** A socket the connection has opened for a device it let in. */
export interface ChannelSocket {
  readonly connectionId: string
  readonly deviceId: string
  send(text: string): void
  /** Bytes given to it and not yet gone. */
  unsentBytes(): number
  close(code: number): void
}

/** What the connection then calls. */
export interface ChannelEnd {
  frame(data: string | Uint8Array): void
  /**
   * Asked right before the connection closes the socket itself, with the code it will close with (PROTOCOL §3.6): the `terminal.ended` to send first,
   * or null when there is nothing to say (it was said already, or the terminal hasn't ended for this device). Nothing is typed or sent after it.
   */
  lastFrame(code: number): string | null
  closed(code: number): void
}

/** From whoever watches the sessions: which terminal shows a session. */
export interface SessionsInTerminals {
  /** The terminal, or why there is none for it, as its channel is refused for it. */
  terminalOf(sessionId: string): { terminalId: string } | { refused: RefusalOf<"gone" | "moved" | "not_controllable"> }
  /** Told when the session a terminal shows became another. Returns how to stop. */
  onOtherSession(terminalId: string, told: (sessionId: string) => void): () => void
}

/** What a command on one of the owner's own sockets is answered: one line of JSON there, one back. */
export type CommandAnswer = (command: Record<string, unknown>) => Promise<Record<string, unknown>>
export type CommandSocket = { ok: true; close(): Promise<void> } | { ok: false }
/**
 * From the connection (SAFETY NS-6): opens a socket of the owner's, 0600 in a folder 0700, never one that another server still answers on.
 * A connection that says nothing for `idleMs` is closed.
 */
export type OpenCommandSocket = (socketPath: string, answer: CommandAnswer, idleMs: number) => Promise<CommandSocket>
