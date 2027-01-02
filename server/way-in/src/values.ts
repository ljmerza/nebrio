/**
 * Every number the way in holds to, each once, with what it rests on (PROTOCOL.md §1.1, §2.2, §9). A number in a
 * sentence a person reads is made from the one here (`says.ts`).
 */
import { limits as wire } from "../../codec/src/index.ts"
import { NEXT_CERTIFICATE_USED_BEFORE, NEXT_CERTIFICATE_YEARS_BEFORE, SERVER_CERTIFICATE_YEARS } from "../../storage/src/index.ts"

export const SECOND = 1000
export const MINUTE = 60 * SECOND
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR
const KIB = 1024

// ---------------------------------------------------------------------------------------------------------------------
// Ports. Each is a setting; these are what it is until the owner says otherwise.

/** The way in for apps. NEBR on the keys of a telephone, so a person finds it again without a note; above 1023, where no rights are needed, and below 32768, from where Linux hands out ports to passing connections. */
export const WAY_IN_PORT = 6327
/** A port that somebody else had is tried again this often: a server whose user has gone lets it go, and nobody waits at a screen for it. */
export const PORT_AGAIN_MS = MINUTE / 2
/** Web links: the next one, so that one line in a firewall's notes covers them. Opened by the piece that serves them, under the same rule for sources (`isAllowedSource`). */
export const WEB_LINKS_PORT = WAY_IN_PORT + 1
/** This computer alone (hooks and the command line): the next after that. Opened by another part. */
export const LOOPBACK_PORT = WAY_IN_PORT + 2

// ---------------------------------------------------------------------------------------------------------------------
// Pairing.

/** The code: 25 letters are five groups of five that a person can type; 125 bits can't be counted through. */
export const CODE_LETTERS = 25
export const CODE_GROUP = 5
/** Fetching a phone from another room takes 1 to 2 minutes; getting the app and opening it 4 to 5; one mistake and a second go, as long again. */
export const CODE_LIFE_MS = 12 * MINUTE
/** A sitting: somebody who scans the terminal's old picture does so in the same one, and hears that the computer has moved on, not that the code is another. Only the hash is held. */
export const SPENT_CODE_KEPT_MS = 3 * HOUR
/**
 * Two people behind one address who each send the old picture, the old link and two slips of the hand. It keeps a nuisance quiet:
 * the code itself can't be guessed. No time runs beside it: the count belongs to the code on display and goes with it.
 */
export const WRONG_CODES_MAX = 8
/** Every address a home's network can have, 254 of them, trying the same code. The one with the least against it is forgotten first. */
export const SOURCES_REMEMBERED_MAX = 256
/** How many refusals weren't written down is remembered this long after a source fell silent: until the code it tried is surely over. */
export const REFUSAL_NOTES_KEPT_MS = CODE_LIFE_MS
/** A line in the log for one source: often enough to see that it goes on, few enough that it can't fill the log (SAFETY CS-15). */
export const REFUSAL_NOTE_EVERY_MS = MINUTE
/** Whoever pairs in the evening, away from the computer, is back with it by the next. The app connects within seconds, so nobody who is there waits for this. */
export const NEVER_CAME_AFTER_MS = DAY
/** What a phone tries at once when it is paired: a cable and Wi-Fi, a VPN, and one IPv6 for a network that has nothing else. It hears of any others as soon as it is connected. */
export const LINK_ADDRESSES_MAX = 4
/** What an app reads of a link (PROTOCOL §2.1), and so what the page hands on. */
export const LINK_ADDRESSES_READ = 16
/**
 * The link's own length. A terminal's window has 80 columns; with four light ones at each side 72 are left, and the largest symbol within them is
 * version 13, 69 to a side. That holds 425 characters. Drawn whole and that coarse any camera reads it from where somebody sits.
 */
export const LINK_CHARS_MOST = 425
/** What a server's name gets in it at least: the whole name of most computers. A longer one is cut where the addresses leave no more. */
export const LINK_NAME_CHARS_LEAST = 24
/** As many addresses as the app's list of a server shows without a second screen: 4 in the link and as many again for what else a workshop has. */
export const TOLD_MAX = 8
/** What the page hands on at most: a link with every one of those addresses in its longest form, twice over. */
export const LINK_MAX_CHARS = 4096
/** The server's name where it is shown or sent: a computer's name has at most 63 letters in DNS. */
export const SERVER_NAME_MAX_CHARS = 64
/** A device's name and model in the list: what the request may carry (`readPairRequest`). */
export const DEVICE_NAME_MAX_CHARS = 72
/** As many devices as an app's list may hold (`snapshot.devices`); above it the newest are kept. */
export const DEVICES_TO_AN_APP_MAX = 100

// ---------------------------------------------------------------------------------------------------------------------
// Certificates.

/** Longer than a computer is kept, so nobody pairs again while it lives; not for ever, since every certificate must have an end. */
export const SERVER_CERTIFICATE_LASTS_YEARS = SERVER_CERTIFICATE_YEARS
/** The next one is made and announced this long before the end: a device seen once in two years learns of it. */
export const NEXT_CERTIFICATE_MADE_YEARS_BEFORE = NEXT_CERTIFICATE_YEARS_BEFORE
/** It is used from this long before the end: time to notice that a switch went wrong while the old one still counts. */
export const NEXT_CERTIFICATE_USED_BEFORE_MS = NEXT_CERTIFICATE_USED_BEFORE
/** With renewal in the last 60 days a phone laid away is let in for at least 60 days after its last visit, and an old copy is dead within half a year. */
export const DEVICE_CERTIFICATE_LASTS_MS = 180 * DAY
/** A third of its life: a device seen every other month never runs out. */
export const DEVICE_CERTIFICATE_RENEWED_BEFORE_MS = 60 * DAY
/** One is needed twice a year; an app that loses the answer tries again a few times. */
export const CERTIFICATES_PER_WINDOW = 6
export const CERTIFICATES_WINDOW_MS = HOUR
/** A certificate begins this much before it is made, for a device whose clock is a little behind: clocks set by the network differ by seconds, ones set by hand by minutes. */
export const CERTIFICATE_BEGINS_EARLIER_MS = 5 * MINUTE

// ---------------------------------------------------------------------------------------------------------------------
// Texts from outside.

/** One piece of a path that names a thing. Our ids have at most 36 characters, some apps' twice that. */
export const PATH_PIECE_MAX_CHARS = 128
/** The longest name a computer can have in DNS. */
export const HOST_NAME_MAX_CHARS = 253

// ---------------------------------------------------------------------------------------------------------------------
// Connections and requests.

/** The slow way: the longest an app itself waits for an answer. Whoever takes longer has been given up at the other end too. */
const SLOW_WAY_MS = 10 * SECOND
/** From the connection to the end of the TLS handshake: the slow way, and 2 seconds for whoever just got through; as long as the live connection then waits for `hello`. */
export const TLS_HANDSHAKE_WITHIN_MS = SLOW_WAY_MS + 2 * SECOND
/** The head of a request whole, counted from the handshake or from the answer before. Our apps' longest is under 1 KB, browsers send 2 to 4. */
export const REQUEST_HEAD_WITHIN_MS = SLOW_WAY_MS
export const REQUEST_HEAD_MAX_BYTES = 8 * KIB
/** A body that stands still this long is ended; an upload goes on where it stopped. */
export const BODY_STANDS_STILL_MS = SLOW_WAY_MS
/** The body of a visitor (pairing) whole: it is one or two packets, and a stranger holds no place by sending it letter by letter (SAFETY CS-24). */
export const VISITOR_BODY_WITHIN_MS = SLOW_WAY_MS
/** A request to pair has at most 300 letters of its own, each of up to 6 bytes as JSON may write it, and names for them: twice that. */
export const VISITOR_BODY_MAX_BYTES = 4 * KIB
/** An answer of which nothing moves this long has nobody to take it: the silence that means a dead connection (PROTOCOL §9). */
export const ANSWER_STANDS_STILL_MS = 90 * SECOND
/** How much of an answer that is at hand whole is given to the network at a time, so that its taking can be seen. */
export const ANSWER_SLICE_BYTES = 64 * KIB
/** How often it is looked whether a body or an answer moves: what is said in seconds is kept to a second. */
export const MOVEMENT_LOOK_MS = SECOND
/** The system asks a silent connection whether it is still there after this long, as often as an app says so by itself (PROTOCOL §9), so that a phone gone without a word gives its place back. */
export const TCP_ASKS_AFTER_MS = 40 * SECOND
/** Connections that haven't proved to be a device's, from one address. Between opening and proving lie a second or two: 8 at one moment are more devices than a home has. */
export const STRANGERS_PER_SOURCE_MAX = 8
/** The same in all, four such addresses. */
export const STRANGERS_MAX = 32
/** What one device has open at the most, counted by itself: its live connections, one for each of the 12 files of a message, and as many again for terminals, speech and looks. */
export const CONNECTIONS_PER_DEVICE_MAX = 28
/** Two ways, each while the other is being replaced. */
export const LIVE_PER_DEVICE_MAX = 4
/** A message of 100,000 letters is at most 400 kB, and a settings file replaced as text still fits. */
export const APP_FRAME_MAX_BYTES = wire.APP_FRAME_MAX_BYTES
/** So many lines from before now a terminal's first screen may bring (PROTOCOL §8), and the longest name of a session or a sign-in (`ts/common.ts`). */
export const EARLIER_LINES_MAX = 500
export const TERMINAL_NAME_MAX_CHARS = 128
/** One message of sound: one second of it. */
export const SPEECH_SOUND_MAX_BYTES = wire.SPEECH_SOUND_MAX_BYTES
/** An app gets this long to answer a close or take a refusal before the line is cut: the slow way there and back. */
export const GOODBYE_WITHIN_MS = SLOW_WAY_MS
/** The way in closing altogether waits this long for its goodbyes to go out: on a near network they take milliseconds, and the owner who turns it off is waiting. */
export const GOODBYES_WAIT_MS = 500
/** How often it is looked whether they have: nobody notices so little. */
export const GOODBYES_LOOK_MS = 10
/** The pairing page counts the app as opened when it was hidden this long without being left: some browsers say "hidden" just before "left". */
export const PAGE_HIDDEN_FOR_MS = SECOND

// ---------------------------------------------------------------------------------------------------------------------
// Passes.

/** The pass for speaking (`/v1/take`), used by the app itself at once: three tries on the slow way. It is made elsewhere, by whoever answers for it. */
export const PASS_LIFE_MS = 3 * SLOW_WAY_MS

// ---------------------------------------------------------------------------------------------------------------------
// Looking.

/** The computer's addresses: a change reaches devices within 10 seconds. Of these 2 are for telling it to a slow phone and 1 for the look itself; one more look may find a network card half set up, so there are two in what is left. */
export const ADDRESSES_LOOK_MS = 3500
/** The owner is told of other addresses once they have held this long. A router that starts anew, a cable moved to the next socket and Wi-Fi that drops out are over in less, and then nothing has changed. */
export const ADDRESSES_HELD_MS = 3 * MINUTE
/** A Mac's own programs that say what a card is: they answer in some hundredths of a second, and the server stands still for it. */
export const ASK_SYSTEM_MS = SECOND
/** With the same cards only the way out can be another: seen as soon as a person has walked from one screen to the next. */
export const ASK_SYSTEM_AGAIN_MS = MINUTE
/** What a system says of its cards and routes: some 200 bytes for a line, and a computer with hundreds of containers has a few thousand. */
export const SYSTEM_SAYS_MAX_CHARS = 1024 * KIB
/** Who is connected is told to the apps at most this often (PROTOCOL §3.3): a phone that comes and goes with its screen isn't news each time. */
export const CONNECTED_TOLD_EVERY_MS = MINUTE
/** What has run out is put away, and the certificates' dates looked at: as often as a pass lives. */
export const SWEEP_MS = PASS_LIFE_MS

// ---------------------------------------------------------------------------------------------------------------------
// The owner's socket.

/** One command: a line. The longest holds a name or an address; the rest is room. */
export const OWNER_LINE_MAX_CHARS = 64 * KIB
/** The longest path a Unix socket may have on every system we run on: a Mac's 104 bytes, one of them the ending zero. */
export const SOCKET_PATH_MAX_BYTES = 103
