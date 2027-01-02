/**
 * Doing in a held terminal what a person would do at it: putting words in the box and sending them, stopping the agent, pressing one choice of one
 * menu, changing the mode. The other end is a program that draws a screen and says nothing else, so every key is pressed in the same way:
 *
 *   look: is this still what the caller means? → one key → look until the screen shows what that key does.
 *
 * No key goes in on a screen that wasn't looked at right before, and none follows before the one before it has shown. So a dialog that opens, a menu
 * that becomes another or a session that is changed for another is met by at most one key, and that one was meant for what stood there an instant
 * before (that instant can't be closed).
 *
 * **Sending** has five steps, and stops at the first that isn't as it should be:
 *   1. look: the right session, no dialog, an empty box (or exactly the words the caller agreed to replace, which are then taken out);
 *   2. the words go in as a paste, so that they are words and never keys (a long `/command` in two, one after the other has shown);
 *   3. look: they stand in the box whole;
 *   4. Enter, by itself, and the box empties;
 *   5. the conversation has them: said, or waiting in the agent's own queue.
 * What stops before Enter is taken out of the box again, and the caller gets the words back with a word for why. After Enter nothing is taken back:
 * `not_known` says that it can't be seen whether they arrived, and the words come with it, so that nobody has to type them again.
 *
 * One such doing at a time: a queue for each terminal in this server, and the berth keeps everybody else's keys back meanwhile.
 */
import type { MenuPress, TerminalWords } from "../../codec/src/index.ts"
import { AGREE_MS, BERTH_ANSWERS_MS, BOX_EMPTIES_MS, CONVERSATION_MS, FOLDS_FROM_CHARS, KEY_GAP_MS, KEY_SHOWS_MS, LINES_SEEN_WHOLE, LOCK_MS, LOOK_EVERY_MS, SETTLE_MS, STOP_SHOWS_MS, TRY_AGAIN_MS, TURN_WAIT_MS, WORDS_MAX_CHARS, WORDS_SHOW_MS } from "./numbers.ts"
import { blockedAs } from "./menu.ts"
import type { ConversationLook, StillShows } from "./ports.ts"
import { sha, type MenuRead, type Reading } from "./screen/reading.ts"
import { sleep, type Tracker } from "./tracker.ts"
import type { TerminalsServer } from "./terminals.ts"

export type NotDoneWhy =
  /** Somebody else was typing and didn't finish in time, or the terminal shows another session now. */
  | "busy"
  /** No such terminal, or its program has ended. */
  | "gone"
  /** It makes no sense for what is shown: no words, a choice that isn't there. */
  | "invalid"
  /** The menu that was shown has gone, or is another now. */
  | "menu_changed"
  /** The screen can't be read well enough, or doesn't do what a key asks of it. */
  | "not_controllable"
  /** This mode isn't in the round of this session. */
  | "not_offered"
  /** The words didn't come to stand in the box whole; they were taken out again. */
  | "not_whole"
  /** The screen isn't what the caller was shown: no box, or other words in it. */
  | "stale"
  /** Somebody's words are in the box, and the caller didn't name them to be replaced. */
  | "terminal_has_words"
  /** The way to this mode leads through one that asks less than it and than the present one, and something runs or could begin. */
  | "working"

/** The refusals of `menu.choose`, as the contract's samples word them. */
export const MENU_GONE = "The menu has gone; nothing was pressed."
export const BLOCKED_CHANGED = "What was blocked is another command now. Nothing was allowed."

export type Outcome =
  | { outcome: "done" }
  /** Nothing of it stands: no words were left behind and nothing was chosen. `words` are the caller's own, back. */
  | { outcome: "not_done"; why: NotDoneWhy; says?: string; words?: string; terminalWords?: TerminalWords }
  /** Keys went in, and what came of them can't be seen. `why` is a word for the log. */
  | { outcome: "not_known"; why: string; words?: string }

export interface TypingTiming {
  /** The least time between two keys. */
  gapMs: number
  /** How long a key may take to show. */
  showsMs: number
  wordsShowMs: number
  boxEmptiesMs: number
  conversationMs: number
  stopMs: number
  settleMs: number
  /** How long to wait for somebody else's typing. */
  turnMs: number
}

export const TYPING: TypingTiming = {
  gapMs: KEY_GAP_MS, showsMs: KEY_SHOWS_MS, wordsShowMs: WORDS_SHOW_MS, boxEmptiesMs: BOX_EMPTIES_MS, conversationMs: CONVERSATION_MS, stopMs: STOP_SHOWS_MS,
  settleMs: SETTLE_MS, turnMs: TURN_WAIT_MS,
}

export interface TypeRequest {
  text: string
  /** The digest of the words the caller was shown in the box and agrees to replace. */
  replace?: string
  /**
   * Waited for right before the first key (`keys`) and right before the Enter that sends the words (`enter`), so that the caller can write down how far
   * it got: whoever ends in between finds it there. When it throws, that key isn't pressed, the words are taken out again, and the error is the caller's.
   */
  step?(before: Step): Promise<void>
}
export type Step = "enter" | "keys"

/**
 * Claude Code's modes in the order Shift+Tab goes, in the agent's own words (measured, terminal §6.3). `bypassPermissions` is in the round only where
 * the start allowed it, and `auto` where no setting forbids it; which of them are can't be seen from outside, so a way is judged as if all were.
 */
export const ROUND = ["default", "acceptEdits", "plan", "bypassPermissions", "auto"] as const
export type Mode = (typeof ROUND)[number]
/** From the one that asks most to the one that asks nothing. */
const FROM_STRICTEST: readonly Mode[] = ["plan", "default", "acceptEdits", "auto", "bypassPermissions"]

export interface Typist {
  /** Puts words in the box without sending them. */
  type(terminalId: string, req: TypeRequest): Promise<Outcome>
  /** Sends what is in the box: `words` is the digest of the words the caller was shown there. */
  send(terminalId: string, words: string): Promise<Outcome>
  /** Puts words in the box, sends them, and makes sure that the conversation has them. */
  say(terminalId: string, req: TypeRequest): Promise<Outcome>
  /** Stops the agent's turn (Esc), only while it works and no menu is open. */
  stop(terminalId: string): Promise<Outcome>
  /** Presses one choice of the menu showing as `showingId`. */
  press(terminalId: string, showingId: string, press: MenuPress): Promise<Outcome>
  /** Brings the mark of a list to one choice and leaves it there: arrows alone, so nothing is chosen. Done once it is seen there. */
  point(terminalId: string, showingId: string, index: number): Promise<Outcome>
  /**
   * Goes round Claude Code's modes to this one (Shift+Tab). When it isn't in the round, it ends at the mode it began with. `quiet` is asked before
   * every key: whether nothing the session began still runs and nothing waits to be said to it, which its screen doesn't show. Only then may the
   * way lead through a mode that asks less than both its ends.
   */
  mode(terminalId: string, mode: Mode, quiet: () => boolean): Promise<Outcome>
}

const ESC = "\x1b"
const PASTE_BEGINS = `${ESC}[200~`
const PASTE_ENDS = `${ESC}[201~`
/** Recorded of both agents. */
const KEY = { up: `${ESC}[A`, down: `${ESC}[B`, right: `${ESC}[C`, left: `${ESC}[D`, enter: "\r", space: " ", esc: ESC, clearLine: "\x15", nextMode: `${ESC}[Z` } as const

/** Words made safe to type: no escape sequence, no other control character (each could act as a key), line ends as `\n`, a tab as spaces. */
export function cleanWords(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g, "") // a title, a link
    .replace(/\x1b[P^_X][^\x1b]*(?:\x1b\\)?/g, "") // the other strings
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "") // colours, keys, the marks around a paste
    .replace(/\x1b[ -/]*[0-~]?/g, "") // other escapes, and Esc alone
    .replace(/\t/g, "  ")
    .replace(/[\x00-\x09\x0b-\x1f\x7f\x80-\x9f]/g, "")
}

export function wordsDigest(text: string): string {
  return sha(text)
}

/**
 * Words as the box leaves them. It breaks a row at a space or inside a long word, lines the next one up under the first with spaces, shows a tab as
 * spaces and draws nothing of a space at a row's end: every one of these is white space come or gone, and no letter ever is. So the letters are compared.
 */
const lettersOf = (s: string): string => s.split(/\s+/).join("")
/** What a long paste is drawn as (recorded). */
const FOLD = /\[Pasted(?:text|Content)#?\d*[^\]]*\]/
const mayFold = (words: string): boolean => words.length >= FOLDS_FROM_CHARS || words.split("\n").length > LINES_SEEN_WHOLE

/**
 * Whether the box holds the words, whole. Spacing doesn't count (a wrapped row can't be told from a new line), nor does a first `!`, which the box
 * makes its own mark. A folded paste stands for words long enough to be folded; what stands beside the fold must be theirs.
 */
export function boxHolds(box: string | undefined, words: string): boolean {
  if (!box) return false
  const plain = (s: string): string => lettersOf(s).replace(/^!/, "")
  const shown = plain(box), meant = plain(words)
  if (shown === meant) return true
  const parts = shown.split(FOLD)
  if (parts.length !== 2 || !mayFold(words)) return false
  return meant.length > parts[0]!.length + parts[1]!.length && meant.startsWith(parts[0]!) && meant.endsWith(parts[1]!)
}

/**
 * Words as pastes: one, but a `/command` with long words or lines after it goes in two, or the box folds both together and the command is lost
 * (recorded). A path typed first (`/srv/work/a.png`) is no command (§6.5).
 */
export function splitPaste(text: string): string[] {
  const m = /^(\/[A-Za-z0-9_.:-]+)((?:\s[\s\S]*)?)$/.exec(text)
  if (m && (m[2]!.length >= FOLDS_FROM_CHARS || m[2]!.includes("\n"))) return [`${m[1]!} `, m[2]!.replace(/^ /, "")]
  return [text]
}

export interface TypistOptions {
  conversation: ConversationLook
  /** Asked right before every key (VS-23). When it says no, no key goes in. */
  stillShows?: StillShows
  timing?: Partial<TypingTiming>
}

/** What became of one key. */
type Pressed<T> =
  | { how: "shown"; saw: T }
  /** The screen wasn't what it was meant for: the key wasn't pressed. */
  | { how: "not_pressed" }
  /** The terminal ended or shows another session: the key wasn't pressed. */
  | { how: "cut" }
  /** Pressed, and the screen didn't come to show it. */
  | { how: "not_seen"; last: Reading }

export function createTypist(terminals: TerminalsServer, opts: TypistOptions): Typist {
  const t: TypingTiming = { ...TYPING, ...(opts.timing ?? {}) }
  const stillShows = opts.stillShows ?? (() => true)
  const queues = new Map<string, Promise<unknown>>()
  const lastKeyAt = new Map<string, number>()

  const no = (why: NotDoneWhy, more: { says?: string; terminalWords?: TerminalWords } = {}): Outcome => ({ outcome: "not_done", why, ...more })
  const unknown = (why: string): Outcome => ({ outcome: "not_known", why })
  const done: Outcome = { outcome: "done" }

  /** Runs `job` alone for this terminal: after this server's earlier jobs, with everybody else's keys kept back. `dropHold` gives those free before its end. */
  async function alone(id: string, job: (tr: Tracker, dropHold: () => void) => Promise<Outcome>): Promise<Outcome> {
    const before = queues.get(id) ?? Promise.resolve()
    let finished!: () => void
    const mine = before.then(() => new Promise<void>((r) => (finished = r)))
    // Set at once, so that whoever comes next waits for this one, though this one still waits itself.
    queues.set(id, mine)
    const end = (): void => {
      void before.then(() => finished())
      if (queues.get(id) === mine) void mine.then(() => queues.get(id) === mine && queues.delete(id))
    }
    try {
      const until = Date.now() + t.turnMs
      if (!(await withinTime(before, t.turnMs))) return no("busy")
      const tr = terminals.tracker(id)
      if (!tr || tr.stopped || tr.ended || tr.client.closed) return no("gone")
      if (!stillShows(id)) return no("busy")
      while (!(await tr.client.lock(LOCK_MS, Math.max(1, Math.min(BERTH_ANSWERS_MS, until - Date.now()))))) {
        if (tr.client.closed) return no("gone")
        if (Date.now() >= until) return no("busy")
        await sleep(TRY_AGAIN_MS)
      }
      let kept = true
      const releaseKeys = (): void => {
        if (kept) tr.client.unlock()
        kept = false
      }
      try {
        return await job(tr, releaseKeys)
      } finally {
        releaseKeys()
      }
    } finally {
      end()
    }
  }

  // ---- one key

  const isOver = (tr: Tracker): boolean => !!tr.ended || tr.stopped || tr.client.closed
  const cutWhy = (tr: Tracker): Outcome => no(isOver(tr) ? "gone" : "busy")

  /** Puts bytes in, no sooner after the last than `gapMs`. */
  async function put(tr: Tracker, bytes: string): Promise<boolean> {
    const wait = (lastKeyAt.get(tr.id) ?? 0) + t.gapMs - Date.now()
    if (wait > 0) await sleep(wait)
    if (isOver(tr) || !stillShows(tr.id)) return false
    tr.client.input(bytes)
    lastKeyAt.set(tr.id, Date.now())
    return true
  }

  /** Looks again and again until `sees` finds what it looks for, or the time is over. */
  async function lookFor<T>(tr: Tracker, sees: (r: Reading) => T | null, ms: number): Promise<{ saw: T } | { last: Reading }> {
    const until = Date.now() + ms
    for (;;) {
      const r = await tr.lookNow()
      const saw = sees(r)
      if (saw !== null) return { saw }
      if (Date.now() >= until || isOver(tr)) return { last: r }
      await tr.outputOrTimeout(LOOK_EVERY_MS)
    }
  }

  /** The one way a key is pressed: `meant` looks right before it, `sees` after it. */
  async function press1<T>(tr: Tracker, bytes: string, meant: (r: Reading) => boolean, sees: (r: Reading) => T | null, ms = t.showsMs): Promise<Pressed<T>> {
    const gap = (lastKeyAt.get(tr.id) ?? 0) + t.gapMs - Date.now()
    if (gap > 0) await sleep(gap)
    if (!meant(await tr.lookNow())) return isOver(tr) ? { how: "cut" } : { how: "not_pressed" }
    if (!(await put(tr, bytes))) return { how: "cut" }
    const got = await lookFor(tr, sees, ms)
    // Its effect shows, so the program has taken it and all before it.
    if ("saw" in got) tr.keysTaken()
    return "saw" in got ? { how: "shown", saw: got.saw } : { how: "not_seen", last: got.last }
  }

  // ---- words

  const emptyBox = (r: Reading): boolean => r.says.kind === "box" && !!r.box && r.box.words === undefined
  const boxWith = (words: string) => (r: Reading): boolean => r.says.kind === "box" && r.box?.words === words

  /** The words that stand in the box afterwards, as the box shows them, or why they don't. */
  async function putIn(tr: Tracker, req: TypeRequest): Promise<{ stands: string } | Outcome> {
    const words = cleanWords(req.text)
    if (words.trim() === "" || words.length > WORDS_MAX_CHARS) return no("invalid")
    // 1. The right screen, at rest.
    const r = await tr.settle(t.settleMs)
    if (!r) return no(isOver(tr) ? "gone" : "not_controllable")
    if (r.says.kind !== "box" || !r.box) return no("stale")
    const there = r.box.words
    if (there !== undefined && req.replace !== sha(there)) return no("terminal_has_words", { terminalWords: { text: there, digest: sha(there) } })
    // The caller was shown words that have gone meanwhile.
    if (there === undefined && req.replace !== undefined) return no("stale")
    await req.step?.("keys")
    if (there !== undefined) {
      const out = await takeOut(tr)
      if (out === "changed") return no("stale")
      if (out !== "empty") return unknown("box_not_emptied")
    }
    // 2. A mention at the end gets a space after it, or its list takes the Enter (§3.5).
    const text = /(?:^|\s)@(?:\S+|"[^"\n]*")$/.test(words) ? `${words} ` : words
    const paste = tr.modes.bracketedPaste
    // Without pastes a line end would send what stands before it (§6.4).
    const pieces = paste ? splitPaste(text) : [text.replace(/\n/g, " ")]
    let meant = emptyBox
    let sofar = ""
    let stands = ""
    for (const piece of pieces) {
      sofar += piece
      const whole = sofar
      const p = await press1(tr, paste ? PASTE_BEGINS + piece + PASTE_ENDS : piece, meant, (x) => {
        // Still coming in, or whole, or something else stands there now.
        if (x.says.kind === "box") return boxHolds(x.box?.words, whole) ? x.box!.words! : null
        return x.says.kind === "menu" ? false : null
      }, t.wordsShowMs)
      if (p.how === "shown" && p.saw !== false) {
        // 3. As they stand there: this is what Enter will be pressed on.
        stands = p.saw as string
        meant = boxWith(stands)
        continue
      }
      if (p.how === "shown") return unknown("menu_opened")
      const first = whole === piece
      if (p.how === "cut") return first ? cutWhy(tr) : unknown("cut_while_typing")
      if (p.how === "not_pressed" && first) return no("stale")
      return (await takeOut(tr)) === "empty" ? no(p.how === "not_pressed" ? "stale" : "not_whole") : unknown("words_not_seen")
    }
    return { stands }
  }

  /** Empties the box line by line with Ctrl+U: it never stops a turn, as Ctrl+C would (§6.2). Each one must show before the next. */
  async function takeOut(tr: Tracker): Promise<"changed" | "empty" | "stuck"> {
    let r = await tr.lookNow()
    // A line can take as many as it has rows; nothing in the box is longer than the longest words.
    for (let i = 0; i < WORDS_MAX_CHARS; i++) {
      if (r.says.kind !== "box" || !r.box) return "changed"
      const words = r.box.words
      if (words === undefined) return "empty"
      const rows = r.box.bottom - r.box.top
      // An empty line at the end shows only in the box's height.
      const p = await press1(tr, KEY.clearLine, boxWith(words), (x) => (!x.box || x.box.words !== words || x.box.bottom - x.box.top !== rows ? x : null))
      if (p.how === "not_pressed") return "changed"
      if (p.how !== "shown") return "stuck"
      r = p.saw
    }
    return "stuck"
  }

  /** 4 and 5: Enter on exactly these words, the box empties, the conversation has them. `meant`: the words as the caller gave them. */
  async function sendOff(tr: Tracker, stands: string, meant: string, dropHold: () => void): Promise<Outcome> {
    const command = /^\/[A-Za-z0-9_.:-]+(?:\s|$)/.test(meant)
    const before = command ? 0 : await opts.conversation.timesSaid(tr.id, meant)
    const p = await press1(tr, KEY.enter, boxWith(stands), (x) => {
      if (emptyBox(x)) return "empty" as const
      return x.says.kind === "menu" ? ("menu" as const) : null
    }, t.boxEmptiesMs)
    if (p.how === "not_pressed") return no("stale")
    if (p.how === "cut") return cutWhy(tr)
    if (p.how === "not_seen") return unknown(isOver(tr) ? "ended" : boxWith(stands)(p.last) ? "words_still_in_box" : "box_not_empty")
    dropHold()
    // Many commands leave no trace in the conversation, and some open a screen of their own (§6.5): what they were typed for has happened.
    if (command) return done
    if (before === null) return unknown("conversation_not_read")
    const until = Date.now() + t.conversationMs
    for (;;) {
      const now = await opts.conversation.timesSaid(tr.id, meant)
      if (now !== null && now > before) return done
      if (Date.now() >= until) return unknown(p.saw === "menu" ? "menu_opened" : now === null ? "conversation_not_read" : "not_in_conversation")
      await sleep(LOOK_EVERY_MS * 4)
    }
  }

  async function sayIn(tr: Tracker, req: TypeRequest, dropHold: () => void): Promise<Outcome> {
    const got = await putIn(tr, req)
    if ("outcome" in got) return got
    // Kept back for as long again. Refused, the berth hangs or somebody else has it: no Enter.
    if (!(await tr.client.lock())) return (await takeOut(tr)) === "empty" ? no("busy") : unknown("lock_lost")
    try {
      await req.step?.("enter")
    } catch (e) {
      if (boxWith(got.stands)(await tr.lookNow())) await takeOut(tr)
      throw e
    }
    const sent = await sendOff(tr, got.stands, cleanWords(req.text), dropHold)
    if (sent.outcome !== "not_done" || isOver(tr)) return sent
    // Enter wasn't pressed. What stands there is ours, if it still is what we put there.
    const now = await tr.lookNow()
    if (emptyBox(now)) return sent
    if (!boxWith(got.stands)(now)) return unknown(now.says.kind === "menu" ? "menu_opened" : "words_left")
    return (await takeOut(tr)) === "empty" ? sent : unknown("words_left")
  }

  async function sendIn(tr: Tracker, digest: string, dropHold: () => void): Promise<Outcome> {
    const r = await tr.settle(t.settleMs)
    if (!r) return no(isOver(tr) ? "gone" : "not_controllable")
    const words = r.says.kind === "box" ? r.box?.words : undefined
    if (words === undefined || sha(words) !== digest) return no("stale")
    return sendOff(tr, words, words, dropHold)
  }

  /** The caller's words come back with everything that isn't done. */
  const withWords = (o: Outcome, words: string): Outcome => (o.outcome === "done" ? o : { ...o, words })

  // ---- stopping

  async function stopIn(tr: Tracker): Promise<Outcome> {
    // Esc closes a dialog where one is open, and at rest it takes the queue back into the box (§13): only a turn that runs is stopped.
    const works = (r: Reading): boolean => r.says.kind === "box" && r.says.working
    const rests = (r: Reading): true | null => (r.says.kind === "box" && !r.says.working ? true : null)
    const p = await press1(tr, KEY.esc, works, rests, t.stopMs)
    if (p.how === "not_pressed") return no("stale")
    if (p.how === "cut") return cutWhy(tr)
    if (p.how === "not_seen") return unknown("still_working")
    // Between two of its steps the sign of work can go out for a moment.
    await sleep(AGREE_MS)
    return rests(await tr.lookNow()) ? done : unknown("still_working")
  }

  // ---- the mode

  async function modeIn(tr: Tracker, to: Mode, quiet: () => boolean): Promise<Outcome> {
    if (tr.client.info.agent !== "claude_code" || !ROUND.includes(to)) return no("invalid")
    const modeOf = (r: Reading): string | undefined => (r.says.kind === "box" ? r.says.mode : undefined)
    const r = await tr.settle(t.settleMs)
    const start = r && modeOf(r)
    if (!start) return no(isOver(tr) ? "gone" : r?.says.kind === "menu" ? "stale" : "not_controllable")
    let at: string = start
    const been = new Set<string>()
    while (at !== to) {
      // Once round, and it wasn't there. A start in a mode that is in no round ("don't ask") is never come back to.
      if (been.has(at)) return at === start ? no("not_offered") : unknown("mode_not_found")
      been.add(at)
      const from = at
      // Judged anew before each key. Out of a mode that asks less than both ends the rest of the way counts as free, so nothing is left standing in one.
      const mayGo = (x: Reading): boolean => !passesAsksLess(from, to, start) || (!working(x) && quiet())
      const p = await press1(tr, KEY.nextMode, (x) => modeOf(x) === from && mayGo(x), (x) => {
        const m = modeOf(x)
        return m !== undefined && m !== from ? m : null
      })
      if (p.how === "cut") return cutWhy(tr)
      if (p.how === "not_pressed") {
        if (been.size > 1) return unknown("mode_left_between")
        const now = await tr.lookNow()
        return no(modeOf(now) === from && !mayGo(now) ? "working" : "stale")
      }
      if (p.how === "not_seen") return unknown("mode_not_seen")
      at = p.saw
    }
    return done
  }

  // ---- menus

  async function pressIn(tr: Tracker, showingId: string, p: MenuPress, onlyPoint = false): Promise<Outcome> {
    const gone = no("menu_changed", { says: MENU_GONE })
    const showing = tr.showing
    if (!showing || showing.id !== showingId || !showing.menu.readable) return p.kind === "allow" && showing?.menu.blocked ? no("menu_changed", { says: BLOCKED_CHANGED }) : gone
    /** The very menu that was shown: what it asks and offers, by its hash. */
    const same = (x: Reading): MenuRead | null => (x.menu?.readable && x.menu.identity === showing.menu.identity ? x.menu : null)
    if (p.kind === "allow") return allowIn(tr, showing.menu, p, same)
    if (showing.menu.blocked) return no("invalid")
    const now = await tr.settle(t.settleMs)
    const there = now && same(now)
    if (!there) return isOver(tr) ? cutWhy(tr) : gone
    let m: MenuRead = there

    const cursorAt = (where: MenuRead["cursor"]) => (x: Reading): boolean => same(x)?.cursor === where

    /** Brings the mark to a choice, one arrow at a time. Arrows choose nothing. */
    const go = async (to: number | "submit"): Promise<Outcome | null> => {
      for (let i = 0; m.cursor !== to; i++) {
        const from = m.cursor
        // As many rows as there can be between any two, those that are no choices among them.
        if (from === -1 || i > m.options.length + 2) return no("not_controllable")
        const forward = to === "submit" ? from !== "submit" : typeof from === "number" && from < to
        const key = m.keys === "slider" ? (forward ? KEY.right : KEY.left) : forward ? KEY.down : KEY.up
        const moved = await press1(tr, key, cursorAt(from), (x) => {
          const now = same(x)
          return now === null ? (x.says.kind === "unreadable" ? null : false) : now.cursor !== from ? now : null
        })
        if (moved.how === "cut") return cutWhy(tr)
        if (moved.how === "not_pressed" || (moved.how === "shown" && moved.saw === false)) return gone
        if (moved.how === "not_seen") return no("not_controllable")
        m = moved.saw as MenuRead
      }
      return null
    }

    /** Enter on the choice the mark stands at; done when the menu is another, or gone. */
    const choose = async (): Promise<Outcome> => {
      const at = m.cursor
      const was = m.full
      const e = await press1(tr, KEY.enter, cursorAt(at), (x) => (x.says.kind !== "unreadable" && x.menu?.full !== was ? true : null))
      if (e.how === "cut") return cutWhy(tr)
      if (e.how === "not_pressed") return gone
      // A choice can end the program ("No, exit").
      return e.how === "shown" || isOver(tr) ? done : unknown("nothing_changed")
    }

    switch (p.kind) {
      case "pick": {
        if (m.multiple || !(p.index in m.options)) return no("invalid")
        return (await go(p.index)) ?? (onlyPoint ? done : choose())
      }
      case "submit":
        return m.hasSubmit ? (await go("submit")) ?? choose() : no("invalid")
      case "toggle": {
        if (!m.multiple || !(p.index in m.options)) return no("invalid")
        const failed = await go(p.index)
        if (failed) return failed
        const was = m.options[p.index]!.checked
        const e = await press1(tr, KEY.space, cursorAt(p.index), (x) => {
          const now = same(x)
          return now && now.options[p.index]!.checked !== was ? true : null
        })
        if (e.how === "cut") return cutWhy(tr)
        if (e.how === "not_pressed") return gone
        return e.how === "shown" ? done : unknown("tick_not_seen")
      }
      case "step": {
        if (!m.steps || !m.stepKeys || !(p.index in m.steps.titles)) return no("invalid")
        // On the row for own words the arrows move within those (§5.6): off it first.
        if (m.cursor === "other") {
          const off = await go(m.options.length - 1)
          if (off) return off
        }
        // Each step is another question, and so another menu: they are told apart by their titles and their place.
        const titles = JSON.stringify(m.steps.titles)
        const stepOf = (x: Reading): number | null => (x.menu?.steps && JSON.stringify(x.menu.steps.titles) === titles ? x.menu.steps.index : null)
        for (let at = m.steps.index; at !== p.index; ) {
          const from = at
          const e = await press1(tr, p.index > from ? KEY.right : KEY.left, (x) => (from === m.steps!.index ? same(x) !== null : stepOf(x) === from), (x) => {
            const now = stepOf(x)
            return now !== null && now !== from ? now : null
          })
          if (e.how === "cut") return cutWhy(tr)
          if (e.how === "not_pressed") return gone
          if (e.how === "not_seen") return unknown("step_not_seen")
          at = e.saw
        }
        return done
      }
    }
    return no("invalid")
  }

  /** Allows what was blocked, or leaves it (TS-25): for exactly what was shown, read again right before the key. */
  async function allowIn(tr: Tracker, shown: MenuRead, p: Extract<MenuPress, { kind: "allow" }>, same: (x: Reading) => MenuRead | null): Promise<Outcome> {
    if (!shown.blocked) return no("invalid")
    const key = Object.hasOwn(shown.blocked.keys, p.choice) ? shown.blocked.keys[p.choice as keyof typeof shown.blocked.keys] : undefined
    if (!key) return no("invalid")
    const another = no("menu_changed", { says: BLOCKED_CHANGED })
    const still = (x: Reading): boolean => {
      const now = same(x)
      return now !== null && blockedAs(now, tr.mask)?.digest === p.digest
    }
    const e = await press1(tr, key, still, (x) => (x.says.kind !== "unreadable" && !still(x) ? true : null))
    if (e.how === "cut") return cutWhy(tr)
    if (e.how === "not_pressed") return (await tr.lookNow()).menu?.blocked ? another : no("menu_changed", { says: MENU_GONE })
    return e.how === "shown" ? done : unknown("nothing_changed")
  }

  return {
    type: async (id, req) => withWords(await alone(id, async (tr) => {
      const got = await putIn(tr, req)
      return "outcome" in got ? got : done
    }), req.text),
    send: (id, digest) => alone(id, (tr, dropHold) => sendIn(tr, digest, dropHold)),
    say: async (id, req) => withWords(await alone(id, (tr, dropHold) => sayIn(tr, req, dropHold)), req.text),
    stop: (id) => alone(id, (tr) => stopIn(tr)),
    press: (id, showingId, p) => alone(id, (tr) => pressIn(tr, showingId, p)),
    point: (id, showingId, index) => alone(id, (tr) => pressIn(tr, showingId, { kind: "pick", index }, true)),
    mode: (id, mode, quiet) => alone(id, (tr) => modeIn(tr, mode, quiet)),
  }
}

const working = (r: Reading): boolean => r.says.kind === "box" && r.says.working

/**
 * Whether the round from one mode to another can pass one that asks less than both, and than `left`, the one the way began in. From a mode that isn't in
 * the round nobody knows where it goes: yes.
 */
export function passesAsksLess(from: string, to: string, left: string = from): boolean {
  if (from === to) return false
  const a = (ROUND as readonly string[]).indexOf(from), b = (ROUND as readonly string[]).indexOf(to)
  if (a < 0 || b < 0) return true
  const freedom = (m: string): number => (FROM_STRICTEST as readonly string[]).indexOf(m)
  const between = a < b ? ROUND.slice(a + 1, b) : [...ROUND.slice(a + 1), ...ROUND.slice(0, b)]
  return between.some((m) => freedom(m) > Math.max(freedom(from), freedom(to), freedom(left)))
}

function withinTime(p: Promise<unknown>, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms)
    void p.then(() => {
      clearTimeout(timer)
      resolve(true)
    })
  })
}
