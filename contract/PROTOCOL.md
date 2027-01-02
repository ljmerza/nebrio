# Nebrio protocol, version 1

Everything an app (phone or desktop) and a server say to each other. The exact shape of every body is the TypeScript in
`ts/` (types beside their readers); each message below has at least one example in `fixtures/` under its own name
(`<name>.json`, or `<name>.request.json` and `<name>.answer.json`; `~variant` files show further cases). This document
says who sends what, when, what each field means where the types don't say it, every refusal and what the person can do,
limits, ordering, repeats, catching up and versions. It is the first version of the contract, for program 1.0.0; how a later one grows is said in
one place, §7. The reason for a number stands beside it in the part that keeps to it.

The program is called Nebrio and its command `nebrio` (short, for terminals, `nb`). The product word in `GET /v1/hello`
is `product: "nebrio"` and the link scheme is `nebrio://`.

Words: **app** is the phone or desktop client; **server** the Nebrio program beside the agents; **device** an app
installation paired with a server; **the person** is the owner.

---

## 1. Basics

### 1.1 Transport

- A person comes from the same house, from inside a VPN, or sits at the computer itself; nobody else has business here. So the
  source address of a connection is judged first, before a byte of TLS is answered, and one that is in none of these ranges finds
  the connection shut again without a word:

  | Where the person is | Source addresses |
  |---|---|
  | at the computer itself | loopback |
  | in a VPN that hands out carrier addresses, as Tailscale does | `100.64/10` |
  | in the house, or in a VPN with addresses of its own | `10/8`, `172.16/12`, `192.168/16`, `fc00::/7` |
  | on a cable or a network that gave out no address | `169.254/16`, `fe80::/10` |

  Two TCP ports listen, and this holds for both: 6327, or the one chosen at setup (§11.10), for the apps, and 6328 at first for links to
  web pages (§6.9). They speak HTTPS alone, over TLS 1.2 or 1.3.
- No authority vouches for the server: it issues its certificate itself (EC P-256, for 15 years). The app goes on only
  if the SHA-256 of the certificate's DER equals a pinned fingerprint for that server and the time is within the
  certificate's dates. Host names, addresses and every certificate authority are ignored. This check happens in the
  handshake, before the app sends anything, including its own certificate. It is made anew for every connection: no TLS session is
  resumed and no kept connection outlives a new try, since both skip the check of the dates.
- The server always asks for a client certificate and never requires one at the TLS layer; it judges at the HTTP layer
  (§1.3). The app offers its device certificate only after the server's certificate has matched the pin. TLS sessions aren't taken up again
  and there is no early data: a device's certificate is worth something only in a handshake that its key has just signed.
- No proxies on the direct way; no HTTP cache; redirects are never followed (a 3xx is treated as "not Nebrio").
  Released apps never use plain HTTP.
- Bodies are UTF-8 JSON (`content-type: application/json`) unless said otherwise. Live traffic goes over WebSockets
  (RFC 6455): one per server for everything live (`/v1/live`), and one per open terminal (`/v1/terminal`).
- A web page from elsewhere can't read an answer, as none ever carries a CORS header. There is `x-content-type-options: nosniff`
  and `cache-control: no-store` on every answer.

### 1.2 The two ways to a server

A server is reached **directly**, at one of the addresses it reports (`ServerFacts.addresses`, the local network or a VPN
into it), or by **the paired address**, the address in the pairing link when it differs (typically the owner's stated
address, e.g. a VPN host name).

Only addresses that a phone can be in the same network with are reported. Which those are the system says, and no name of a card: a card with a plug or an antenna, whatever is built on one
(a bridge, a bond, a VLAN), and a tunnel with others at its end are; a bridge that has only containers or virtual computers on it, a card some program made up, and a tunnel that merely
carries the computer's own traffic out end on the computer itself. The card by which the computer goes out itself comes first, then its other cards, then VPNs; IPv4 before IPv6, and of IPv6 one address
for each card, a lasting one where there is any. At most 8 are told. Where the owner knows of a way that the system doesn't show, `nebrio way-in address` names it.

Both are the same listener with the same pinned certificate; only the address differs.
Which one is used is the app's choice (DESIGN.md §5.2); the server doesn't care.

### 1.3 Who may ask what

**What makes a device this device is one key**: EC P-256, made in its protected store and never leaving it. It speaks in one place only, the TLS handshake: the server asks for a client certificate, and whoever offers one
has to sign that very handshake with its key ("CertificateVerify" in RFC 8446 and RFC 5246). So a request carries nothing that proves anything, no header and no signature of its own: there is nothing in it to copy, and what was
recorded of one connection fits no other.

| Asked on a connection | What is open |
|---|---|
| without a client certificate | `GET /v1/hello`, `GET /v1/app.apk`, and while a code is on display `GET /join` (the pairing page) |
| with any certificate for a key, whoever made it | also `POST /v1/join`, which wants the code besides, and `POST /v1/certificate`, for the key of a paired device |
| with the certificate the server last gave this device, within its dates | everything |

For everything in the last row the server judges in this order:

1. No client certificate → `401 certificate_needed`. That is a stranger, or an app whose key store didn't answer: nothing can be said of the device, so nothing is said.
2. A certificate whose key is no paired device's → `401 device_unknown`. Final: the pairing is over, and only this cause ends one. It can be believed, since the server knows its devices by the key and by nothing that wears out.
3. The key of a paired device, but another certificate than its last, or one past its end → `401 certificate_needed`. The app asks for the next (`POST /v1/certificate`) silently and tries again.
4. Otherwise the request is read.

The server looks at the key first and at the certificate second, because the two answer different questions: whose this is, and whether it may still come in with what it has. It keeps the SHA-256 of the public key and the fingerprint of the certificate; with neither
can anybody sign a handshake.

After the judgement an unknown `/v1/…` path is `501 server_too_old`, any other unknown path `404 gone`, a known path with the wrong method or one that isn't plain (`//`, `..`, encoded
slashes) `400 invalid`. While `devices.json` can't be read, a right pairing code is answered `503 server_broke` `later` and isn't spent.

Any other path is refused without being read. Nothing administrative is on
this port at all: the server's administrative commands talk to it over a Unix socket (mode 0600) that only the owner's
user can open, never over the network, and a request relayed from elsewhere can't reach it.

### 1.4 Times, money, ids

- Times are integers, milliseconds since 1970 UTC, by the **server's** clock (`At`). The app keeps a clock offset per
  server from `snapshot.serverTime` and every `tick.at` (offset = server time − local receive time, smoothed), and
  computes ages and countdowns in server time. A duration that comes out negative is shown as zero; one beyond a day for
  a turn is shown without seconds. Durations on the wire are whole seconds (`…Seconds`).
- Calendar days are `YYYY-MM-DD` in the server's time zone.
- Money is `{microUsd}` (millionths of a dollar), exact; shown to the cent.
- Ids are opaque strings (`ts/common.ts`). Who makes each is written there.

### 1.5 Not known, none, no

- An optional field that is **absent** means "not known" (or "this server is too old to say").
- `null`, where a type allows it, means "known to be none" (e.g. `appOffer: null`: there is no app on offer).
- `false` and `0` mean no and nought, and are only sent when known.
- Where those three can be confused in a way that matters, the type has explicit states instead (`AccountStanding`
  `unknown`, `Allowance` `nothing_yet`, `SessionUse.memory` `unknown`, `Battery` absent vs `none`, sub-agent state
  `ended_unknown`, background command `cant_tell`).

### 1.6 Reading a newer side's messages

Both sides read tolerantly (`ts/read.ts` implements exactly this):

| Met | The app does | The server does |
|---|---|---|
| A field it doesn't know | Ignores it. | Ignores it. |
| A word it doesn't know in an open set | Keeps it; shows it neutrally (the server's sentence where one is given, else a generic word such as "other"); never treats it as permission, as "fine" or as "done". | Refuses the request `invalid` with `field`, unless the word is optional, in which case it ignores the field. An optional word that changes what is started (`image` of an isolated start, a schedule or a preset, §11.16) is refused like a required one. |
| A variant (`kind`) it doesn't know | Leaves the thing out, or shows a plain neutral line. An unknown ask can be opened but never allowed. An unknown chat entry is left out. An unknown account trouble shows `says` and "check again", never "fine". | Refuses `invalid`. |
| An event `type` it doesn't know | Ignores the frame (it still counts for `seq`). | — |
| An answer to a request type it doesn't know | Can't happen: answers name a request it sent. | Answers `refused` with `server_too_old` (§5) and `update: "server"`. |
| A missing required field or a wrong type | Drops that frame. If it was an answer, the outcome is "not known whether it got there" (§4.3). If it was the snapshot, reconnects. | Refuses `invalid`. |

Two rules decide what a mistake costs. In a **list whose items stand for themselves** (sessions, devices, chat entries, search results, history, schedules,
providers, folder entries; `each()` in `ts/read.ts`) an item that can't be read is left out and counted, and the rest is kept. Anywhere else the frame is
dropped as the table says. A session left out is not taken for gone: the app keeps the row it had, marked as old, until it can read a newer one.

### 1.7 Sizes

| Thing | Limit |
|---|---|
| A frame from the server | 4 MiB |
| A frame from an app | 1 MiB |
| A message's text | 100,000 characters |
| A side question | 4,000 characters |
| A session name | 72 characters |
| A provider name | 36 characters |
| Attachments per message | 12 |
| One attachment (never empty) | 25 MB |
| Viewing a file | 32 MB |
| Text shown from a file | the first 100,000 characters |
| Downloading a file | 2 GB |
| A folder listing (the total is given) | 1,000 entries |
| An app log upload | 5 MB |
| App log uploads per device | 6 in an hour |
| Chat page | 60 entries |
| A pairing link pasted into the desktop app | 4,096 characters |

A MB is 1,024 times 1,024 bytes and a GB 1,024 MB, wherever this contract limits a size; an app that shows a limit counts the same way.

Anything over a limit is refused `too_large` with `limit`, `limitUnit` and, where known, `size`.

A provider's name that is too long is `invalid`, `field: "name"` (§6.8); the other lengths of text are `too_large`. A frame from an app over its
limit is dropped unread, since not even its `requestId` may be trusted, and the connection closed (1009, §3.6), a first frame too: whatever is in it, it is never read to see whether it was a `hello`. A frame of the server's own that would be over 4 MiB is never
cut: the connection is closed 1011 and the owner's log says so.

### 1.8 In which order words are listed

A list of words, here, in `ts/`, in `kotlin/` and in LISTS.md, goes by the alphabet, with a word for "the rest" (`other`) at its end. Nobody then reads a meaning into the order, two people adding a word
put it in the same place, and none of it decides what a screen shows: a screen that offers choices has an order of its own, said where the screen is described. Only the lists of this table have another one, each for its reason; `check.ts` holds
every other list to the alphabet and these to their row, of which a list may leave words out.

| The words, in their order | Why this one |
|---|---|
| `managed`, `command_line`, `session`, `local`, `project`, `user`, `plugin`, `codex_config` | Where a setting or a rule comes from: what wins over the others stands before them (the agent's own order); the last two compete with none. |
| `session`, `project`, `everywhere` | How far a yes goes, the narrowest first: a hand that slips onto the first gives least away. |
| `read_only`, `plan_first`, `ask`, `refuse_unasked`, `accept_edits`, `own_judgement`, `skip_asking` | By how much happens without the person, least first. The app offers them in this order too. |
| `maker_only`, `places`, `internet_only`, `home_network` | How far an isolated session reaches, the least first. |
| `helper`, `workflow`, `isolated`, `agent_program`, `announced`, `command`, `tool_call`, `watch` | As a sentence names them to the person: agents, then what a script says of itself, then what merely runs (§11.18). |
| `running`, `asks_you`, `in_line`, `succeeded`, `failed`, `stopped`, `ended_unknown` | What is still to end stands before what has ended. |
| `ask_first`, `kept_shut`, `in_words` | A yes the person can give, then a lock, then what only a sentence can tell (§6.10). |
| `not_installed`, `too_old`, `turned_off`, `unreachable`, `signed_out`, `held` | The first thing in the way of an agent's start: each can be told only when those before it are out of the way. |
| `key_refused`, `address_wrong`, `empty`, `cap_reached`, `paused`, `silent`, `other` | What the person must mend, then what only passes. |
| `answer`, `sign_in`, `pay`, `key`, `address`, `hold`, `provider` | What is mended on the phone in a moment stands before what is somebody else's decision or asks for another place to work. |

---

## 2. Before trust, pairing, and binary transfers (HTTP)

### 2.1 The pairing link

The server's pairing command shows a QR code of the link and the link itself, with how long the code lasts (12 minutes) and
that it works once, the SHA-256 to compare before the app is installed where an app file lies on the server, and a warning that somebody else who gets it could pair a device of theirs.

```
https://<address>:<port>/join#speaks=1&proof=<fingerprint>&code=<code>&at=<address>,<address>…&paired=<address>&name=<name>
```

- Everything after `#` is never sent by a browser, so the code never reaches a request line or a log.
- The parts, in this order; a reader takes them in any order and passes over names it doesn't know:
  `speaks` the protocol (1), first, so that an app that doesn't fit says so before anything else; `proof` the server certificate's SHA-256, hex;
  `code` the one-time code (25 characters of base32, 125 bits); `at` the direct addresses `host:port`, the likeliest first, with commas (IPv6 in brackets): a server puts in 4 at most, so that the picture of the link stays coarse enough for any camera, and an app takes up to 16;
  `paired` the paired address if it isn't one of those (optional); `name` the server's name (a claim, percent-encoded), last, as the only free text.
- The app also accepts `nebrio://join#…` with the same fragment (what the pairing page hands over) and finds such a
  link anywhere inside pasted text. On a computer, a link opened anywhere comes to the window that is open (DESIGN §10.9).
- Not a pairing link: no code, or no fingerprint, or a fingerprint not 64 hex characters, or no address at all. A link without a valid fingerprint
  is refused outright: no address in it may be used, because nothing could be recognised there.
- What a link says is cleaned before it is shown. The name becomes one line: whatever breaks a line or is a blank of any width counts as one space, and signs that show nothing or turn the direction go. Letters keep the marks they are written with, in every script, up to
  two general marks and four of the script's own on one letter; what is piled higher falls away. It is cut at 64 characters, never inside a letter with its marks. An address has to read as an IP address or a host name, and one that isn't private, of a VPN or link-local is dropped.

### 2.2 Pairing, step by step

1. **Hello, in parallel.** For every address in the link, at once, the app opens pinned TLS and sends `GET /v1/hello`
   with a limit of 4 seconds. No code and no certificate is sent. The first answer that comes back decides.
2. **Versions.** If `speaks` doesn't contain 1, nothing more is sent: the app says which side to update
   (`max(speaks) < 1` → the server; otherwise this app) and, if `appOffer` is newer, offers it. If `pairing` is false,
   it says to run the command again and leave it up.
3. **Key.** The app takes its key out of the protected store, or has one made there, and writes a certificate for it itself (X.509, signed by the key, any name). That certificate vouches for nothing; it is the form in which TLS lets a key show itself.
   A store that says no stops the attempt here, before the code is spent.
4. **Pair.** On a new connection to the address that answered, opened with that certificate, `POST /v1/join` with the code. A yes is the whole of it: the device is in the list, and the answer has its certificate. The app keeps it and connects (§3).

**Broken off halfway.** There is no half-paired device: the server writes the device down with its certificate in one step, and answers then.

- *The question didn't arrive:* nothing has happened, and the code is still good.
- *The answer didn't arrive:* the app asks again, up to twice by itself, then when the person tries again. The server knows the key that used the code and gives it the same yes with a new certificate, for as long as the code would have been good. Anybody else with that code hears `code_spent`.
- *The person gave up:* the app forgets the attempt, takes no answer for it any more and never comes in with it. An entry the server may have made by then has no user; one that hasn't connected within 1 day of being paired is taken off the list, with whoever took a code and never came.
- *It was a computer this app was paired with already:* the key is the same, so its entry is too. If the attempt is broken off, the old pairing goes on; at most its certificate has been replaced, and it gets the next one.

**Why it is made so.** What must hold leads to each part:

- *Only somebody who sees the computer's screen may add a device.* So the code is shown there and nowhere else, for minutes, and works once.
- *Nothing copied or overheard may be enough.* So a device proves itself by what can't be copied, a signature made in its store for this one connection. That signature is the whole proof.
- *Whoever comes back from half a year in a drawer shall not have to pair again.* The key doesn't wear out, so it is what the server knows the device by. The certificate does: it bounds how long a connection made with it may be believed, and the next one takes the place of the last at once.
  Each use of it takes the key's signature.
- *Asking for the next certificate has to be worthless to a thief.* The request is empty and says nothing: sent again from elsewhere it is a request without a key, and `certificate_needed`. A signed request in the body (PKCS #10) would be good for ever and could be sent again by whoever saw one, to push out the device's certificate in use.
- *One question, one answer.* Two steps with a waiting time between them would need a state in which the device is neither in nor out, and a rule for each way of getting stuck there.

#### `http.hello.answer`

`GET /v1/hello` → `HelloAnswer` (`ts/connection.ts`). Whoever gets through TLS may ask, paired or not. So it has
nothing secret: what versions it speaks, its name, kind of computer, version, the app on offer and whether a code is on
display. A
version that can't be determined counts as that side being out of date.

#### `http.pair.request`

`POST /v1/join`, body `PairRequest`, on a connection opened with a certificate for the device's key. Only accepted while a code is on display. The code travels only in this body.
`device` says what the list of devices shows (`name`, `model`, `platform`) and `appMark`, by which the server finds the entry to drop when a new key comes (`app-` and 16 hexadecimal digits, 20 characters, made by the app from chance and never taken from the hardware).

#### `http.pair.answer`

`200` with `PairAnswer`: whose server this is, the device's id, and its certificate (issued by the server's own, for the key of this connection; the name in it is the server's to write). Connections the device had with an earlier certificate are closed with the code for a replaced
one (§3.6).

- The same key again is the same device: it keeps its `deviceId`, and with it whatever it had set; its name, its model and when it was paired are the new ones.
- Another key of the same installation is an app that has lost its key. The entry with the lost one goes, its connections and terminals are closed, and `replaced` names it. This is all that `appMark` is for; it proves nothing, and whoever could misuse it has a code from the owner's screen.

Refusals (`http.refusal`, status in brackets), all checked in this order. The first three cost no code:

| Cause | When | What the person sees and can do |
|---|---|---|
| `version_mismatch` (426) | `protocol` isn't one the server speaks. Checked before the code, so the code isn't spent. | "Update the server" or "Update this app" (`update`), with the app offer if any. No retry. |
| `certificate_needed` (401) | The connection came without a certificate. | No app of ours asks so. |
| `invalid` (400, no `field`) | The key isn't EC P-256: the one kind every protected store makes, and so the one kind the server signs for. | No app of ours asks so. |
| `too_many_codes` (429, `Retry-After`) | From this address came 8 wrong codes for the one now on display. With another code, or when this one lapses, it may try again. | "That was a wrong code too many. Have the computer show a new code, then scan that." `retryAfterSeconds`: until the code on display lapses by itself. No retry button before then. |
| `no_code_showing` (409) | No code is on display. | "attic-box isn't pairing at the moment. Go to it and run its pairing command. The code has to stay on the screen until you read here that it worked." Retry once it's up. |
| `code_spent` (410) | The code ran out (12 minutes), was used with another key, or was replaced; remembered for 3 hours. | "The computer has moved on from this code. Have it show a new one, then scan that." No retry. |
| `code_wrong` (403) | Any other code. Counts towards the limit on wrong codes. | "The computer is showing another code than this one. Scan what is on its screen now." No retry. |
| `server_broke` (500) | — | "A fault in the server stopped this." Retry. |

**What the wrong ones meet**, and what each rule is against:

- *Somebody tries codes until one fits.* 125 bits can't be tried through, and after its eighth wrong one an address hears nothing more of the code on display, not even whether the next is right.
- *A child at the family laptop types codes for fun while somebody pairs a phone on the same network* (example 9). The laptop is told to stop, and the phone next to it pairs: each address has its own count, and it counts for the code on display alone.
- *Two come with the right code at the same instant.* Finding it right and using it up is one step in memory: one is in, the other hears `code_spent`. If the device then can't be written down, the code is good again.

#### `http.certificate.answer`

`POST /v1/certificate`, without a body, on a connection opened with any certificate for the device's key: the last one, also past its end or replaced since, or one the app made itself. The app asks from `renewFrom` on (60 days before the end), and after `certificate_needed`.
`200` with `CertificateAnswer`. From this moment the device has this certificate and no other; connections made with the
previous one are closed with the code for a replaced certificate (§3.6). If the answer is lost, the app hears `certificate_needed` at its next connection and asks again.
Refusals: `certificate_needed` (401: no certificate), `device_unknown` (401: no paired device has this key; the pairing is over), `wait_first` (429: more than 6 in an hour; each writes the list to disk, and a device in order asks for one twice a year).

#### `http.refusal`

An HTTP answer that isn't 2xx has a `Refusal` as its body (`ts/common.ts`; what is in it: §5). These come:
400 `invalid`, 401 `device_unknown` / `certificate_needed`, 403 `code_wrong` / `forbidden` /
`file_refused`, 404 `gone`, 409 `no_code_showing` / `stale` / `busy` / `moved` / `not_controllable`, 410 `code_spent`, 413 `too_large`, 416 (range),
426 `version_mismatch`, 429 `wait_first` / `too_many_codes` (with `Retry-After`), 501 `machine_cannot` / `server_too_old`,
500 `server_broke`, 503 `server_broke` with `retry: "later"` (e.g. the device list unreadable, STORAGE.md §2.3).

### 2.3 The pairing page

`GET /join` (HTML, no JSON). Exists only while a code is on display (404 otherwise). It names the server and hands the link over to the app. The browser's warning comes before it, so the terminal tells the person
beside the code what to press, and why that is safe here: "Expect a warning in the phone's browser; choose Advanced there, then go on. A browser takes only certificates signed by companies on its list, and attic-box signed its own. The Nebrio app needs no such list: the code says which certificate is the right one." The page answers the same question for whoever wonders afterwards. The page's
script builds every hand-over from `location.hash`, so the code never reaches the server through the page. The page writes
into the hand-over link the address the browser actually connected to, taken from the server's own socket (the local address
of the accepted connection), never from any header the visitor sent; the app tries that address first.

It has three faces, told apart by the query (`?open` and `?download`), which holds nothing else and is in no way read by the server:

| Address | Shows | Does by itself |
|---|---|---|
| `/join#…` (the link) | "Opening Nebrio…", and the button "Open in Nebrio" | On an Android phone, once: goes to the hand-over with `S.browser_fallback_url` = this same page as `/join?open#…`. Elsewhere nothing: it shows the button. |
| `/join?open#…` | "Tap to open Nebrio", and the button | Nothing, ever. Chrome comes here after its warning about the certificate, because it then opens no app without a tap. |
| `/join?download#…` | The download with plain install steps and the file's SHA-256 (the one shown beside the code), or, without an app file, where the released one is; below it "Open in Nebrio" for when it is installed | Nothing. |

- The hand-over is `intent://join#<fragment>#Intent;scheme=nebrio;package=<app id>;S.browser_fallback_url=<address>;end`,
  the address percent-encoded, with the fragment. On a tap of the **button** the address is `/join?download#…`: the browser goes
  there only when the app isn't installed. By itself the page never leads to `?download`: an app that is there but wasn't opened
  must not look like one that is missing. A small line "Nebrio isn't installed, or only the older one" leads to `?download` on every face.
- Every face says at its foot that Nebrio isn't made by, or connected with, the makers of the agents (DESIGN §10.20).
- If the fragment is missing on `?open` or `?download`, the page takes the one it put into this tab's `sessionStorage` before it
  handed over, and empties that when the app was opened or the tab closed. With neither, it says to scan again.
- Beside the button it has "Copy the link", which copies the whole `nebrio://join#…` address, for a browser that opens nothing by itself.
- **The download is an ordinary link** to `/v1/app.apk`: no `download` attribute, no script, no new window (§2.4). Chrome
  then fetches it in the tab, where the person's yes to the certificate counts.
- Nothing foreign runs on the page or around it, and nobody learns where it was: `referrer-policy: no-referrer`, and a content policy that lets in its own script and style and no
  page around it (`frame-ancestors 'none'`). A link opened from it is a link from outside: the app asks (CS-16).

### 2.4 Binary transfers

These carry no JSON body in the success case. Errors are `http.refusal`.

- **App file.** `GET /v1/app.apk` (also without a certificate, for the pairing page). `content-type:
  application/vnd.android.package-archive`, `content-length` when known, `etag: "<sha256>"`, `accept-ranges: bytes`.
  Resumes with `Range` + `If-Range: "<sha256>"`. Never with `content-disposition`: a file marked as a download is fetched
  outside the tab, where the person's yes to the certificate doesn't count, and never arrives.
- **Asked for what can't be had.** A range that begins behind the end: `416`, `invalid`, with `content-range: bytes */<size>`. A ticket that is
  spent, too old, unknown or another device's: `404 gone`, before any upgrade. A part of an upload that isn't the last: `202` with `x-received`; one that begins
  past what arrived: `409 invalid`, field `content-range`, with `x-received`; a second one of the same id at once: `409 busy`.
- **Fetching a file** is `GET /v1/files/content?path=<path, percent-encoded>`, for whatever could be opened as well:
  `files.open`. `etag` is strong (device, inode, size and modification time, hashed); `content-disposition:
  attachment; filename*=UTF-8''…`. Resume with `Range` and `If-Range: <etag>`: if the file changed, the server sends
  `200` with the whole new file, and the app discards the part it had (never a half-and-half file). Over the download limit (§1.7):
  `413 too_large`. The file is opened by the descriptor that was judged (no re-resolve); if it was swapped for a link
  since, `403 file_refused` (`swapped`).
- **Private view.** `GET /v1/view/<ticket>` serves the picture behind a `files.view_private` ticket: good for 30 seconds,
  this device only, `content-disposition: inline`, no ranges. Plans come back as text in the answer itself.
- **Upload.** `PUT /v1/uploads/<uploadId>` with the bytes, `content-type` as the phone saw it, and `x-file-name`
  (percent-encoded; the sender's claim). The app makes `uploadId` before the first byte; repeating the PUT with the same
  id is safe. To resume, `PUT` with `content-range: bytes <from>-<to>/<total>`; `HEAD /v1/uploads/<uploadId>` answers
  `x-received: <bytes>`. Refusals: `too_large` (over the limit of §1.7), `invalid` (empty, or the name can't be written into a
  message safely), `wait_first`.

#### `http.upload.answer`

`200` with `UploadAnswer` once all bytes have arrived. `name` is the cleaned name (one line, no path, no control or
direction characters, at most 72 characters: of a longer one the first 44 and the last 27 with a `~` between, so that a number, a date and every ending stay) used when the file is mentioned; files are stored under the server's own
name and the sender's name never decides where. Photographs are reduced by the app before upload to 2,576 pixels
on the long side; screenshots aren't.

- **App log.** `POST /v1/app-logs` with the app's debug log as `text/plain` (the limits of §1.7).
  Never interpreted, served or copied into the server's own log; stored under the server's own name.

#### `http.app_log.answer`

`200` with `AppLogAnswer`: the full path where the file now is, so the person can copy it and tell an agent to read it.
The owner is told on the server that a log arrived, from which device and how large, and not what is in it.

---

## 3. The live connection

### 3.1 Opening

`GET /v1/live` upgraded to a WebSocket, on a connection opened with the device's certificate (§1.3). Where that isn't enough
the server answers the upgrade with the refusals of §1.3 as plain HTTP. Each device may hold at most 4 live connections to a server; of connections that haven't yet proved to be
a device's the server holds at most 32, and 8 from one source address, counted apart from the devices' own, so that no stranger can take a device's place; it closes a connection that hasn't sent `hello` within 12 seconds.

#### `hello`

The app's first frame (`HelloFrame`). Nothing else is accepted before it: anything else as the first frame closes the connection with 1011, and the app reads no more into that than §3.6 says. If `protocol` isn't 1 the server closes with
the close code for versions that don't fit (§3.6) after sending nothing. The server answers with `snapshot`.

#### `tick`

Either side sends `tick` when it has sent nothing else for 40 seconds. The server's carries its clock (used for the
offset). An app that hears nothing for 90 seconds (just after the app was opened: 10 seconds) treats the connection as dead and
reconnects; just after opening it sends a `tick` at once, so that this is soon known. An app that sends a `tick` hears something within 1 second. If the server had sent nothing in the second before, it answers with a `tick` at once. If it had, it waits
out the second: whatever else it sends in it is answer enough, and if there is nothing, a `tick` goes at its end. The server closes (§3.6, silent too long) a connection that has sent nothing for 90 seconds. WebSocket ping frames may also
be used; they don't replace `tick`.

### 3.2 The picture and its changes

- The server's first frame is **`snapshot`** with `seq: 1`: everything every screen needs (`SnapshotEvent`), taken at a
  single moment. Every later event on the connection has the next `seq`. An app that sees a gap in `seq` reconnects (it
  can't otherwise know what it missed).
- The server takes the snapshot and starts queueing later changes under one lock, so no change can fall between the two.
- Every event carries a whole unit, never a difference: a whole session summary, a whole agent status, the whole device
  list. Applying the same event twice is harmless. The only exceptions are `chat_update.appends` (§3.4) and
  `session_activity` (whole per session, but a newer replaces an older).
- **After any gap** — a reconnection, a server restart, a phone that slept — the new snapshot **replaces** everything
  the app held for that server. What isn't in it is gone: an ask no longer open disappears with its notification, a
  session not listed leaves the list (its chat stays readable from the app's cache, marked as not live). A request still
  open in the snapshot is brought to the person's attention again if the app hasn't already announced that ask id
  (announcements are remembered by ask id, STORAGE.md §4.2).
- Open conversations are re-followed with their cursors (§3.4).
- Who can't keep up starts afresh: with more than 6 MiB waiting for it, a connection is closed (§3.6, fell too far behind), and the app comes back and
  gets a fresh snapshot.

### 3.3 Events

#### `snapshot`

See §3.2. `sessions` holds every session on the list (not history). `activity` holds the latest activity of sessions at
work. `agents` lists each agent the server knows of; an agent not installed and never turned on isn't listed at all, so
it leaves no trace. `providers` is absent on a server without the feature.

#### `server_changed`

`notices`, when there, are what the server found in its own files, or what an update changed: `changed_outside` (a program changed what only a person may; it was put back to the narrower), `internet_off` (after an update from a version without the switch: isolated sessions, which are on here, have no internet until it is turned on, §11.19), `set_aside` (a file couldn't be read), `newer_version` (a later Nebrio wrote it), `not_sent` (a part of a card, or an answer, couldn't be sent to the devices as it was; the rest came).
Each goes once to every device: to one that is connected at once when it is found, to any other right after its next snapshot, for as long as the server runs. The app shows `says`, as it shows that a device was paired.
At most 10 come in one `server_changed`; the rest follow in further ones right behind it, the oldest first, and none is left out.
`changed_outside` also stands for work kept of an isolated session (its patch) that isn't as the server wrote it: then nothing was put back, the work isn't brought or handed out, and `says` tells that.

All that is known of the computer (`ServerFacts`). It comes when the name is another, no more than 10 seconds after an address a phone could use is (Docker's networks, which come and go all day, are none), for the battery (at most
once a minute) and when features change (after an update). The app updates the direct addresses it tries and, if the
identity has a new `successor`, adds that fingerprint to its pins.

#### `settings_changed`

The server-wide switches, after any device or the owner changed one. `changedBy` names the device when a device did.
Takes effect for everybody at once (e.g. a folder that got its yes or lost it, §6.7: every device's next `files.list` and every
session's `folderAccess` follow; sessions are re-sent).

#### `devices_changed`

Who is paired, whenever that changes: one added, taken off, renamed. Coming and going of connections counts too, told once a minute at the most.
`paired` is set once, on the event right after a new pairing completes: the other devices show "A new device, Larkspur
Slate, was paired with attic-box" as a safety notice.

#### `app_offer_changed`

The app on offer changed (a new release fetched, a newer file placed by the owner, or withdrawn: `null`). Sent within
10 seconds of a file appearing.

`trial` marks the build to try. Android holds it for another app than the released one, so each app looks only at an offer of its own kind; the pairing page then
hands the code to the build to try. A server offers it for as long as the owner has its file in `app/`, and no released app beside it: whoever placed it there set this server up for a trial. A file of any
other id is never offered.

#### `server_update_changed`

The self-update state changed: switch, what it is doing, the last update, a failure (`nextTryAt`, or `null` once it
has given up on that release), or the failure going away. Absent from the snapshot on servers that don't know the
feature: the app then shows no switch. Where it can't update itself, `why` says which case it is and `howToUpdate` the whole way, which the app shows as it came: `container` (DESIGN §11.6: build anew and start), `system_package` (the package came from an administrator and is replaced by one;
the server goes on as the old one until its user runs `nebrio setup`), `source_checkout`, `mac`, `not_a_service`, `not_published`.

#### `server_log_changed`

The server's debug log went on or off (including by itself after 1 day).

#### `session_changed`

One session as it now is, new or changed, complete (`SessionSummary`). About once a second at the most when nothing moved but
`turn`, `stirredAt` and `workingWord` alone; at once for a change of state, asks, menu or queue.

#### `session_gone`

A session left the list: `ended` (to history), `taken_off`, `moved` (with `moved`: the app follows the person to
`moved.to` if they were in it, and redirects drafts, waiting messages and notifications), or `deleted` (the agent's
file is gone).

#### `session_activity`

The clock and counters on the card of a session at work, and of its sub-agents: a second apart at the least, and none when it rests. A newer
one replaces an older. Sub-agent state `ended_unknown` a minute after its last word once its agent's program is gone; corrected if it
speaks again (a sub-agent runs inside that program: the minute is for a session just being begun again elsewhere). `todo` names what is left, never what was ticked
off. `workflows` count their sub-agents, each for itself: a second one for the same step is one more. A sub-agent that became an isolated session isn't among `helpers` once that session, or its entry in the line, is there (§11.3).

#### `ask_settled`

An ask was settled: how, by whom (`this_device` is never sent; the server says `other_device` with `deviceName`, and
the device that answered learns from its own answer), at what time. Every device removes the ask and its notification.
The chat records the outcome through `chat_update`.

#### `message_returned`

Words that waited here or in the agent's queue won't be typed any more. The session ended and wasn't resumed within
1 hour, stopping the turn emptied the agent's queue, the agent refused it, or a copy wasn't wanted. `may_have_arrived`: the server ended while handing it over and can't tell what became of it (§6.3), and its session has
ended since, or it was a schedule's. Its words
and files go back into the box of that session (STORAGE.md §4.1 keeps them), with `says` shown beside them.

#### `agent_changed`

The whole `AgentOnServer` of one agent: account, models out, usage, sign-in end, update, health summary, jobs behind.
Sent within a second or two of anything that would raise, change or remove a card, meter, alert or promised time.

#### `providers_changed`

The whole provider list (keys never included; `hasKey` only).

#### `signin_changed`

The sign-in under way changed, or ended (`null` after it finished more than a minute ago or was cancelled). Every device
sees the same attempt.

#### `side_answer`

A side question's state and answer. `answered_elsewhere`: it was answered where the server couldn't read it; the
terminal has it.

#### `chat_update`

Changes to a conversation this connection follows (§3.4).

#### `setup_files_changed`

An agent's settings files changed on disk (from anywhere). An open setup page reads again (`setup.read`).

### 3.4 Conversations: paging and following

- Entries have a stable `id` and an `order` (§`ts/chat.ts`). Pages and live changes join by `order` and merge by `id`,
  so nothing is shown twice and nothing is missed, whatever arrives while a page is being fetched.
- Opening a chat: `chat.follow` without a cursor returns the latest page (60 entries, `reset: true`) and starts live
  updates. Scrolling up: `chat.page` with `before` = the lowest `order` held. `reachedStart` says the beginning is reached.
- Reconnecting with the chat open: `chat.follow` with the cursor the app holds. If the epoch is the same and the server
  still has the revisions since, it answers `reset: false` with only what changed or was added; otherwise `reset: true`
  with the latest page, and the app discards its copy of that conversation (keeping the person's scroll position by
  entry id when it can).
- `chat_update.revision` counts up by one per update of that conversation. A gap → follow again with the cursor.
- `appends` add text to an entry still being written; if the app's copy has a different length than `from`, it
  follows again.
- A very long output comes cut to its end (`Output.cutAtStart`, `totalChars`).
- Sub-agents' conversations are followed only while open (`helperId` in the reference).
- `helper` on the wire is what Claude Code, and so everything a person reads, calls a sub-agent.
- A sub-agent's entry (`kind: "helper"`) says its kind in the agent's own word (`helperType`, "Explore"), and once it is over what it used in all
  (`tokens`) and how often it used a tool (`toolUses`). Each is left out where the agent's files don't say it, and the last two while it runs: what
  they are then, `session_activity` has.
- Changes to a conversation are gathered for a tenth of a second and go as one `chat_update`.

### 3.5 Session moves

When a conversation becomes another (going back, clearing, moving to the other agent, a copy, moving provider), the
server sends `session_gone` with `moved` for the old one (unless it stays on the list, as after clearing), and
`session_changed` for the new one, whose `cameFrom` points back. A device that was away learns it from `session.lookup`
(for a notification, link or draft from before) or from `moved` refusals. For 2 minutes after a clear, a message sent
to the old id goes to the new one (`SendResult.sessionId` says where). A schedule goes along with a conversation that was cleared, however long ago (§10.2). Later it goes to the old one, and resumes it, while that is still on the list
(`old: "still_there"`); once it is off the list the message is refused `moved`. A copy is no move of this kind: the old one stays, and only when it is off the list does `moved` name the copy.

What the person reads, for each `how` (the refusal `moved` has it in `says`; an app says the same of a `session_gone`):

| `how` | `says` |
|---|---|
| `cleared` | This was cleared. Continue in the conversation started after it. |
| `copied` | This was removed from the list. Continue in its copy. |
| `moved_account` | This moved to another account. Continue in the session under its name. |
| `moved_agent` | Codex has taken this over. Continue in its session. (or Claude Code; where the server doesn't know which any more: the other agent) |
| `moved_provider` | This moved to another provider. Continue in the session under its name. |
| `went_back` | This was rewound. Continue in the conversation started from there. |

### 3.6 Close codes

In the order of who acts next: with 41xx the app comes again by itself, with 42xx it does something first, with 43xx the person must. A code in a
hundred an app doesn't know is read as that hundred says: 41xx, it comes again at once, as after any drop; 42xx, after 1 minute, since what it should do first it can't know;
43xx, it shows offline with the close's own words and tries again with the usual gaps. None of them ends the pairing: of all close codes only 4330 does.

| Code | Meaning | App does |
|---|---|---|
| 4110 | Server restarting or updating. | Reconnects after 1–3 s (random), shows "reconnecting". |
| 4120 | Fell too far behind. | Reconnects for a fresh snapshot. |
| 4130 | Silent too long. | Reconnects. |
| 4210 | Certificate replaced (the device has the next one, or was paired again). | Reconnects at once with the one it has now. Never "removed". |
| 4220 | Certificate needed. | Gets a fresh certificate silently, reconnects. |
| 4230 | Too many connections. | Waits 1 minute. |
| 4310 | The way in for phones was turned off on the server. | Shows offline: "Nebrio is running but turned off its way in". |
| 4320 | Versions don't fit. | Shows the version notice (can't be put away), with the app offer. |
| 4330 | This device was removed. | Ends the pairing: full-screen "The pairing with attic-box has ended", offers to pair again. |
| 1009 | A frame was over the limit (§1.7). | Reconnects with the normal back-off and doesn't send that frame again; what the person wrote stays in its box, with "Too large for this computer.". Which frame it was nobody says: the longest one of that connection still without an answer is taken for it, and treated as answered `too_large`. |
| 1011 | Something broke, or a frame came that the server can't go on from (another first frame than `hello`). | Reconnects with the normal back-off. |

When a device is removed, every connection and terminal it has open is closed with the code for that in the same moment. A terminal hears `terminal.ended` first, in the same step (§11.17), and nothing the app sends after
that is passed on.

---

## 4. Requests

### 4.1 Shape

A request is a frame on `/v1/live`: `{type, requestId, confirmed?, …fields}` (`RequestBase`). The answer is
`{type: "answer", requestId, to, seq, repeat, ok | refused}` (`Answer`). `seq` is the `seq` of the last event sent
before the answer: any change the request made is in that event or a later one, so the app never shows a "done" that
the picture contradicts.

So a message answered `delivered: "kept"` may not be in the queue the app has at that moment. It counts as gone from the queue only once it was seen
there, or in a new snapshot.

### 4.2 Sent twice

- The app makes `requestId` when the person acts, keeps it with the action, and sends the very same frame again after a
  doubt (the connection dropped before the answer). Within 8 days the server answers a repeat with the remembered
  answer (`repeat: true`) and does nothing more. Remembered answers survive a server restart (STORAGE.md §2.5).
- A repeat whose fields differ from the first is refused `invalid` (a requestId never means two things).
- Only outcomes are remembered: if the first attempt was answered `server_broke` or `busy`, the repeat is tried again.
- Independently of requestId, every change is idempotent in its meaning: answering a settled ask is refused
  `already_settled`; picking up a session that is already up returns it; stopping a stopped turn, setting a switch to
  where it is, calling off what is off, arranging what is arranged, signing in while a sign-in runs (returns that one),
  saving what is saved: all answer success with `already: true` where the type has it.
- `message.send` additionally uses `messageId`: the server keeps, per device, the message ids it has taken for
  8 days, on disk; a message id seen again is answered with the first result even under a new requestId.
- `menu.choose` can't be repeated blindly: it carries `showingId`, and is refused `menu_changed` unless that very
  showing is still on the terminal. (A true repeat with the same requestId gets the remembered answer.)

- The app repeats nothing that is older than 7 days, a day less than the server remembers, so that a slow last try is still known there: with an older message it has to see for itself. In the queue or the chat it has arrived. In neither, the person is asked whether it should still go (DESIGN §4.6). If the
  server's disk refuses to keep an answer, the true answer is sent all the same and remembered in memory. Never on disk, only in memory: answers that hold a pass or a
  ticket, `sealed.work.proposal`, every question about an account, and every request that only looks (`files.*`, `history.page`, `search.history`, `chat.page`, `session.lookup`, and whatever else changes nothing). Of the looks, up to 4 MiB of answers are remembered for a
  device, the oldest dropped first; one repeated after that, or after a restart of the server, is done again and answered as things are then. Following a chat or changes isn't remembered but done again.

### 4.3 Waiting for an answer

The app gives each request a deadline (10 s; 40 s for `allowance.refresh`, `health.read`, `signin.code`,
`provider.check`, `provider.save`, `activity.report`, `models.list`; 40 s too for what starts an agent, as one without
internet is checked first: `session.start`, `session.restart`, `session.clear`, `session.go_back`, `session.move_to` and `session.pick_up`, and for what asks an agent about its account: `accounts.add`, `accounts.signin`, `accounts.use`, `accounts.remove` and `runs_on.use`; 110 s for `sealed.work.push`). If the connection drops or the deadline passes
first, the outcome is **not known**: the app says "Asking whether it arrived" (out of reach: "Perhaps arrived. That is asked once the computer can be reached") and, for actions, either repeats it
with the same requestId when the connection returns (messages, settings, going on) or shows the buttons again
(answers to asks and menu presses, which are never repeated automatically: by then the question may be different).

### 4.4 Confirmations: the explicit yes

Some changes need the person's explicit yes, and the server enforces it: without a valid confirmation it refuses
`needs_confirmation` with a `Confirmation` (what will happen, the exact command or change, any warning that can't be
turned off). The app shows it whole; on yes, it sends the same
request with a **new** requestId and `confirmed: [id]`. A confirmation is valid for 5 minutes, once, for this device and
for a request with exactly the same fields. Kinds are listed in `ConfirmationKind`; which request needs which is given
with each request below. Making things stricter never asks.

**Before an agent stops asking** (`skip_asking_mode`) the confirmation has `atStake`: what that means in this folder on this computer. What couldn't be got back (`uncommittedFiles`, `unpushedCommits`, or
`noRepository`: nothing is), where the session could send things (`pushesTo`; the programs whose sign-in lies open to it, `signedIn`, by name alone), and how the same work could run with less at stake (`safer`, only what this
computer can do now). It is found out within 2 seconds or named in `notKnown`; nothing is guessed, and nothing told of what happened elsewhere. The app adds what holds everywhere: that the session reaches the whole network, and that
"Stop" ends its turn at any moment. Each entry is one line; none keeps the person from going on.

### 4.5 Ordering

Requests from one device are handled in the order sent, per session; after a reconnection those of the new connection wait for what the old one still had running. Requests for different sessions may finish in
any order (what waits for nothing: §11.17). Answers may come in any order; `requestId` pairs them.

---

## 5. Refusals

`Refusal` (`ts/common.ts`) is the same in HTTP bodies and in answers: `cause` (an open word), `says` (a sentence the app
can show when it has nothing better), `retry` (`later`, `no`, `now`), and the detail a cause needs. The app offers "try
again" only for `retry: now|later`, and for its own outcomes "nothing answered" and "took too long".

| Cause | Means | The app does |
|---|---|---|
| `device_unknown` | This device isn't known any more. | Ends the pairing on this device (only this cause and the close for a removed device do). |
| `certificate_needed` | The certificate is missing, past its end or replaced. | Gets the next one silently and repeats; when a second one isn't taken either, "secure connection failed". Never mistaken for the above. |
| `version_mismatch` | The versions don't fit; `update` says which side. | Leads to the update. |
| `no_code_showing`, `code_spent`, `code_wrong`, `too_many_codes` | Pairing (§2.2). | As described there. |
| `gone` | The thing asked about has gone. | Says so; removes it. |
| `already_settled` | An ask was answered already; `settled` says how and by whom. | "Somebody was quicker." and how it ended, by whom (calmly); removes it. |
| `moved` | The session became another; `moved`. | Offers to go there (a waiting message is offered the new conversation). |
| `menu_changed` | The menu changed or went; nothing was pressed. | Says so; shows the current menu. |
| `stale` | Based on an older state (a setup file's revision, a provider's revision). | Reads again; nothing was written. |
| `busy` | Can't now (the session is working, a message is being changed elsewhere). | Says why; no retry unless `retry`. |
| `machine_cannot` | This computer can't do that: a fact, not a fault. | Explains; hides the offer from then on. |
| `server_too_old` | This server doesn't know the request (`update: "server"`). | "attic-box is too old for this. Update Nebrio there." where the person looked; hides the feature elsewhere. No retry. |
| `not_controllable` | The session is only watched; `howAtTerminal` says how to do it there. | Shows that. |
| `feature_off` | Switched off on this server (e.g. Codex not in use, sealed sessions off). | Says so. |
| `too_large` | `limit`, `limitUnit`, `size`. | "Files over N can't be attached." (N: `limit`) |
| `wait_first` | Asked too often, or too much at once: first some time has to pass, or something else to end; `retryAfterSeconds` where the server knows how long. | Says how long. |
| `needs_confirmation` | §4.4. | Shows the confirmation. |
| `needs_trust` | The agent asks whether to trust the folder; `trust` (with this cause alone). | Shows the agent's words and folder; yes sends the request again with `trust`. |
| `terminal_has_words` | Someone left words in the terminal's box; `terminalWords`. | Asks: replace them, go to the terminal, or leave it. |
| `forbidden` | A safety rule forbids it whatever is confirmed; `field` on forms. | Says why; no retry. |
| `invalid` | Malformed, or a form field is wrong; `field`. | Keeps the form open on that field. |
| `file_refused` | `file` says why. | The matching sentence. |
| `folder_gone` | The session's folder no longer exists. | Says so; the conversation can still be read. |
| `server_broke` | Something broke on the server. | Offers retry. |
| `moved_on` | A reply from a notification wasn't sent: the agent said more since (§10.5). | Puts the words in the session's box and says why. |
| `would_ask` | Set to go later, but the agent or provider would ask something then, with nobody there; `wouldAsk` says what (§10.2). | Says what to do first; no retry. |
| `folder_changed` | The real folder isn't as the person saw it, or has changes in the same files; `realFolder` says which (§11.2). | Says so, offers to read the work again, and a branch where that is still possible. Nothing was brought. |
| `not_shut` | An isolated session was to reach only so much and the server couldn't make sure of it, or its agent can't be held to that (§11.12, §11.13). Also at a restart, a picking up, a going on (of one that was stopped and hasn't ended: `overBecause` decides, and one that has ended has nothing to go on, §11.1), and in the line. Nothing was started. | Shows `says`, which names what was wrong, and that `nebrio doctor` on the computer says more. It never offers to start it with more instead: that is a new choice in the form. |
| `not_pushed` | The work didn't get to the place the code is kept at, or it can't be told whether it did; `says` tells which (§11.13). | Shows `says`. Nothing in the project or the copy was changed. If it can't be told: to look there first; the app never tries again by itself. |
| `internet_off` | Isolated sessions have no internet on this server, and this start, or this picking up, needs it (§11.19). `field` names what asked for it. | Says so where the reach is chosen, with the way to the switch and "Start it without the internet" beside it. It never starts it with less by itself. |
| `no_room` | Too little is free on the disk for anything to start, or (`field: "disk"`) this session has written as much as it may (§11.20). | Shows `says`. Without `field`: the way to the copies' page. With it: "Give it more". |
| anything else | A newer server's cause. | Shows `says`; retry only per `retry`. |

---

## 6. Requests by part

Each request's fields and result are in `ts/frames.ts` (the `rq(...)` list) with the types they use. Here: who sends it,
when, what it does, refusals beyond the general ones (`invalid`, `server_broke`, `wait_first`, `server_too_old`), and
confirmations.

### 6.1 The server and its switches

#### `server.forget_me`

Sent when the person forgets this server on the device, if the server can be reached. The server removes this device at
once (closing its connections after the answer, with the code for a removed device). If it can't be reached, the device forgets the server anyway
and tells the person that the server still lists this device; the next time the same server (same pinned certificate)
answers at a remembered address within 30 days, the app — which keeps the server's id, fingerprint and the certificate it gave
for that purpose only, in the forgotten list — sends `server.forget_me` and then deletes even that.

#### `settings.change`

A server-wide switch. What a yes is asked for before one goes on stands where the switch does (§10.1, §11.7, §11.19); off never asks. `self_update` on starts a look for a
release at once, and off-then-on is how to ask for another go after a failure. `continue_after_signin` and
`with_codex` don't ask. Setting a switch to where it is answers `already: true`. Refusal `machine_cannot` for
`self_update` where the installation can't update itself. Every device hears `settings_changed`.

`newest_model`: a session on the agent's own standard model moves to what that is now when it
is restarted (§11.7). It doesn't ask; the switch's own text says that the next message then reads the whole conversation
again.

`agents_no_internet` (feature `sealed_less`): every isolated session an agent starts has no internet (§11.12). Turning it
on or off doesn't ask, and only a paired device can do either.

`isolated_internet` (feature `isolated_internet`): isolated sessions may reach more than their agent's maker (§11.19). On needs the
`isolated_internet_on` confirmation; off doesn't ask, and holds for every start from then on.

#### `server_log.switch`

Switches the server's own debug log. On: it ends by itself after 1 day. Its contents never come to a device.

### 6.2 Finding sessions

#### `session.lookup`

Where a session is now: on the list (`listed`), in history, moved (follow `moved.to`, and look that up in turn), or gone
(its file was deleted). One step at a time: `moved` names what it became then, though that has moved on since; `continuedAs` of a listed session names the newest, `cameFrom` the one right before. Used when opening a session from a notification, the widget, a link, a share or a draft, after
the snapshot, when the id isn't in it.

#### `history.page`

Sessions no longer on the list, by day, newest first. `beforeDay` absent = from today. History is not in the snapshot. `days` counts days on which something ended, not days of the calendar, so a page is empty only when there is
nothing more. An answer stops at a whole day before it would hold more than 1 MiB, with `reachedStart: false`; the app goes on from its last day as always. Of a day with more than 500 the newest 500 come and `more` says how many others
there were; the search still finds those. `starter` names the session that started one, for as long as the server knows it (31 days): the app shows it under that one there too.

#### `search.history`

Searches inside conversations (from 3 characters, after a pause of 400 ms): only what the person and the
agent said, never tool output or files. Gives up after 4 seconds with what it has (`incomplete: true`), at most
40 conversations, newest first. The app shows its own matches on names, projects and last lines at once, connected or not,
and merges these in. An extract is at most 160 characters: of longer words that were searched for it shows and marks as much as fits. In the combined view it asks every connected server and merges by day.

### 6.3 Starting and writing

#### `session.start`

Starts a session in a folder with an agent, provider, model (absent: "the default", passing no model), effort, permission mode,
optional first message and optional sealing.

- `caution: "skip_asking"` needs `skip_asking_mode` confirmation every time, with its warning; refused `forbidden` where
  the agent would run with full rights over the computer (as root). Never remembered on the device.
- Where a provider takes money, the session begins only after the `paid_provider` confirmation; a free model needs none.
- What it runs on is said by `runsOn` (feature `runs_on`, §11.21), an entry of the one list: a subscription or something with a key. `providerId` is the older field, for a server without that feature; the two together are `invalid`,
  `field: "runsOn"`. Neither: the one new sessions start on.
- Sealed: `sealed_start` confirmation every time (what it can change and read, that nothing will be asked), plus
  `sealed_home_network` when `network` is `home_network`. Refused `forbidden` for folders holding keys, the agent's or
  the server's own files, system folders, or one another sealed session may change; `machine_cannot` when sealed
  sessions aren't possible (`MachineCan.sealed`); `forbidden` if the server can't work out what to keep it from. At most
  8 `readFolders`.
- Sealed with less reach (`network: "less"` and `less`, feature `sealed_less`): §11.12. `sealed_start` says what is taken
  away. Refused `not_shut`; `invalid` when `network` and `less` don't go together.
- Beside them, with `isolated_choices` (§11.13): `less.network: "places"` with `less.places`, `less.tools`, `minutes`,
  `finish`, `presetId`; with `isolated_browser`: `browser`. A place on none of the person's lists needs `sealed_places`, asked
  after `sealed_start`. Refused `invalid` for what isn't the name of a place or stands for sites of anybody, `forbidden` for one in
  the home network (`field: "sealed.less.places"`), `too_large` when copies take up all the room there is for them.
- `needs_trust`: the agent asks whether to trust the folder. The new session stands at this question, on the list as any that asks, and waits with it as
  §6.4 says; `trust.sessionId` names it. The person sees the agent's words and the folder; yes →
  the same request with `trust: {questionId, digest}`. The server answers the agent's question only if its words and
  folder still hash to that digest; otherwise it refuses `needs_trust` again with the new words. Refused `forbidden`
  for a home folder or above, a folder holding keys, an agent's own folders, or a folder inside a larger repository
  (then `says` holds the server's own sentence and below it the agent's words, whole, with their line ends, and `howAtTerminal` how to answer there; no `trust`, since this yes is given at the computer alone: it would reach
  beyond the folder picked). No → `session.end` for `trust.sessionId`; the words and folder stay in the sheet. Whoever closes the question without an answer leaves it waiting on that session's card. Where `trust` names no
  session, none was kept, and there a no sends nothing.
- `folder_gone`, `file_refused` (the folder may not be opened), `feature_off`, `busy` (agent not ready: `says` names
  what is missing).
- What an agent asks before it has answered anything (whether to take the project's MCP servers, say) arrives as an ask or menu on the new
  session within a couple of seconds; the first message waits behind it (kept by the server).
- A session started with nobody there uses only MCP servers the person has approved.

- While isolated sessions have no internet on this server (§11.19), any reach but `maker_only` is refused `internet_off`, field `sealed.network`. With `isolated_room` (§11.20): `sealed.disk` for this one start; refused `no_room` when
  too little is free on the disk; and when the computer's memory isn't enough for one more now, the answer is `ok` with `waits`: the session hasn't begun, it stands in the line under `waits.waitId`, and will have the id in the answer.

The result is the new session's id; its `session_changed` follows. If the sheet was closed meanwhile the app still
announces success or failure.

#### `message.send`

Sends the person's words (and files) to a session. `messageId` is made when the person writes it and stays the same
through retries and edits; it comes back on the chat entry (`ChatEntry.person.messageId`) so the app shows exactly one
message: the "on its way" bubble is replaced by the entry with the same messageId, whatever the agent did to the spacing.
Two messages with the same words have different ids and are two messages.

What the server does, in order:

1. Resolves moves (§3.5): a cleared session within 2 minutes → the new one; later → the old one while it is on the list; otherwise `moved`.
2. If any attachment is an upload not complete, refused `busy` (`retry: later`); the app waits for uploads and sends
   once all have arrived. An attachment no longer on the server → the words go without it and `missing` names it: seldom,
   since the app sends a file whose time here ran out again before its message (DESIGN §4.6).
3. While an ask or a menu is open, keys would answer it. So the message is kept (`delivered: "kept"`), as is one with others kept or held before it, and goes when
   the ask is settled (however), in the order written. A command that sweeps the conversation also waits for the turn to
   end. Nothing behind a message held for changing goes.
4. If the session runs in the agent's own queue and is working: into the agent's queue (`agent_queue`).
5. If the terminal's input box holds words: refused `terminal_has_words` unless `terminalWords.replace` names exactly
   their digest. The agent's box is one line for everybody, so typing would join two people's words into one order, and
   clearing it would throw away what somebody hasn't finished. The person sees those words and may let their message take
   the place (the app then lays the old words by its own box, so they are moved and not lost), look at the terminal, or
   take the message back. The digest makes the yes good for the words they saw: a letter more there, and it is asked again.
6. If the server can't type to it (only watched): with `allowCopy` it goes on in a copy (`copied`, `copy`); without,
   refused `not_controllable`.
7. If the terminal now shows a different session than this one, nothing is typed (`busy`).
8. Otherwise typed (`typed`), or sent to the agent's server.

**Never twice, whenever the server ends.** Before the first key goes in, the server writes down that this message is on its way, and again before the Enter (STORAGE `onItsWay`); its id counts as taken before it
leaves the disk. A server that starts and finds such a message looks for it before anything else goes to that session: in the conversation and the agent's own queue (it has arrived), in the terminal's box (it
is sent off with the Enter it still wants). Was no Enter pressed, it can't have arrived, and goes like any other. Can nobody tell after 10 seconds, it isn't typed again: it stays in the session's queue with
`heldBecause: "may_have_arrived"`, holds up nothing behind it, and the person sends it again (`queue.change`, with the same words or others) or takes it back (`queue.remove`). Turns it up in the conversation later after all, it leaves the
queue. While it is looked for, `changeable` is false and `queue.*` is refused `busy`. An orderly end of the server waits 5 seconds for a message in mid-typing and begins no other.

An attached file, uploaded or named by its place, may be read by the agent without an ask: whoever hands somebody a paper has said that
they may read it, and a question about it would teach saying yes without looking. That holds for this one file,
for reading alone and for this session; not for its folder, not for changing it, and not after a restart of the server,
when the agent has long read it or the question is cheap. What is locked (§6.7) can't be attached in the first place.

`later` sets it to go when the session's own turn is next over (what it set going may run on, §11.18), when a limit lifts, or at a time; such a message obeys every rule
above when its moment comes, and is reported held with `heldBecause: "later"`.

Writing to a finished session resumes it first (as `session.pick_up`). Writing to an old session that moved to the
other agent is refused `moved`.

#### `queue.hold`

Opens a waiting message for changing on this device. While held, it isn't sent, nor anything behind it, however long
that takes; every device sees `heldBy`. Refused `busy` if another device holds it, unless `takeOver` (the person chose to
take over). Refused `gone` if it already went ("it had already gone").

#### `queue.change`

Replaces the words of a waiting message and releases it. For the agent's own queue only where `changeable`; not knowing
is "can't" (the app doesn't offer it).

#### `queue.remove`

Takes a waiting message back; the answer returns its words and files to the box.

#### `queue.release`

Releases a held message unchanged.

### 6.4 Answering

**A question waits until somebody answers it.** Whatever an agent asks, whichever agent, in a terminal or isolated, stands open for as long as nobody has settled it: no time refuses it, answers it or ends the turn
that waits for it. Three things settle it: a device's answer, somebody at the session's own terminal, and the end of the agent's program (then `gone`). `Ask.silence` is `{then: "waits"}` for each. A restart or an update of the server settles none:
it keeps them (STORAGE `waiting.json`) and goes on with each under its id once the agent is seen to stand at it still.

- **How an answer gets there.** Claude Code waits for the server's word for 24 days, as long as its clock can hold; Codex asks over its connection, and asks again over a new one. Afterwards, and where
  the connection broke, the question stands in the session's terminal as it did from the first moment, and the server presses the answer there. The app sends the same `ask.answer` for all of them.
- **Since when** is `SessionSummary.waitsSince`: when the oldest thing it waits for was asked, be that an ask, a menu or a question in words. It stays the same over a restart, and when an ask goes on as the terminal's menu.
- **One reminder**, at `announceAt`, the moment it begins to wait. No later one comes; the card, the widget and the notification that stands say since when.
- **An isolated session's time stands still** as long as it waits with an ask or a menu (§11.1).
- **Words that are read and never written**: `refused` with a time, `terminal_keeps` and `leftStack`. No question of ours has an end or loses its place; an app that hears them from another server says them as they are, since there they hold.

#### `ask.answer`

Answers one ask. `digest` must be the open ask's (`Ask.digest`); `askId` names the showing the person saw. The reply
must be one of `Ask.answers`. Refusals: `already_settled` (settled elsewhere; `settled` says by whom — the phone shows
"settled on the computer" and nothing is pressed), `gone`, `invalid` (digest mismatch: the ask the person saw isn't the
one open). `allow_always` is passed to the agent to write the rule itself (the server never writes rules into settings);
never for a skip-asking mode; `answers` holds it only beside a rule to offer (`ruleOffers`). `allow_lookups` only for an ask that has `looksIn`: it spares the person being asked again
about that folder in this session. `via` records where the person answered (for the report).

An ask of the kind `outside` (an agent wants work done on the computer instead of in an isolated session, §11.3) takes `allow_once` and
`refuse` and no other reply, `refuse` alone while `whole` is false, and `allow_once` only with `via: "app"` (else `forbidden`).

A question may be marked `secret` (`Question`): the agent says that the answer is a secret. The app then types it covered, offers no
speaking and allows no picture of the screen; its words go to the agent and nowhere else: no log, no record and no event has them.

**What one yes to looking covers.** An agent looks into the folder it works in without asking; what it asks about is nearly always a file somewhere else.
So the yes is for a place: `looksIn` is the folder of the file asked about (of a listing or a search: the folder itself), and the yes covers it with all beneath it. In it, the tools of
LISTS.md 4, which by the agents' documentation can neither change nor send anything: reading a file, listing and searching. Never a command, whatever it is (`ls` too: what a command does isn't told by
its name), nothing that asks the network, no MCP server's tool, no closed place and no secret name (DESIGN §6.5), those beneath the folder included. Where `looksIn` would be the home folder or one above it, it is absent and
`answers` hasn't `allow_lookups`: that would be a yes to everything. It holds for the main agent and its
sub-agents, until the session ends, is started again or gets another permission mode. Cleared or gone back, the person works on in the same session, and the yes goes with it. Asks already open that it covers are allowed with it, each settled as
`allowed_lookups`. `session.rules` lists the folders (`looksAllowedIn`), and the button names the one it is for.

#### `ask.allow_many`

Allows several tool asks with one confirmation (`allow_many` isn't a kind of confirmation: the app's own screen lists
every one whole, and the person confirms there). The server allows only asks that are `kind: "tool"`, `whole: true`,
`cleaned: false` and still open with that digest; others come back `not_eligible`; settled ones `already_settled`
(reported, not skipped). An ask of the kind `outside` is always `not_eligible`. Never makes a standing rule. Refusing is one at a time (`ask.answer`).

#### `menu.choose`

Presses in a terminal menu shown to the person: pick, toggle a box, submit, or move to a step. Refused `menu_changed` if
the showing is gone (the screen region it was read from no longer matches), so a press can't land on the next menu.
The app blocks other presses on that menu until the answer.

### 6.5 Changing a session

#### `session.stop`

Stops the turn; the session stays ready. If stopping emptied the agent's queue, each message comes back as
`message_returned` (`queue_emptied_by_stop`). Refused `not_controllable` with `howAtTerminal` where the app can't stop
it. Where one that stood in a sub-agent's place has ended there is no terminal: `canStop` is false there without `howToStop`.

#### `session.end`

Ends a background job (the agent itself stops; the conversation can be resumed). `end_job` confirmation.

#### `session.restart`

Starts the session afresh in place: same conversation, the program running it replaced. `interrupt_work` confirmation
if anything would be interrupted. Never restores a skip-asking mode.
With the account it had, unless `accountId` names another (§11.5). If the agent asks whether the folder is trusted: `needs_trust`, answered with `trust` as at a start
(§6.3). `handedOver` in the answer: it goes on from a text of what was said, not from the conversation itself.
With `runsOn` (§11.21) it goes on with another entry, whatever that is: everything then holds as at `session.move_to`.
An isolated session that has the internet is refused `internet_off` while there is none for them (§11.19).

#### `session.clear`

An empty conversation in the same place (the agent's clear). The result is the new session id; the app follows it
there, with anything still waiting. Refused `machine_cannot` for an isolated Codex session, which can't be cleared. The old one stays readable; messages sent to it from other devices follow to the
new one for 2 minutes.

#### `session.rename`

A new name (up to 72 characters; cleaned to one line). `taken: "later"` when an ask is open: the card shows it as
coming; only the newest asked for is used; if the session ends first, `message_returned`-like news comes as a
`session_changed` without `pendingName` and a chat `event` saying it wasn't taken.

#### `session.go_back.preview`

What somebody weighs before they go back to just before one of their messages: the work that ends with it (`willStop`, each a few words to read),
and that every file stays as the agent left it. How much is forgotten isn't counted, since the person chose the message and sees what follows it. The first message can't be gone back to (`invalid`): Claude Code links what comes next to the old end all the same, so nobody could tell whether it went back, and a new session gives the same clean beginning; Codex can't (`machine_cannot`).

#### `session.go_back`

The conversation goes on from an earlier message. The yes is `go_back` and shows what the preview said. Everywhere the new conversation stands where the old one stood, and the
message's words and files come back in the answer for the box. `bothRemain` when the old one couldn't be stopped.

#### `session.take_off`

Takes a session off the list without erasing anything. A running job needs `take_off_running_job` confirmation and is
ended first. A session in a terminal the server doesn't hold keeps running there (`stillRunsInTerminal`); if it is used
again it returns to the list. As long as something it started works or asks, it stays there as ended (`over`), with that under it (DESIGN §10.4).

#### `session.pick_up`

Brings a finished session back. Nothing is sent and nothing spent until the person writes. Returns the same session id
if it is already up (pressing twice gives one session). It comes back with its name, model and permission mode, except that a
skip-asking mode becomes `ask` (unless it is a sealed session going back into its container); `caution` may be given to
choose another (not `skip_asking` without confirmation). Refused `folder_gone`.
With the account it had, whichever is in use now, unless `accountId` names another (§11.5). `needs_trust` and `trust` as at a restart. `runsOn` as there.
An isolated one that had the internet is refused `internet_off`, field `noInternet`, while there is none for them; with `noInternet: true` it goes on without, for good (§11.19). One that has written all it may is refused `no_room`,
field `disk`, until it is given more; `waits` as at a start (§11.20).

#### `session.set_model`

Changes model and/or effort (`null` = the agent's default). `turnUnderway` says what the turn that runs has of it: `follows`, the rest of it already goes by the new choice
(also when none runs), or `keeps_old`, it ends as it began and the next one has the new choice. The person reads the one as "From here on" and the other as "This turn ends as it began. The next one has it."
`reread_conversation` confirmation when Claude Code warns the switch means reading the whole conversation again (its
words, whole); on "keep", the app sends nothing more and the server answers the agent's question with no, leaving the
terminal back at its prompt. `paid_model` confirmation for a priced model on a paid provider. Never changes the default
for new sessions. `not_controllable` with `howAtTerminal`. A model that the agent's own list on this computer hasn't is `machine_cannot`, and the model stays; another version is
never taken in its place.

#### `session.set_caution`

Changes how freely the session acts; `turnUnderway` as at `session.set_model`. `skip_asking` needs `skip_asking_mode` confirmation every time. `not_controllable`
with `howAtTerminal`. Where the agent has to be started again for it and asks for trust in the folder anew, the answer is `busy`, `retry: "no"`, and says to restart the session: `session.restart` puts that question to the person. So at `session.move_provider`.

Claude Code reaches its modes one after another (manual, accept edits, plan, bypass permissions where the start allowed it, auto, and manual again), so a way can lead through one that asks less than the present mode and less than the one that is
wanted. While a turn runs such a way isn't taken: `busy`, and the answer says to stop the session or wait. At rest with something that could begin a turn (a sub-agent, a command in the background, a message that waits, or when that isn't known) the session is started again in the wanted mode
instead, with the question below. Only where nothing runs and nothing waits do the keys go all the way round (SAFETY VS-8).

This change, `session.move_agent` and `session.move_provider` may have to end the program that runs the session, and with it what the session set going: sub-agents, commands in the background, whatever counts in `awaited` (§11.18). They then ask first
with `interrupt_work`, as `session.restart` does, and the confirmation names all that stops. Without anything running there is no question. The app shows it at all four.

#### `session.move_agent`

Goes on with the same matter in the other agent. Whoever does that wants to be spared telling it everything again, and may not want to tell another company everything: so the one thing the request says about it is how much may be told (`tell`). `all`: what was said here; `from`: what was said from one of the person's own messages on,
named by its id in the chat, where they see what they give; `nothing`. What the other agent gets is a text of what both said, with keys and passwords covered, at most 120,000 characters; of more, the end, from a message of the person's on. Tool output and the agent's thinking aren't in it: the files lie in the folder for either to read.

Unless it is `nothing` the server asks first, with `hand_over`: who gets to read it (the agent, and whoever runs its models), from which message on, how many messages and characters, and whether anything had to be left out. What stops, if anything runs, is a question of its own (`interrupt_work`, as said above). They are two because one can't be taken back and the other only costs time.
`gone` for an entry that is no message of the person's in this conversation, for then they meant something that isn't there.

- **The two never work in the folder at once.** Work under way ends before the new one begins, and the text is read after that, so that what was said last is in it. At rest, the old one ends once the new one is there. One in a terminal the server doesn't control stays and is only pointed away from; while that is at work, the answer is `busy`.
- **Nothing is lost.** The old conversation stays whole, and can be read. Each points to the other; the newest is listed. Writing to the old one is refused `moved`.
- **Handing over sets no work going.** The person comes to a conversation at rest: what was told stands at its top, nothing in the folder has changed, and it is their turn to write. Codex takes the text without a word. Claude Code answers whatever it is given, so it is asked for one short line and nothing else; reading the text and writing that line is all that the handing over itself uses of the plan or the credit.

If the other agent asks for trust in the folder, the new one is ended and the answer is `busy`, `retry: "no"`, saying to start a session of that agent there once. To Claude Code, `runsOn` says which entry it begins with (§11.21); without it, the one for new sessions, and one that costs needs `paid_provider`.

#### `session.move_provider`

For a session whose provider has failed or run dry: the same conversation, with another provider and the model usual there. Refused `busy` while working or waiting for an
answer (a limit stop is no obstacle). In a terminal the server doesn't control, a copy continues and `copied` is true.
`paid_provider` confirmation when moving to a provider that charges. Background sub-agents still running end with the move. With `runs_on`, `session.move_to` does this and every other move of the kind.

#### `session.go_on`

When shall it go on? `leave_it`, `now` or `when_clear`, for a session stopped by a limit, a lost sign-in or a provider (the words of its state: §6.10). `when_clear` is taken only
for `if_arranged`, and is itself the person's word that work may go on however far off the end is. The answer is the resulting `WhatNext`,
only once the agent has confirmed it (otherwise refused `busy`, "not done"). Repeats are harmless. Refused `not_controllable` for watched sessions, `not_shut` where an isolated one would have to be started again and couldn't be held to its
reach (§5), `internet_off` where it would have to be started again with an internet there is none of now (§11.19), and `busy` for `now` while somebody's words stand in its terminal's box: they are never wiped.

#### `session.side_question`

A question the agent answers beside its work, which goes on. Each session has room for one (`busy`). What it says comes as
`side_answer`.

#### `refused.list`

Calls refused while nobody looked, newest first, listed for 7 days, at most 50: the agent's own judgement and Codex's
time-outs only.

#### `refused.dismiss`

Dismisses one; it doesn't come back (kept as dismissed as long as listed).

#### `refused.let_through`

The agent is told in plain words that the person approves that very call; if it asks again for exactly that within
15 minutes, the server allows it without asking twice (that is the person's own earlier yes).

#### `session.rules`

Permission rules in force for this session, where each comes from and which wins, including when only managed rules
count. For reading only. Secrets in rules are covered here as on the setup page. While only managed rules count, every other rule is `ignored: "managed_only"`, the
project's and the person's alike. `notRead` names each settings file that is there and couldn't be read (at most 20), with why: its rules aren't in the list, and
the page says so above it. With a managed one among them `managedOnly: false` means only that nothing read says so.

#### `session.tool_servers`

The session's MCP servers as they are in it now, read from the agent's own list on its screen. So it needs a terminal of the server's and a session whose own turn is over: refused `not_controllable` (only watched; `howAtTerminal`) and
`busy` (at work, or a question open).

#### `session.tool_server.reconnect`

Reconnects one in the session, in the same place and refused in the same way; `gone` when the session has no such MCP server.

#### `session.use`

How full the session's memory is, tokens (sub-agents included), cost (`saidByAgent`: the agent's own sum, else an estimate at list prices; `partlyUnpriced` when some replies
had no known price) or why there is none. Fetched when the line above the chat is shown, at most every 30 seconds
triggering a fresh read.

#### `session.background_commands`

Commands left running in the background, with how each stands. Output is never read into the app. Together with everything else the session waits for: `session.awaited` (§11.18).

#### `jobs.restart_behind`

Restarts all background jobs running an older agent version. `restart_outdated_jobs` confirmation (they are
interrupted).

#### `sealed.put_back`

Puts a file a sealed session set aside back. `put_back_sealed_file` confirmation with the file and why it was set aside.
Refused `busy` while the session runs.

A finding with a `fileId` and a kind other than `set_aside` is one Nebrio could do nothing about: nobody may move it, it can't be read, or what stood there before can't be put back. Its button is "Dealt with", and it sends the same request
with that id: the server looks at that place once more, sets aside what it can now, and answers `done` when nothing is left there. For what is still there it asks (`put_back_sealed_file`, naming the place and why Nebrio can't); the person's yes marks it dealt with.
It stays listed until then, also after the session ran again; at the computer: `nebrio sealed left` (§11.10).

#### `commands.list`

Slash commands this folder has. `supported: false` for Codex. Reading commands never starts a program nobody approved.

### 6.6 The chat

#### `chat.follow`

Starts or resumes following a conversation (§3.4). The answer is the latest page or what changed since the cursor.
Refused `gone` if the conversation's file is gone. A session that runs and has no file yet (it was just started, or nothing was said in it) is answered with an empty chat, `reachedStart: true`;
when the file comes, a new epoch begins and the app follows again.

#### `chat.unfollow`

Stops following (when the chat is closed). Also implied by closing the connection.

#### `chat.page`

Entries before `before`, at most `limit`, ascending.

### 6.7 Files and folders

A phone gets lost, and every paired device may do what one may. So a device sees what somebody away from the computer
needs to follow an agent's work, and each step further is there for a need, with what stands against it:

| What | A device | Why there |
|---|---|---|
| the projects folder | sees it | That is where the agents work; without it no change can be looked at. |
| any other folder under home | sees it once that folder has a yes (`folders.allow`) | Work goes on beside the projects too, and only the person knows which of these folders holds work and which holds letters. That a session runs in one says nothing about it. The yes is asked for from the device that wants to look, names the one folder and is good for every device, because the others are the same person's. |
| home itself, and a file that lies right in it | never; the names of folders under home when choosing where a session starts | One yes for home would be a yes for all of it. A name is enough to choose by. |
| anything outside home and the projects folder | never | It belongs to the system or to other people. A session that runs there doesn't change whose it is. |
| places of keys, sign-ins, browsers, mail, of the agents and of Nebrio (LISTS 1) | never | One such file opens more than all the projects together, and nobody away from the computer has to read it. |
| a folder with a dot right under home | never, but for one a session was started in | Programs keep their things there, and no list keeps up with them. |
| a file whose name tells of a password, key or typed history (LISTS 2) | never, wherever it lies; samples and public keys are open | In the middle of a project the place gives no warning, so the name must. |

Links and `..` can only make a way longer: what counts is the file at its end, and the name it has there. The closed names are compared without regard to case, because some
disks have none. Closed files are listed, so nobody takes a file for missing, and nothing of their contents leaves
the computer (DESIGN.md §6.5). They are closed above every yes: one for a folder never opens what is closed in it. Narrowing holds from the next look on.

#### `files.list`

What lies in a folder: what can be opened further stands before what can be read, and each of the two goes by name; at most 1,000 entries, with the `total`. Absent size or age means it
couldn't be read. `root` instead of `path` starts at the projects folder or, with `foldersOnly`, the home folder. `foldersOnly` for the
folder chooser: names of folders, anywhere under home. Refusal `file_refused`; with `ask_first` the app asks for a yes (`folders.allow`) and then lists again. On a Mac, a protected folder the computer would ask
about is given 10 seconds; then `file_refused` (`in_words` with `allowIn`), and the computer's question is never triggered
by deciding whether a folder may be opened.

#### `files.open`

What opening a file gives (`FileView`): text (the first 100,000 characters, with `markdown` when it can be read as a page), a
picture (fetched over HTTP), too big to view (offer download), or a kind the phone can't show — decided without sending
the file. Refusals: `file_refused` (too big even to download: over 2 GB). The words for why are
in §6.10.

#### `files.view_private`

The two private kinds of file that may be looked at: an agent's plan (Markdown under its plans folder) and a picture in a
background session's scratch folder (judged a picture by its first bytes: PNG, JPEG, GIF or WebP). View only: no
download, share or listing; a picture comes with a one-use ticket for `GET /v1/view/<ticket>`. Whatever else lies in a
scratch folder stays shut, and so does what leads out of it: `kept_shut`.

#### `folders.suggest`

Folders for a new session: recent ones first, then the projects folder (working copies of one repository together),
then others where sessions have run (and, once something is typed, names of folders elsewhere under home that match `query`).
Places that hold keys never appear. `computerAsking` when the computer is asking its user about a folder: the app says
to go and answer it.

#### `folders.allow`

A yes for one folder beside the projects folder: from then on every paired device sees what lies in it, but for what is closed. `path` is whatever the person wanted to see (with `sessionId` it may be relative), and the server
says which folder that means: the innermost one a session has worked in, for by that name the person knows the place; else the folder itself, or the one the file lies in. The confirmation `allow_folder` names that folder, by where it
really is, so that nobody says yes to a link. The answer has it too (`folder`); `already: true` where it was open before, and then nothing was asked. The yes is asked for once and kept until it is taken back; a yes for a
wider folder takes the place of those within it. All of them stand in `settings_changed.settings.allowedFolders` with since when and from which device, at most 100. Refused `file_refused` with the reason where no yes helps: what is closed, home itself, anything outside home. Refused `forbidden` when 100 have one.

#### `folders.take_back`

Takes the yes for `folder` back, one of `allowedFolders`. It doesn't ask. Every device hears `settings_changed`, and the next look at anything there is refused `ask_first`. `nebrio folders` does the same at the computer (§10.7).

#### `folders.create_project`

For a project that doesn't exist yet: an empty folder among the others. The name must be fit for a folder, or it is `invalid` with `field: "name"`. Not every name is a good
folder (the app checks the same as the person types: no `/`, no leading `.`, no control characters, at most 72: it becomes the name of sessions too, which has that length).

#### `web.open`

A link to a web page in a folder or a running development site, for the app's own viewer: good for 3 hours, one folder or
one port; never hidden files or files with keys; never the ports of any Nebrio on this computer, its own or another user's; the device's cookies and credentials
aren't passed on. Refused `forbidden` for a home folder or Nebrio's own ports.

### 6.8 Accounts, providers, models, setup

#### `signin.start`

Starts Claude Code's own sign-in for a plan or API billing. Returns the attempt; if one is already running it returns
that one (two phones see the same). `replace_account` confirmation when already signed in. `machine_cannot` where the
agent has no sign-in of this kind. The server never asks a Mac's keychain anything: the answer waits at most 3 s for the agent's own first words, and if these name a locked keychain it is
`machine_cannot`, with how to unlock it; if they come later, the attempt ends `agent_failed` with the same sentence.
It runs in the folder of the account in use, and is `busy` while a sign-in of §11.5 runs. No part of the program ever sees what
comes of it: the agent writes its own files, and the server asks the agent whether it is signed in.

#### `signin.code`

The code of the agent's own page, pasted by the person, is handed to the agent's prompt, sent once and not kept: it opens
nothing without that very process, which alone can turn it into a sign-in. It worked only if Claude Code says so (it prints "Login successful.").

- **A slip that can be seen without trying** (a code only partly copied, or one from an earlier page) costs nothing: the page stays good.
- **A code the agent refuses** ends the attempt, for its page is used up. The answer is `refused` with the agent's own words, and every device sees `ended`, `code_refused`. Nothing is begun again
  by itself: a page that opened of its own would lie beside the used one and look the same. The app says the code was refused and puts the one key beside it that opens a new page (`signin.start` of the same kind).
- **The agent's program gone** while the person is at its page ends the attempt too (`agent_failed`), in the same way.
- **An account that isn't let in** (`not_allowed`) reads the agent's own words, and there is no such key: another try gives the same.

So nothing goes round by itself, and each page there ever is was asked for. With accounts the app can also show the agent's terminal (§11.5), where the person types the code. The steps and what may become of a code are in §6.10.

#### `signin.cancel`

Cancels; harmless if already over.

#### `signin.on_computer`

Opens the sign-in in a window on the Mac itself. `machine_cannot` elsewhere.

#### `agent.sign_out`

Signs the agent out: every session on that server loses access. `sign_out_everywhere` confirmation.

#### `account.check`

Checks the account now (at most once in 1 minute per agent; a sooner request gets the current status; by itself the server looks every hour, and every 5 minutes in the first hour after money or a sign-in came to be what would mend something). Returns the whole
`AgentOnServer`; `agent_changed` follows for everyone.

#### `allowance.refresh`

Reads the usage now without using any (may take half a minute). Several asking share one reading.

#### `provider.check`

Finds out whether this key works at this address before anything rests on it, with a question that is free and names no model. After 10 seconds
without an answer it is given up. Nothing of it is saved. The question is the service's list of models (`GET /v1/models`): `works` brings it as `models`. A service that knows no such list is asked for an answer without being given anything to answer,
which it must refuse: refused for its form, the key is good and `noList` says that the models' names have to be typed; refused for the key, it is `key_refused`; anything that doesn't speak as Anthropic's API does is `address_wrong`, with what was found in `says`.
With `kind: "anthropic_key"` (feature `runs_on`) the key goes to Anthropic's own host and nowhere else; an `address` beside it is `invalid`, `field: "address"`.

`key` says where the key comes from: `set` is typed now, `keep` is the one stored for `providerId`, `none` is for a gateway that wants none. Whoever reads a
key can spend its owner's money, so before one is sent anywhere, here and at `provider.save`, all of this has to hold:

| What has to hold | Else |
|---|---|
| The address says where and nothing more: neither a name nor a password in it | `forbidden`, `field: "address"` |
| Strangers can't read along on the way: `https`, or an address that stays on this computer, in a private network or in a private VPN | `forbidden`, `field: "address"` |
| A stored key goes where it was stored for: the host is the same | `invalid`, `field: "key"` |
| It can be a key at all: one line of plain letters, digits and signs | `invalid`, `field: "key"` |

#### `provider.save`

Adds a provider; with `providerId` it changes that one, and `basedOn` is then the revision the form was opened with (`stale` when somebody was quicker).
The name is looked at first, before a key goes out: 1 to 36 characters, and no other provider's, capital letters and outer spaces aside (`invalid`, `field: "name"`). The
app marks a taken name while it is typed, since it knows them all. Then come the four rows of `provider.check`. A request that is refused here changes nothing: the
entry stays as it was, its key with it. For an address at another host the person types the key that belongs there; with it the old one is replaced.

A key or an address that is new is tried. What the trial finds is a result, not a refusal: with a key the provider turns down nothing is saved, and `provider` comes back as
it was; where nobody answered it is saved, with `not_tried` beside it. `serviceId` (§11.21) says which of the known services it was filled in from, and with `runs_on` the name is unlike a subscription's too. Whenever nothing was saved the form stays open with all that was typed. A key that was sent comes back in no answer.

#### `provider.remove`

`remove_provider` confirmation (says how many sessions will stop). Its sessions then say their provider is gone; they
never move to the subscription by themselves. The one new sessions start on is `busy`, `retry: "no"`: another one is chosen first (§11.21).

#### `provider.credit`

Reads credit afresh (OpenRouter keys only; others have none, never zero).

#### `models.list`

What there is to choose from, for a new session or a change, and what the person must know to choose:

- **What one gets without choosing**: `usual`, looked up when it is asked, and `usualEffort` with it.
- **What each is good for**, how much fits into it, what it costs: `purpose`, `contextTokens`, `price` or `free`, and `week` where the plan has one for it.
  What isn't known is absent. A model that can't use tools can't do the work, so it isn't there.
- **In the order of what each would mean now**: the usual one, to compare with; then those that would answer now; then those whose share of the week is used up; those with a newer version last. Whoever opens this list wants another model than the one they'd get, and to begin with it. Within each group the agent's own order stands; with a provider, the ones the person named and then its catalogue by name, since among hundreds one looks for a name. `query`
  looks through all there are by name and id.

The list is asked of whoever will run the model (the agent, for the account in use; or the provider), without starting a project's unapproved MCP server and without
costing anything. When that can't be asked, the server gives the last list it had from there, or the models it knows itself, or none, and `gap` says in one sentence which: the app shows
it over the list. No list is needed for a start: without a model in the request it takes the usual one.

#### `activity.report`

The report for one period on this server (§6.10). Over several servers the app adds up all of it, week by week where weeks are compared, and names any server that didn't answer.

#### `setup.read`

The agent's setup seen from a folder (or the home folder): files and their revisions, everyday choices, all settings
(hidden values say so), rules, variables (names only, values never), MCP servers (definitions with covers), plugins,
skills, how many entries were left out, and whether undo is possible. Looking never runs anything.
`EverydayChoice.off` names the one of `choices` that means off (`web_search`: `disabled`); every other is on, and without `off` it is a list and no switch. The app shows a switch only
where `off` stands beside a single other choice.

#### `setup.text`

A settings file as text, with covers. Refused `file_refused` for a broken file (never shown).

#### `setup.change`

One change (`SetupChange`) to one file, based on its revision. The server:

- refuses `stale` if the file changed since `basedOn` (nothing written);
- refuses `file_refused` for a broken, read-only or linked file (it doesn't follow links for writing or make folders);
- refuses `forbidden` to switch on the never-ask mode, Codex's full access or never-ask, any setting whose key contains
  "dangerous", `skipAutoPermissionPrompt`, the refused environment variables, and any other setting or variable, known or not, whose name plainly says
  that it skips, bypasses or fakes a check (LISTS.md 6: from the agents' documentation and from a search of the installed programs, with their versions); moving away from them
  or removing them is always allowed without a question;
- refuses `needs_confirmation` (`setup_risky`, with the exact change) for anything that can run code, send data
  elsewhere, change whose account is used or allow more, and for every setting not known to be harmless;
- refuses `invalid` for a cover used anywhere but where it came from;
- otherwise writes just that value, keeping every other value, order, layout and comment, and keeps the file as it was
  in the setup history.

#### `setup.undo`

Undoes the last change of this agent if the file is still as it left it; judged like any change (so it can't bring
back a never-ask mode).

#### `setup.find_plugins`

Finds plugins in the known marketplaces.

#### `agent.update.check`

Looks for a newer version now, of Claude Code, Codex or Copilot (`agent` takes `copilot` here and in the four beside it). Looking never updates.

#### `agent.update.start`

Runs the agent's own updater now, for a tap (`agent_update` confirmation: from which version to which, how, how many sessions run and
that they keep their version, known risks). By itself the server updates only an agent whose switch is on (§6.11). Never a version, package or address from the phone, never with more rights.
Goes on if the person leaves, the connection drops or the server restarts; judged by the version found afterwards.
`already: true` if one is running.

#### `agent.update.output`

The updater's output so far (masked).

#### `health.read`

Claude Code's own report: version, sign-in, model, settings in force, MCP servers, problems (only if `canReport`).
The reading takes about 20 s. `refresh: false` (the page is opened) gives the last report if it is younger than 10 minutes, and reads anew otherwise. `refresh: true` is the
person's tap: it reads anew whatever the age, joins a reading under way, and gives the last one if that is younger than 1 minute. After a sign-in the server reads anew by itself. A failed
read returns the previous one with its age. `canReport` is `false` for every version whose page nobody has recorded yet; today that is all of them, and the app shows the
problems the server finds by itself.

### 6.9 Web pages

Links from `web.open` point at the second port (6328) with a path token; the app opens them in its own viewer, which
presents the device certificate only to the pinned server, refuses plain HTTP content, file access and location, and
opens new windows only on a tap. Links leading elsewhere: ordinary web addresses after the person sees the whole address;
an address of the kinds in LISTS 17 (a place, a mail, a message, a call), tapped by the person, goes to the system after the same look at the whole of it; anything else is refused, and that is said. This holds inside these pages only: in a
conversation, a terminal or a file nothing but a web address opens (SAFETY VS-28).

**On a computer** the app has no viewer that could hold its certificate, so it opens the page in the person's browser through a door of its own: it listens on loopback, on a port the system gives, for this one link; what comes there it hands
to the server's second port over its own pinned connection with its certificate, and back. The path token in the link is the secret, as on a phone. The door answers only a request whose `Host` is the door's own and whose path carries the token, and none that says it comes
from another page: by its `Origin`, and by `Sec-Fetch-Site` where the browser sends it (`cross-site` and `same-site` are refused), since a picture or a script on a page sends no `Origin`; it asks the server for nothing but that link; it closes with the link, with the connection to that server or with the app. What the viewer on a phone refuses, the browser is told to refuse by the headers the server sends with the page. DESIGN §10.9, SAFETY TS-146.

### 6.10 Words cut by the person's next step

Every closed list of causes in this contract is cut the same way: two causes are two words only where the person, or the app for them, does something
different next. The kinds in the tables below stand in the order in which the app looks for an answer: first what they can do here and now (§1.8). A word an app doesn't know is
shown with the server's sentence and "check again", never as fine.

**A session** (`SessionState.kind`, in the order in which it presses): `asks_you` — it can't go on until the person answers (`by`: `ask`, `menu`,
`question_in_words`); `under_way` — it still gets somewhere by itself (`because`: `helpers`, `isolated`, `main`, `set_going`, `watching`; when each, §11.18); `at_rest` — nothing
more happens until somebody starts something (`outcome`).

**Trouble with an account** (`AccountHindrance.kind`)

| Word | Means | What the person does |
|---|---|---|
| `sign_in` (`why`: `ended`, `never`, `refused`; `planMayBeOver`) | The sign-in is missing, has run out or was turned down. | Signs in, here and now. With `planMayBeOver` it is told to look at the plan too, should the sign-in change nothing. |
| `held` (`by`: `maker`, `organisation`, `plan_over`; `page`) | Somebody else's decision; signing in won't help. | Reads whose it is and where to turn, then "check again". |
| `pay` (`errand`: `balance`, `extra_use`, `own_cap`, `prepaid`; `page`) | Something has to be bought, raised or renewed, each on a page of its own. | Goes to that page, then "check again". |
| `wait` (`window`: `service`, `short`, `week`; `endsAt`) | An usage is used up, or the maker's service has stopped answering. Without `endsAt` nobody knows the end. | Waits, or works with another provider. Never another account. |
| `other` | The program has no words for it: `says` is the agent's own. | Reads it, "check again". |

Paid extra use that covers the replies is no trouble: `fine` with `paidExtra`. One model that is out is no trouble of the account: `Wall.model` (another model first).
A trouble without an end that nothing confirms is dropped after 5 hours for a window, 30 minutes for the service, and 1 day for a model; what the person must mend stays until a check finds it mended or the model has answered an
agent on this account again (its own words or a tool call, not a message the program wrote itself). Two reports of a limit are one trouble when they are of the same account and the same window and the second comes before the first one's end; the later end holds, so that a corrected minute is no news. **What counts as an account's limit** (then nobody is offered another account, §11.5): `wait` for a window, and every `pay`.

**Nothing to measure** (`Allowance.not_measurable.why`): `signed_out`, `held`, `no_plan` (billed by use: there are no windows), `turned_off` (Codex isn't used here).
**An agent that can't start** (`readiness.why`), the first thing in the way: `not_installed`, `too_old`, `turned_off`, `unreachable`, `signed_out`, `held`; `command` is what removes it, ready to copy.

**Trouble with a provider** (`ProviderHindrance.kind`) and **trying a key** (`KeyCheck.result`)

| Trouble | Result of a try | The person's errand | Announced, if a session stands still for it |
|---|---|---|---|
| — | `works` | none | — |
| `key_refused` | `key_refused` | corrects the key | at once |
| `address_wrong` | `address_wrong` | compares the address with the one the provider's own pages give for this agent, and takes that | at once |
| `empty` | `empty` | adds money at the provider | at once |
| `cap_reached` | `cap_reached` | raises the cap they set on the key | at once |
| `paused` (`until`) | `not_tried`, `why: paused` | waits | after 15 minutes, if it still stands |
| `silent` | `not_tried`, `why: no_answer` | waits, or looks at the address | after 15 minutes, if it still stands |
| `other` | `not_tried`, `why: service_fault` | reads `says` | not; it stands on the provider's page only |

An announcement is for somebody whose work has stopped. Where no session stands still, the first six are a card on Home and make no sound: whoever sits down to work with that provider meets it there. The credit is read again when somebody looks (a page that shows it is opened and the figure is older than 30 seconds, "check again") and
before something that costs is begun with it; while `empty` or `cap_reached` stands, as often as an account that money would mend (§9), for 7 days. Never by a clock besides. A key without a cap of its own tells nothing of what is left (`keyRemaining` absent): then `empty` ends with a session's next answer.

A provider's trouble and a key that didn't work carry the provider's own short sentence (`says`) where it gave one, masked; `works`, `empty` and `cap_reached` carry the `credit` where the provider tells it, and `not_tried` for `paused` the
seconds the provider asked for (`retryAfterSeconds`).

**Will it go on without me?** (`WhatNext.kind`), by what is left for the person to do

| Word | Left to do | The app offers |
|---|---|---|
| `by_itself` | Nothing. `after`: `limit`, `provider`, `sign_in`; `at`: from then on, never before (the server begins 1 minute after a stated end and takes one session every 20 seconds, so `at` holds that minute); absent: as soon as the way is clear, the time isn't known. Whether the server does it or the agent has promised it itself isn't told: nobody has to do anything either way. | `leave_it`; `now` when the way is clear |
| `ready` | To start it: the way is clear. `says` why it didn't start unasked, and what to look at before. The offer stands until `lapsesAt` (2 days), or until somebody writes in the session. | `now` |
| `if_arranged` | To say that it shall start once the way opens, if they want that; otherwise nothing happens. `says` why no start is planned already. | `when_clear` |
| `something_first` | To put `first` right; the word alone doesn't help yet. | the errand of that word |
| `not_from_here` | To go to the terminal it runs in: here it can only be watched. `agentSays`: what the agent itself intends. | nothing |

`ready` and `if_arranged` have one press each, `now` and `when_clear`, whatever brought them there; so the reason is a sentence of the server's (`says`) and no word of its own. It speaks for these cases:

- `ready` has three, for three things to do. *Just start it*: what stood in the way was put right (money, a key, an address, a hold), and since starting again may cost, it begins with the person; or its time passed more than 8 hours ago while the computer slept or was off. *Clear a line first*: somebody's words stand in its terminal's box, and `now` is refused `busy` as long as they do. *Find out what stops it*: it was stopped 3 times within 1 hour.
- `if_arranged` has one, for there is one thing to do: say that it shall start. It is said where the person switched starting by itself off, here or in the agent's own settings; where the end is more than a day away, since a start nobody asked for acts on what the person said last, which a day later may not hold; and where nobody knows the end. Which of them it was changes nothing about the press, and what stands in the way is told above it. Once arranged, it starts when the way is found clear.

| `something_first.first` | What has to be put right | Afterwards |
|---|---|---|
| `answer` | A question or an ask is still open. | as the limit says: `by_itself`, `ready` or `if_arranged` |
| `sign_in` | The sign-in was turned down. | `by_itself`, `after: sign_in` |
| `pay` | Money, credit or a cap. | `ready` |
| `key` | The provider's key. | `ready` |
| `address` | The provider's address. | `ready` |
| `hold` | Somebody else's decision about the account. | `ready` |
| `provider` | The provider was removed: move the session. | the session goes on with the new one |

**Signing in** (`SignIn.step.at`)

| Step | The person |
|---|---|
| `starting` | waits: the agent opens its page |
| `page` (`address`, `windowPossible`) | goes to the page and brings back the code |
| `checking` | waits: the agent has the code |
| `done` | nothing: the agent said that the sign-in succeeded |
| `ended` (`why`: `cancelled`, `out_of_time`, `not_allowed`, `code_refused`, `server_restarted`, `agent_failed`; `says`) | begins again when they like, told that the page they may still have open is no use; not after `not_allowed`, where the agent's own words stand |

**A pasted code** (`CodeOutcome.kind`): `taken` (wait), `incomplete` (paste all of it; the page is still good), `old_page` (it belongs to an earlier page; this one is still good),
`refused` (`says`; ask for a new page), `not_allowed` (`says`), `over` (the attempt has ended: begin again). The first two are told by the code's own form,
`<code>#<state>`, without trying it.

**A file that won't open** (`WontOpen.why`, `Access.why`, a diff's `closed.why`)

There is a word only where the app draws something of its own for it: a place to say yes, or a lock. For everything else the server's sentence (`says`) tells what was found and what to do about it, and the app shows that. A list has no
sentences, only the word, for its line says no more than what to expect of a tap.

| Word | What the app draws |
|---|---|
| `ask_first` | A question the person can say yes to, here and now (`folders.allow`, §6.7): the folder lies beside the projects and no yes covers it yet. |
| `kept_shut` | A lock, and no yes offered: a place or a name of keys and sign-ins, a place beyond what a device may see, anything but a picture in a scratch folder. No device ever opens it; many of them open at the computer as usual. |
| `in_words` | The sentence. It may be that something has to be changed at the computer (a Mac's privacy switch, and then `allowIn` says on which page; the rights of a file; a setup file that can't be read as what it should be, never quoted, or is only a link to another), that it is too big (`size`, and `limit`: what would have been let through), or that it is gone or something else by now (`keptDays`: an attachment whose time was up). |

That the computer can't be reached is no word of these: the app knows it itself.

**An update that failed.** Of the server (`ServerUpdate.failure.why`): `no_connection`, `bad_release` (it didn't match its published fingerprint), `did_not_start` (the old version is back) — nothing to do, it tries again
or waits for the next release; `no_room`, `not_permitted` (its folder can't be written), `computer_too_old` — to be mended at the computer. Of the phone app (on the device only): `broke_off` (try again); `no_room` (make room);
`no_file`, `not_usable` (put it right at the computer); `not_permitted` (the phone's rules), `other_signer` (remove and install afresh, which loses the pairing).

**The activity report** (`ActivityReport`) looks back for one of two reasons (accounts 5.3), so there are two periods: `fortnight` for what has been going on, fourteen days by the day, and `year` for the long while, 52 weeks by the week. Both end today, by the calendar of the server's time zone.

| What the person asks | What answers it |
|---|---|
| How much, and when? | `worked`, and `when`: the same work laid out over the period |
| More than usual? | The middle one of the earlier weeks (`weeksBefore`; in a `year` its own weeks but the last). The middle, since one wild week would pull an average along. The app reckons it, from four weeks up: with fewer there is no usual yet, and it says nothing of it |
| Where did it go? | `where`: the 20 `projects` with the most work and what the others make, the steps by their kind (`changes`, `commands`, `reading`, `web`, `other`), and how many of all steps sub-agents took; `agents` |
| Does the plan suffice? | `agents`: how often a limit stopped each, and for how long; `tokens`: what the models `read` and what they wrote |
| What did it ask of me? | `you`: the messages written, how often an agent stood waiting for the person, and for how long |

**Work is counted one way** everywhere in it. A session works from line to line of a turn. What its sub-agents do meanwhile is the same work, not more of it: an hour with five sub-agents is an hour. Sessions side by side do add up, since each is a task of its own that got its hour; so do servers.
Waiting for the person isn't work and stands under `you`. A silence is work for five minutes at most, for no answer of a model takes longer; while a step runs, for an hour at most: past that it is likelier that the computer slept than that a command ran.
What counts once: a limit that several sessions meet, and the lines a copied conversation shares with its original.

**Nothing in it looks surer than it is.** Before `countedFrom` nobody knows, and the app says since when is counted instead of drawing empty days. A day that was counted never shrinks when the agent deletes its old conversations. Days on which nothing happened are noughts, known to be none.

### 6.11 Keeping the agents up to date

Claude Code, Codex and GitHub's Copilot CLI, alike: what is installed, whether something newer is out, update now, and one switch for each on each server. For the first two it stands in `AgentOnServer.update`;
Copilot is no agent here and stands in `snapshot.companions` (feature `copilot`): an app never offers to start it, says that keeping it current is all Nebrio does with it, and says nothing at all where it is absent.
`AgentUpdateState` is the same for all three:

- `standing`: `behind`, `cannot_tell`, or `current` (the newest version couldn't be learned: never "up to date"). A preview counts only where the installed one is a preview.
- `switch` (feature `agent_upkeep`): `possible` and `on`, with the name of the device that turned it on (`onBy`: "Turned on on <phone>."), or why not: `container` (a rebuild brings the new version), `no_updater` (this way of installing has none the server may run; `command` is the person's), `cannot_tell`.
  Off until the person turns it on.
- `itself`: whether the agent updates itself in the background: `cannot_tell`, `no`, `yes`. Where it does the app says so beside the switch, and "off" is worded "Nebrio doesn't update it", never "it won't change".
- `waiting`: an update by the switch that waits for a quiet moment, since when; `toldAt` once it has waited 3 days and the person was told.
- `history`: the last 20, newest first: from what, to what, when, how it came (`elsewhere`, `itself`, `switch`, `tap`) and how it ended (`changed`, `failed`, `unchanged`). Its first entry is the last update.
- `gaveUpOn`: a version the switch doesn't try again, after one failure; the next version is tried.

**A quiet moment** is one in which no session of that agent on this server is `under_way` or `asks_you`, none runs in a terminal the server only watches, and that has been so for 5 minutes. A tap doesn't wait: its yes says how many sessions
run and that they keep the version they began with. Never two at once: an update that runs, whoever began it, is `running`; the server looks before it begins whether the agent's own updater holds its lock or has just changed the installation, and stands back.
By the switch the server looks every 8 hours, together with its own look for a release.

**What is run** is the agent's own documented updater, found by the installation's real path and never by its name alone, with no argument from a device, no raised rights, and the environment the person's own terminal gives it (LISTS.md 5). Afterwards the program is asked
its version again, at the same real path, and that is the outcome: `changed`, `failed` or `unchanged`. If afterwards something else lies there than what is known to be that agent, it isn't run, `failed` is said with what was found, and the switch goes off.

#### `agent.update.switch`

Turns the switch of one of the three on or off. On asks once (`agent_upkeep_on`): what will run, when, and that it goes on until it is switched off. Off doesn't ask and stops nothing that runs. Every device hears `agent_changed` or `companions_changed`.
The device that turned it on is kept beside it; when that device is removed, the switch goes off (SAFETY TS-6).

Refusals: `machine_cannot` (a container, no updater of its own, or nothing the server can stand behind), `needs_confirmation` (turning it on), `gone` (that program isn't installed any more).

#### `agent.update.own`

Changes whether the agent updates **itself**, by its own documented setting, always after a yes (`agent_own_updater`) that shows the exact change. For Copilot too, by its documented setting and only here: nothing else of its settings is read or changed, and they are opened only once a person has asked for this very change. So `itself` is said, for Copilot, from the variables of the shell and what was last
set here while the server runs; a setting made by hand isn't seen.

Refusals: `machine_cannot` (it has no such setting, or it is decided by a variable or an organisation), `needs_confirmation` (always), `stale` (the settings changed since), `gone` (that program isn't installed any more).

#### `companions_changed`

Every program that is only kept current, whole, after any change to one: found, gone, a newer version, an update's beginning and end. Today that is Copilot CLI alone.

---

## 7. Versions and features, and how a later version grows

This is the one place that says it. Nothing earlier than this version exists, so nothing here serves anything earlier.

- **The number.** The protocol number is 1. An app and a server talk only if the server's `speaks` includes a number the app speaks. The program's own version (1.0.0) is another thing: it is
  shown to people and decides nothing.
- **Within version 1** a later server or app may only add: optional fields, words in open sets, variants (`kind`), events, requests, features. A field never changes its meaning, a required one is never dropped, a word never comes to mean something else.
  Anything else needs number 2, spoken beside 1 (`speaks: [1, 2]`) for as long as apps that know only 1 are about.
- **What isn't known** is read as §1.6 says: a field is passed over; a word is kept and shown neutrally, with the server's sentence; a variant is left out or shown as a plain line; an event is passed over but counts for `seq`. None of them is
  ever read as permission, as fine or as done.
- **How a server says what it can do.** `ServerFacts.features` holds one word for each thing that a computer, an installation or an agent's version may lack, or that a later version adds. The app hides what isn't there, or says "the server needs updating"
  where the person went looking for it. A request a server doesn't know is refused `server_too_old`. A field a server doesn't send is "not known", never "no".
- **How an app says what it can do.** It asks for nothing a server hasn't announced, and a server sends what it has: an app that doesn't know it passes over it.
- **A new cause, trouble or state** always comes with a sentence (`says`) for apps that don't know it yet.
- **Files on disk** follow the same rule (STORAGE §1): a newer file's unknown fields are kept when it is written again.

## 8. The terminal channel

`GET /v1/terminal` upgraded to a WebSocket, let in like every other request (§1.3) and by nothing else: whoever can open the live connection can type into a session through it anyway, and a pass fetched there would prove the same key a second time. The query says which terminal, with one of two words:

- `session=<sessionId>`: that session's. `earlier=<0 to 500>` wants so many earlier lines in the first screen (§11.9).
- `signin=<attemptId>`: the one an agent's sign-in runs in (§11.5).

What can't be opened is refused before the upgrade, in the words of §5: `gone`, `moved` (a session), `not_controllable` (a session that is only watched), `invalid`. Nothing in the address gives anybody a right, so it needs no secrecy; it is written to no log all the same.
A device that is removed loses its terminals at once (§3.6).

#### `terminal.screen`

The whole current screen; first frame, and again instead of a backlog when the app fell behind (more than 256 KB
queued). `sizeFrom` says whose size it is. `modes` and `before`: §11.9.

#### `terminal.output`

Output as the terminal wrote it.

#### `terminal.session`

After the first screen, whenever the agent in this terminal goes on under a new id, because it was cleared or went back: from here on what is on the screen, and what is typed, belongs to `sessionId`.

#### `terminal.ended`

The terminal ended, and why. Leaving a view ends nothing, and neither does closing the last window: the agent goes on. But what nobody watches and what has been silent for 1 day, longer than a build or a download takes, is closed
(`closed_unwatched`); the conversation can be resumed.

#### `terminal.input`

Keys typed on the app. Never typed if the terminal now shows another session. Links in the screen open only after the
person has seen the whole address.

#### `terminal.resize`

The size this view would have: sent with the first key typed after it changed, before the key, and when the person presses to have the terminal so.

**Whose size it is.** A terminal has one, and there may be somebody at the computer and somebody with a phone. It is that of the one who works in it, and typing is what tells who that is. So looking on, scrolling, turning a phone round or
leaving one open on a table never pulls the lines somebody is writing in out of shape; and whoever goes from the desk to the phone just writes on, with nothing to hand over. It isn't the smallest of all views, since a phone somebody forgot
would narrow the computer's screen for good, and there is no lock to give back, since nobody comes back to give it. Everybody else sees the same screen whole, at that size, with whose it is (`sizeFrom`). When the one who worked in it leaves, the
size stays as it is: nothing is redrawn under those who read.

---

## 9. Timings the two sides rely on

| What | Value |
|---|---|
| Pairing code life | 12 minutes |
| Wrong codes per source, while one code is shown | 8 |
| A device that was paired and never connected is taken off the list after | 1 day |
| Hello per address while pairing (all addresses at once) | 4 seconds |
| Connect, direct address | 4 seconds |
| Connect, paired address (begins 1 second after the direct ones) | 10 seconds |
| Server heard from | 40 seconds |
| Dead connection | 90 seconds |
| Dead connection right after opening the app | 10 seconds |
| The first picture after `hello` | 30 seconds, then the app closes and tries again |
| Retry after a drop | at once, and 3, 6, 12, 24, 48, 96 and 192 seconds after the drop; from then on every 5 minutes; each up to 2 seconds later, at random; cut short by joining a network, screen on, app opened, retry pressed |
| Offline after | 30 seconds without a connection |
| Address change reaches devices | 10 seconds |
| Device certificate life | 180 days |
| Renewed from | 60 days before its end |
| Repeat recognised | 8 days |
| Confirmation valid (once) | 5 minutes |
| Web link | 3 hours |
| A question waits for its answer | without end; Claude Code waits for the server's word 24 days, then its answer is pressed in the terminal |
| A question held back after the last key pressed in the session's own terminal | 45 seconds |
| Session activity | at most once a second |
| An agent's update by its switch | looked for every 8 hours; waits until its sessions have been quiet for 5 minutes; the person is told after 3 days of waiting |
| A session goes on after a limit | 1 minute after the stated end, then one every 20 seconds; not more than 8 hours late |
| Accounts looked at by the server itself | every hour; every 5 minutes in the first hour after a sign-in or money came to be what would mend something |
| Search starts | 3 characters, after a pause of 400 ms |
| Search gives up | 4 seconds |
| Search results | 40 |
| Search extract | 160 characters |
| Messages for a cleared conversation follow it | 2 minutes |
| Kept messages for an ended session are handed back | 1 hour |
| Self-update looks | 10 minutes after it starts, then every 8 hours, each a random part of up to an hour later |
| Self-update retries | after 1 hour, 8 hours and 1 day; after the 4th failure that release is given up |
| A new version proves itself within | 2 minutes |
| Debug logs end after | 1 day |
| Changes view: reading / sending | gives up after 2 s / at most every 2 s, and every 10 s while followed; 4 followed per connection |
| Session's repository facts | at most every 30 s |
| Schedules, at most | 30 |
| A schedule repeats at most | once a day |
| A missed moment still goes if | it is no more than 2 hours late |
| A schedule stops after | 3 failures in a row |
| Ended schedules listed | 14 days |
| Sealed state | asked again at most every 10 s; image progress at most once a second |
| MCP server sign-in | ends after 15 minutes; its event is cleared a minute after it ended |
| Sealed by command | 1–240 minutes, default 30 |
| Shell line, the server answering | 300 ms, else the agent starts as without the line |
| Agent note | at most 110 words; adds at most 1 s to a session's start |
| Places for isolated sessions started by a command | 1 (at first), 3, 5, 10 or no limit |
| The line | at most 20 wait; one that couldn't start is listed for a day |
| Word before the end | 10 minutes before; at the start for one given 10 minutes or less |
| A copy and its patch | kept 7 days after the end; a patch at most 200 MB, a copy at most 2 GB, or with `isolated_room` its session's size. With `isolated_kept` a copy is kept until it is deleted (§11.13) |
| An isolated session that is done | ends 10 minutes after its last word; 1 to 60, or never, when said so |
| More time | 15 minutes at a time; 240 in all |
| What it reached (`sealed.reached`) | sent at the end of a turn, at most once a minute while it works, and when it ends; 50 places, the number of all |
| Lists of places, presets | 30 lists of 100 names; 50 presets; a start names at most 10 lists and 50 names |
| A push, a pull request | 60 s, 30 s |
| A proposal shown for a push | 10 minutes; then it is asked for anew |
| Copies, all together; packages kept | 20 GB, but with `isolated_room` up to the room the computer keeps; 10 GB, the least recently used go first |
| How much disk an isolated session may take | 5, 10, 20 or 50 GB, or no limit; 10 GB at first; told at 75 % and 90 % |
| What it wrote is counted | every 30 s, at the latest after 5 minutes; free room every 5 s, near the kept room every second |
| Room the computer keeps on its disk | 10 GB, or a tenth of the disk where that is less |
| How much memory an isolated session may take | 2, 4, 8 or 16 GB, or no limit; at first 4 GB from 16 GB of memory on, else 2 GB |
| One that waits for memory | looked at every 5 s |
| An isolated session that gives way | not before 2 minutes after its last word |
| `isolated_room.read` while its page is open | asked every 10 s |
| Reading a copy's work | gives up after 5 s; 2,000 files, 200 commits |
| The check before a session without internet gets its first word | within 20 s, or nothing starts (`not_shut`) |
| What such a session may reach, looked at while it runs | at every change Docker tells of, and every 10 s |
| What a session tried to reach (`sealed.tried`) | sent at the end of a turn and when it ends; 20 names, the number of all |
| A sub-agent that becomes an isolated session: the gate answers | within 10 s, or the sub-agent doesn't start; every other hook 1 s, or it is passed over |
| Its ticket | good for one start within 15 minutes |
| `nebrio isolated run`, `watch` | return by themselves after 150 s, with at most 3 lines of 200 characters |
| An isolated session in place of a sub-agent that nobody follows | ended after 5 minutes; at once when whoever asked was stopped, within 10 s when their process is gone |
| One that asks the person something is still followed for | 15 minutes; then the asking agent goes on |
| The record handed back | at most 4,000 characters of the session's own words; kept 7 days |
| The board | asked again when `session_activity` came, at most every 3 s while open |
| Accounts | at most 10 for each agent; asked how they stand when a page with them is opened, after a sign-in and before one is used, at most every 10 s, else every hour |
| An agent's own sign-in in a terminal | 15 minutes, one at a time for each agent; its terminal is gone with it, its last step a minute later |
| What a session waits for | processes looked at every 10 s while something runs and at the end of each turn; at rest 10 s after the last ended; the open list asked again at most every 3 s, else every 10 s |
| It counts at most | a command, a watch, a call: 8 hours; an agent program, an announced one: 8 hours without a sign, 1 day in all |
| Announced work | 50 running of a session, 200 begun in an hour; its program gone: over after 10 minutes without a word; a command of `nebrio work` gives up after 2 s |
| Speech pass | 30 s, once |
| Speech: listening / finished text | ready within 3 s, else the phone's listener takes over / within 5 s of stopping, usually under 1 s |
| Speech: a take, takes at once | 15 minutes, 4 on a server; no sound for 30 s ends one |
| Speech: memory given back | after 10 minutes without anybody speaking |

---

## 10. Changes, later, isolated sessions from the app, setup and notifications

(N-1 to N-8.) Each heading names the refusals of its own ("Refusals:"); the general ones (`invalid`, `server_broke`, `wait_first`,
`server_too_old`) can come from any of them.

### 10.1 What an agent changed

The server answers from the repository's own files, read by itself: it **never runs git** or anything
else the folder names to look (no hooks, pagers, filters, attribute drivers, file-watching sub-agents, `core.fsmonitor`,
external diff tools), never writes the repository, and never takes its lock (DESIGN.md §9.1). It gives up after **2
seconds** of reading per view and says what it left out (`incomplete`), rather than show a partial view as whole.

A **target** is a session (its folder, its worktree, and any further folders it was given) or a project folder. A view
has one **place** per folder: the session's own changes (`whoChanged`, from its own file tools, `certain: true`, and from
what its commands evidently did, `certain: false`), what isn't committed (`uncommitted`), and what was committed on the
current branch since the session started (`commits`, newest first; for a project, the last 20). Lists are cut at 500,
2000 and 200 with their totals beside them (`…Total`); not known (absent), none (`[]`) and no repository (`repo: null`)
are three different things. A place whose folder is closed to devices is `access: "closed"` with
nothing more; a folder gone is `gone`. A closed file (secrets, outside what may be shown) is listed with `closed: true`
and no counts: only that it changed.

`RepoFacts` says the branch (absent: a detached head; the app then shows the short head), whether it is the repository's
main branch (`isMain`: the branch the remote's HEAD names, else `main` or `master`; the session card shows the branch
only when it is not), a worktree, ahead/behind its upstream (absent: no upstream), uncommitted lines.

The server changes nothing in a repository a person works in: it has no request to stage, commit, throw away, fetch or push there, and none is to come. What somebody away from the
computer wants is a commit they can answer for, and only the agent knows what it did and why. So it is asked, in words (`message.send`), and the app helps with the wording: it
lays a draft in the box, which the person sends, changes or deletes.

#### `changes.follow`

Starts following a target on this connection and answers its view now. From then on the server sends
`changes_changed` with the whole new view when something changed (a file tool ran in the session, a command ended, a
file under the place changed, or every 10 s while nothing told it), at most every 2 s, until `changes.unfollow`, the
connection closes or the target goes. At most 4 targets per connection (`wait_first`, retry later). Repeating it for a
target already followed answers the view again and changes nothing else.

Refusals: `gone` (the session's conversation is gone), `file_refused` (the folder can't be shown to devices), `wait_first` (four targets are followed already).

#### `changes.unfollow`

Stops following. Unfollowing what isn't followed answers `already: true`.

Refusals: none of its own.

#### `changes.diff`

One file's comparison: `side` says against what — `session` (the file before the session first touched
it, which the server copied at that moment, against now), `uncommitted` (the last commit against the file on disk now,
staged or not), or `commit` (that commit against its first parent). The answer is `text` with hunks of lines beginning
with `" "`, `"-"` or `"+"` and the line numbers each hunk starts at (the app colours and numbers them), cut at 5000 lines
(`cut`, `totalLines`); `picture` with one-use tickets for `GET /v1/view/<ticket>` (§2.4: once, this device)
for the before and the after (absent: there was none); `binary` with sizes and the kind; `closed` (`why` in the words of `files.open`, §6.10; nothing of its content leaves the server); `too_big` (a side over the limit for viewing, §1.7: not read); `unchanged`. Words are
sent as the file has them, with direction-changing and hidden characters made visible, as in `files.open`.

Refusals: `gone` (the commit or the session's copy is gone), `file_refused` (the folder or file can't be shown).

#### `changes_changed`

The whole view of a followed target (as `changes.follow` answered), with the target it belongs to. An
app that isn't showing that target any more unfollows.

### 10.2 Later

A **schedule** is something set to go later: a message to a session, or a new session with all
that `session.start` takes. It goes at a time, when an agent's limit lifts, or again and again: daily, on weekdays
(Monday to Friday), or on chosen days (1 Monday … 7 Sunday), at a time `HH:MM` **in the server's time zone**
(`ServerFacts.timeZone`, an IANA name; the app shows it beside every time it didn't take from the phone). Times work through the changes of summer time.
A time that a day skips or has twice goes 24 hours after the same time of the day before: a skipped 01:30 goes at 02:30, a repeated 01:30 at the first of the two.

A single "later" of a message is `message.send` `later` (feature `scheduled_messages`); schedules are listed beside
those messages on the one page of things waiting to go. The most schedules on a server: 30
(`too_large`, `limitUnit: "schedules"`). How often one may repeat: once a day (a time list that would go more often is
`invalid`: there is no such form). Schedules are kept by the server across restarts (STORAGE.md §2.8).

When a schedule's moment comes:

- **A message** has its hour, but the session may not be able to take it then. It is kept like any other (`state: due`, the reason in `waitingFor`)
  and goes in the session's order. If the one sent last time is still waiting, this one isn't added
  (`skipped_previous_waiting`): nothing goes twice.
- **A new session** starts as `session.start` would, with what was set. If its agent isn't ready then, it waits (`state: due`) for as long as a missed moment still goes, 2 hours, and then fails; at a limit it waits as long as the limit stands. What would need a person at that moment can't
  be answered by anyone: a folder the agent would ask to trust (`would_ask`, `wouldAsk: "trust"`) is refused **when it is set**, and again (as a failure, never
  by asking) if things changed by the time it runs. The yeses it does need (a sealed start, its home network, each write
  folder, and `paid_provider` where what it runs on costs: once, for every run of it) are given **when it is set**, for this schedule's revision, by the device that set it; changing what or when
  makes a new revision and asks again. An app that read a field or a word in `sealed` that it doesn't know shows such a start as "not all of it is known here" and never writes it back: a limit would be lost without a word. It can pause and remove it. A setting forbidden for a start (`skip_asking` outside a sealed session) is
  `forbidden` here as there. Files it attaches are checked at each start; one gone stops it (`files_gone`), said.
- **Missed** moments (the server wasn't running): one still within 2 hours goes once when the server is back
  (`sent_late`), since a computer opened within the morning shall still do what was set for it, and after that the person has begun without it; older ones are skipped (`skipped_missed`), each said in `last`, never sent in a burst.
- A run that fails is said (`last.result: failed`, `says`); after 3 in a row the schedule stops
  (`stopped`, `failures`) and is said in a notification. One that starts an isolated session with the internet stops while there is none for them (`stopped`, `internet_off`) and is set again by the server once there is (§11.19); one for which
  memory is short now is `due`, `waitingFor: "memory"` (§11.20). When the device that set it is removed, it stops
  (`setter_removed`) until a remaining device starts it again with `schedule.pause` `paused: false` (which makes it
  that device's). When its session was cleared, it goes along to the new conversation, however long ago that was: whoever set it meant the work, not the id. When its session is gone for good or its folder is gone it ends (`ended`), said; ended ones are
  listed for 14 days, then forgotten. A schedule that went once (`at`, `limit_lifts`) ends `done`.

`runs` are reported by `last`; a message it sent also appears in the session's queue with `scheduleId`, and every
session it started says `startedBy: {kind: "schedule"}`.

#### `schedule.put`

Sets or changes one schedule. `scheduleId` is made by the app (8–64 characters) when the person
first opens the form, so a repeat is recognised (§4.2) and two devices can't make the same one twice. Changing one names
the revision it was based on (`basedOn`); a different revision now is `stale` and nothing is written. The answer is the
schedule as kept, with `nextAt`. Confirmations name the schedule and its new revision; see above for which.

Refusals: `internet_off` (isolated sessions have no internet here and this start needs it, field `what.sealed.network`), `would_ask` (nobody would be there to answer what the agent or provider would ask; `wouldAsk` says which), `needs_confirmation` (a sealed start, its home network, a write folder, something that costs), `forbidden` (a setting no start may have unasked), `feature_off` (its reach can't be shut for this agent, field `what.sealed.less`; its provider isn't set up here, field `what.providerId`; or it is switched off here), `machine_cannot` (this computer can't run isolated sessions), `busy` (an isolated start can't be looked at now, as when Docker doesn't answer), `too_large` (no room for one more), `stale` (changed elsewhere since), `gone` (its session is gone), `folder_gone` (its folder is gone).

#### `schedule.pause`

Pauses (`paused: true`) or starts again. Starting a `stopped` schedule again clears its failures and
makes the device that did it the one that set it. One whose start couldn't be set any more isn't started again: it is refused with the cause `schedule.put` has for that, and a sentence that speaks of a schedule
that is there already ("Its folder isn't there any more."), not of one being made. An isolated one whose yeses are gone, because the device that gave them was removed, asks for them again
as `schedule.put` does; `confirmed` brings the yes, and then the schedule is this device's.

Refusals: `needs_confirmation` (starting again an isolated one that has no yes any more), `gone` (removed elsewhere), `folder_gone` (its folder is gone), `would_ask` (as at `schedule.put`), `internet_off` (as there), `forbidden` (as there), `feature_off` (as there), `machine_cannot` (as there), `busy` (as there).

#### `schedule.remove`

Removes a schedule. Removing what is gone answers `already: true`. A message it already put in a
session's queue stays there (it can be taken back as any other).

Refusals: none of its own.

#### `schedule.run_now`

Runs it now as if its moment had come, once; its next moment is unchanged.

Refusals: `gone` once somebody has removed it, `busy` while its last message still waits, since the same would then be said twice.

#### `schedules_changed`

Every schedule, in the order they will go (due ones first, then by `nextAt`, then paused, stopped,
ended), after any change to any of them. Also in `snapshot.schedules`.

### 10.3 Sealed sessions from the app and from a command

A sealed
session itself is started with `session.start` `sealed` (feature `sealed`); what it needs is shown and can be made from
the app.

- **Switches** (`settings.change`): `sealed` (sealed sessions possible on this server; off at first),
  `sealed_home_network` (a sealed session may be given the home network), `sealed_command` (a command at the computer
  may start one). Turning any of them **on** needs a yes on a paired device (`sealed_on`, `sealed_command_on`; the
  home-network switch reuses `sealed_home_network`); turning off never needs one, and `nebrio sealed off` at the
  computer turns all three off (§10.7).
- **State** (`sealed.status`, `sealed_status_changed`, `snapshot.sealedStatus`): the container program (Docker; state,
  version; `not_answering` with `since` when it is there and says nothing at the moment, which ends nothing that runs), the image (made, outdated because its recipe has changed since, being made with its steps, failed), the sign-in isolated
  sessions use, and whether one can start now (`canStart`). **No long-lived sign-in is made or kept**. The
  agent signs in by itself, once, in the isolated sessions' own folder (§11.5); `signIn` says what the agent answers when
  it is asked there. With a provider (an API key of the person's own) no sign-in is needed.
- **Write folders**: `session.start` `sealed.writeFolders` (at most 4) are folders besides the session's own it may
  change; each needs its own yes (`sealed_write_folder`, the folder in `command`), asked one after the other, each
  confirmation sent with the earlier ones.
- **What it found** (`SessionSummary.sealed.look`): when a sealed session ends, the server looks at what it left in the
  folders it could change: what it set aside (`set_aside`), links leading out (`link_out`), files with more rights than
  whoever starts them (`more_rights`), what would run by itself (`runs_by_itself`: hooks, `.envrc`, task runners' files,
  editor tasks) and what agents read as instructions (`agents_read`), each changed or new. `nothing_found` is said only
  when everything was looked at; a look cut short is `incomplete` with what it found so far and never shown as nothing.
- **Who started it** (`SessionSummary.startedBy`): a device (named), the computer (a person, or nothing known),
  another session (by its id: the agent of that session asked), or a schedule.

#### `sealed.status`

Reads the state; `refresh: true` asks the container program again now (at most every 10 s;
otherwise the last answer, at most a minute old).

Refusals: `machine_cannot` (this computer can't run sealed sessions: not Linux, or no container program possible).

#### `sealed.image.build`

Makes (or makes again) the image. Progress comes in `sealed_status_changed`. Asking while it is
being made answers `already: true`.

Refusals: `machine_cannot` (no container program), `feature_off` (the `sealed` switch is off).

#### `sealed_status_changed`

The whole state, after it changed; while the image is made, at most once a second.

### 10.4 An agent's setup, all of it

Adds to `setup.read` and `setup.change` (§6.8), and has the MCP servers' details and sign-in.

- `SetupView`: `ToolServerItem.signedIn` (absent: not known or not needed), `SkillItem.contextTokens` (what the skill
  takes of each session's memory, as plugins say it), `cannot` (what this agent has no way to do, said before the person
  tries — for Codex: approving a project's MCP servers, forgetting approvals, and of plugins updating, switching and options; they can be put in and taken out. A Codex that turns out to lack a request for one of these has that kind in `cannot` from then on). A skill of Codex's has one switch for all folders: `skill_set` takes `on` and `off` there and says so in its yes; `name_only` and `user_only` are `feature_off`.
- `SetupFile.revision` stands for everything the level keeps, also where its MCP servers lie in a second file (`.mcp.json`, `.claude.json`; of that one only the servers and approvals of this level count). A yes or no to a project's MCP server
  (`tool_server_approve`) and Claude Code's switch for one (`tool_server_switch`) are kept for one folder: they need `folder`, else `invalid`, field `folder`; at the `user` level Claude Code's switch is `feature_off`, and `says` tells what can be done instead.
- `SetupChange`: `tool_server_switch.scope` (`local`, `project`, `user`), `plugin_install.scope` (`user` or
  `project`), `marketplace_update` (one marketplace by `name`, or all), `tool_server_add` (by address — `http` or `sse`,
  with headers — or by command, with arguments and environment; for the person (`user`), for everyone in the project
  (`project`, written into `.mcp.json`) or for the person in this project (`local`)), `approvals_forget`
  (forget which of the project's MCP servers were approved or refused in this folder). Every one of these can run code
  or send data: each needs `setup_risky` with the exact change; values of headers and environment are written only and
  never read back (`setup.read` shows them as `"⟦hidden⟧"`, as secrets now). A plugin option marked secret is written only.
- An MCP server is never started for looking unless it is already approved and on; what tools it has, its prompts,
  resources and instructions come from a running session that has it (`toolserver.details`).

#### `toolserver.details`

What an MCP server offers, read from a running session that has it connected (`learntIn`), with
its tools marked read-only or destructive where the server says so (absent: it didn't say). `known: false` says why it
can't be told (`failed`, `no_running_session`, `not_approved`, `off`); the server never starts one to find out. Texts
are the MCP server's words, guarded as any agent text (`ShortText`), never shown as Nebrio's.

Refusals: `gone` (no such MCP server any more).

#### `toolserver.signin.start`

Starts signing an MCP server in (OAuth). The answer and `toolserver_signin_changed` follow its
steps: `starting`, `open_page` (the address the app opens in the browser; `catchPrefix`, when present, is where the
browser will be sent back: an app that can catch that address does, and finishes by itself; otherwise the person copies
the address the browser ended on and pastes it), `checking`, `done` or `failed`. One at a time per server: a new start
cancels the earlier one. It ends after 15 minutes. Signing out is `setup.change` `tool_server_sign_out` (§6.8); `setup.change` `tool_server_sign_in` is answered by starting this same attempt.

Refusals: `machine_cannot` (this agent can't be signed in from here; `says` how at the computer), `gone` (no such MCP server).

#### `toolserver.signin.finish`

Gives back the address the browser ended on. The server accepts it only if it begins with this
attempt's `catchPrefix` and its `state` is this attempt's (`failed`, `wrong_address` otherwise), and types it whole into the terminal of the
agent's own that waits for it (DESIGN §9.5), nowhere else; the server itself fetches nothing.

Refusals: `gone` (the attempt ended).

#### `toolserver.signin.cancel`

Ends the attempt. Cancelling one that ended answers `already: true`.

Refusals: none of its own.

#### `toolserver_signin_changed`

The sign-in under way, after each step, or `null` a minute after it ended. Every device sees it.

#### `session.tool_server.switch`

Turns an MCP server on or off **for this session only** (it is told to the running agent as its own
switch would be), and with `keepForNewSessions` also for new sessions in this project (written as `setup.change` would,
local level). Turning one on that a person hasn't approved for this project needs `setup_risky`. Codex has no local level: with `keepForNewSessions` it is `invalid`, field `keepForNewSessions`, and an app doesn't offer it there.

Refusals: `needs_confirmation` (on, for one not approved here), `not_controllable` (only watched; `howAtTerminal`), `gone` (no such MCP server in this session).

### 10.5 Answering from a notification

What a notification may offer and send (SAFETY.md CS-33, NS-9…NS-12):

| Notification | Buttons | Sends | Phone unlocked first |
|---|---|---|---|
| A finished session (nothing it waits for runs any more, §11.18) | Reply | `message.send`, `via: "notification"`, `ifStill.lastReadableAt` | yes (NS-12) |
| A question with one single-choice question of at most 3 options and no own words | the options | `ask.answer` `answer`, `via: "notification"` | yes |
| A plan | Approve plan, Keep planning | `approve_plan` / `keep_planning` without a note | Approve plan: yes; Keep planning: no |
| A permission | Approve, Deny | `allow_once` / `refuse` | Approve: yes; Deny: no |
| The word before an isolated session's end | 15 more minutes (only while `moreMinutes` isn't 0) | `sealed.more_time`, `via: "notification"`, the `endsAt` it showed | yes |
| Work that would run outside an isolated session (`outside`) | Deny, Open | `refuse`; Open shows it in the app | no |

Every answer carries the ask's `digest` as shown, so a question that changed while the person answered is not answered
(`invalid`), as from the app. The server refuses `forbidden` an answer from a notification that the table doesn't have
(`allow_always`, `allow_lookups`, `allow_once` for an `outside`, several questions or choices, own words, a note). A Reply is sent only if the agent
said nothing since the notification showed (`ifStill`); otherwise `moved_on`, and the words are put in the session's
box on the app, never lost. Words written in a notification that couldn't go stay on the phone until the person sees
them in the app (DESIGN.md §9.6).

A message that can't go until the person looks (words in the terminal's box, a question open, a folder to trust) has its
own notification; its queue entry says why (`heldBecause`: `words_in_terminal`, `trust_question`, `may_have_arrived`).

### 10.6 What's new

#### `release.notes`

The release notes of the server or the app, newest first, from `since` (exclusive) to the newest
version offered, at most 20, each at most 20 000 characters of Markdown (cut, `cut`). The server reads them where it
reads updates and keeps the last ones read (STORAGE.md §2.8); when it can't reach them it says so in `unavailable` and
answers what it kept. The app shows them as text, links not followed without the person's tap, before the update is
offered.

Refusals: none of its own.

### 10.7 The server's own commands

Not on the wire: what the command `nebrio` does at the computer, and what it prints with `--json` (one JSON value, or
one per line for following). Every command works when the server doesn't run (it says so and does what it can without
it), never asks a question when its input isn't a terminal or `--yes`/`--no-input` is given (it does the safe thing or
stops with its usage exit code), and talks to a running server only over its Unix socket (§1.3).

Two exit codes hold for every command, here and in §11.10, whether its row names them or not: 64 (`usage`) for a word or an option it doesn't know, 70 (`server_not_running`) when it needs the running server and there is none. Where a row gives a number of its own for one of the two, that
number stands, and `cli.refused` says `other`.

The rows, and `nebrio help`, go by what an owner wants: to begin, to know how it stands, to work at this computer, to end; what a script or a service calls comes last.

| Command | Does | Exit codes |
|---|---|---|
| `nebrio setup` | From an unpacked release or package to a running, paired server: installs where it belongs, makes the state folder, identity and service, starts it, shows the pairing code and link, offers the shell line. Asks only what it must, each with a default; with `--yes` takes the defaults. Running it again mends what is missing and changes nothing else. Where there is no service manager for users it starts the server itself, and says that this command starts it again after each start of the computer: it is the one way to start it by hand. **After an update**: when the server that runs is of another version or lies in another folder than the program this command belongs to, it is ended and started from this one (sessions go on: their terminals are held by programs of their own); if the new one shows no life within 2 minutes, the one before is put back and that is said (1). An older program than the one that runs changes nothing and says so (1). The program's folder is written into `installed.json` also when the command is run from it, so that `uninstall` finds it. So no installer and no package starts the server itself. Run as root it refuses, names the account to use instead and what root would bring about, and leaves every file as it was (1), but in a container (DESIGN §11.6). `--port <first>`: §11.10. | 0 done, 1 failed (said what and how to mend), 64 usage |
| `nebrio status`, `pair`, `devices`, `folders`, `way-in`, `hooks`, `self-update`, `notices`, `debug`, `reset-pairing`, `stop` | The owner's commands for the server itself: how it stands, a new pairing code, the paired devices, the folders beside the projects that they may see, the addresses it is reached at, the agents' hooks, its own updates, what it found in its files, its debug log, new keys with every device forgotten, and ending it. Each says what it does in `nebrio help <command>`. What they print with `--json` is the program's own and may change with it; nothing else is built on it. | 0, 1; `reset-pairing`, `stop` and `devices remove` 77 from an agent |
| `nebrio doctor` | Checks everything (`cli.doctor`), each with what is wrong, why it matters and how to mend it. Never changes anything. | 0 all fine, 1 a warning, 2 something wrong, 3 couldn't check something |
| `nebrio logs [--follow] [--since] [--device <name>]` | The server's log, readable, with secrets already masked as stored; with `--device`, the logs that device sent (STORAGE §2.6 `app-logs`). | 0, 1 |
| `nebrio licences` | Prints the notices of this installation, the file `NOTICES` at the top of the program's folder: everything third in it, with copyright lines and where each full text lies. | 0, 1 there is no such file |
| `nebrio agents`, `nebrio attach <id>` | The agent sessions held for the owner's shell, and putting one back on this screen (two screens may show the same one). | 0, 1 |
| `nebrio shell on\|off\|status` | Puts or removes the shell line (DESIGN.md §9.2). | 0, 1 |
| `nebrio sealed <task> [--folder] [--read] [--minutes] [--no-follow] [--json]` | Starts a sealed session (§10.3). | 0 ended, nothing found; 2 ended, something set aside or found; 3 ended, looked incompletely; 4 timed out; 5 stopped; 1 failed; 69 off (not switched on from a device); 75 busy (every place taken); 70 the server isn't running; 64 usage |
| `nebrio sealed follow <id>`, `tell <id> <words>`, `answer <id> <number…\|words>`, `stop <id>`, `status [<id>]`, `guide` | Follows one again, writes to it, answers the question shown by its choices' numbers (or own words where allowed), stops it, says its state; `guide` prints the whole guide the agent note names. Only sessions started by `nebrio sealed` can be followed, told, answered or stopped so. | 0, 1, 69 |
| `nebrio sealed off` | Turns `sealed`, `sealed_home_network` and `sealed_command` off, without a device. | 0 |
| `nebrio uninstall [--forget-everything]` | Ends the service, then undoes the other entries of `installed.json` one after the other: hooks, shell line, links, the program. The list it prints before says also what will be left, and where: always the agents' conversations; pairings and settings too, unless `--forget-everything` was said. There is no question. | 0, 1, 64 |
| `nebrio run` | The server itself, in the foreground, until it is told to end: what the service, the launch agent and a container's first process start. Not for people: `nebrio setup` starts it where nothing else does. | 0 ended as told, 1 it couldn't begin (said why) |
| `nebrio service restart` | Ends the running server and starts it from the same program; sessions go on. | 0, 1 |

`nebrio sealed` takes a task in words (at most 20 000 characters, or from standard input with `-`), a folder (default:
the current folder; it must be in a project), folders it may read (`--read`, at most 8; never
write folders: those need a device's yes), and minutes (1–240, default 30; at the end it is stopped). It reaches the
internet only where the person has turned that on for isolated sessions, else its agent's maker alone (§11.19), and never the home network; or less than that (§11.12). How many run at a time: §11.1, §11.20. It prints `cli.sealed.started` and, with `--follow` (the default
when the output is a terminal), its lines (`cli.sealed.line`): each step as one clean line, prefixed `│ ` so it can't
pass for the command's own words (which are prefixed `nebrio: `); what it waits for; a question with its choices
numbered from 1; when its turn is done, the whole of what it said last; how it ended and what the look found, also as the
exit code. `--no-follow` returns at once with its id. The agent inside is told that its task is agreed, that nobody reads
along, and that whatever needs the owner's yes beyond the task stays undone. Its questions also reach paired devices as
any session's do.

#### `cli.doctor`

What `nebrio doctor --json` prints: each check (`id`, `state`, what it found, why it matters, how to mend it) and the
exit code it ends with.

#### `cli.sealed.started`

The first line of `nebrio sealed --json`: the session's id and when it will be stopped.

#### `cli.sealed.line`

Then, for as long as somebody follows, a line for each thing that happens: a `step`, in the agent's own words (300 characters), what it
is `waiting` for, a `question` (answer with `nebrio sealed answer`; one marked `secret` with `-` for the words, which are then read from what is piped in), what it `said` at the end of a turn, and the
last, `ended`, with how, what was found (`SealedLook`) and the exit code.

### 10.8 Smaller things

- **Shell line** (DESIGN.md §9.2): sessions started by the owner typing `claude` or `codex` are
  held by the server, so they are `place: "own_terminal"` and `control: "types"`, and can be written to,
  answered and stopped from devices. Nothing new is on the wire.
- **Agent note** (`isolated_note.set`, §11.3; DESIGN.md §9.7): when not `not_told`, a new, cleared or compacted
  session of Claude Code on this server is told in a short note that it can start sealed sessions with a command.
- **Several server files attached at once**: `files.list` with the app's own picking is enough;
  nothing new on the wire.
- **Time zone**: `ServerFacts.timeZone`, the server's IANA time zone, for every time a schedule shows.
- **Session facts**: `SessionSummary.startedAt`, `agentSeconds` (how long the agent was working, summed),
  `repo` (`RepoFacts`, refreshed at most every 30 s, absent outside a repository or before it was read),
  `startedBy`.

---

## 11. Isolated sessions, accounts, speaking and more

(T-1 to T-21.) Written as §10 is: each heading names the refusals of its own ("Refusals:") beside the general ones. Where a part has a
feature word (§7), its requests are sent only to a server that announces it. A person reads "isolated session"; the wire
says `sealed`.

### 11.1 Several isolated sessions, and the line

It adds to what §10.3 says of sessions started by a command (`nebrio sealed`); sessions started from
a device take no place and are never held back by it; what they can wait for is memory (§11.20).

- **Places.** `ServerSettings.sealedLimit` is how many may run at once. One owner in the server counts and takes a place in
  one step, so two starts at the same moment get two places, or the second is told to try again (exit 75); they never
  share a session, a copy or a container name. Lowering the number ends nothing: `running` may then be above it.
- **The line.** With `--wait`, a start that finds every place taken joins it instead of being refused. The line is on disk,
  so it survives a restart. When a place comes free the first one begins by itself; it is written as `starting` with its
  session's id before anything is started, so a crash between can't start it twice. What was agreed when it joined is
  looked at again then (the switch, the folder, that the computer can): what no longer holds makes it `could_not_start`,
  with why, and the next one takes the place.
- **A device that is removed** takes its own waiting starts with it, those of its schedules too: `could_not_start`, `asker_gone`, "The device that asked for it was removed." What is already `starting` goes on.
- **Shown** in `snapshot.sealedLine` and `sealed_line_changed`: each waiting one under the session that asked for it
  (`startedBy`), with its place. `name` is the task's first words, guarded and shown as somebody's words.
- **Ten minutes before the end** (`sealed.endsAt`) the server tells the session to save its work, in fixed words, and sets
  `sealed.endToldAt`. The app gives one notification for each such moment, under the switch for finished sessions. One
  given ten minutes or less is told at its start, without a notification.
- With `isolated_choices` the notification offers 15 more minutes; the word comes again before the new end (§11.13).
- **What it leaves** (`sealed.leftWork`): for one on a copy, everything not committed is made into one patch (as `git
  apply` reads it, new and binary files too), kept 7 days; `not_kept` says why when it couldn't be. One that worked in the
  folder itself leaves its files there: `in_folder`, nothing is deleted.
- **The agent program's own questions.** Its welcome, whether it may work without asking in there, and trust in the folder are answered for it only as the person answered them in the app
  (§11.15); without their answer none is started. Tips and announcements that change nothing are put off by the agent's own settings (`answeredAlone`, `beforehand`).
  Any other is a `menu` as ever and waits until somebody answers it, as every question does (§6.4). `answersItself` and `after_waiting` are read and never written: nothing is pressed for the person because time went by.
- **Its time stands still while it waits for the person** with an ask or a menu: `sealed.endsAt` is absent then and `sealed.minutesLeft` says how much is left. With the answer it runs on, `endsAt` later by as long as it waited;
  the word ten minutes before the end goes by the new one. Where it only ended its turn with a question in words its work is done, and its time runs on; what the person writes brings it back. A waiting session takes no place: another may begin meanwhile.
- **How it ended.** An ended isolated session has no `stop`: `stop` stands only on a session that can go on. Why it ended is `sealed.overBecause`, and where something broke or it was ended for
  safety (its container gone, its network changed from outside, the look at what it reaches failed) that is `broke`, with the sentence in `state.failure`.
- **Resumed.** Its time begins anew: 30 minutes from now, or its old end where that is later. `moreMinutes` counts anew too, up to 240 in all.
- **Its conversation after `/clear`** stays in the folder made for the first id, which the container keeps; the copy, the patch and the time are those of the one container, and go with the new id.

#### `sealed.limit.set`

Sets how many may run: `up_to` 1, 3, 5 or 10, or `no_limit`, and nothing else. Setting it to
what it is answers `already: true`. `no_limit` needs `sealed_no_limit`; every other is set as it is asked, also from
`no_limit`. A higher number starts the first ones of the line at once.

Refusals: `needs_confirmation` (`no_limit`), `invalid` (another number).

#### `sealed.line.remove`

Takes one out of the line, waiting or `could_not_start`. One taken out already answers `already: true`.
The session or person that waits for it at the computer is told.

Refusals: `gone` (it has begun: it is a session now), `busy` (it is being started at this moment).

#### `sealed_line_changed`

The whole line and how many run, after any change to either.

#### `sealed.patch.open`

A ticket for the kept patch: `GET /v1/view/<ticket>` (§2.4), once, this device. For a patch
it is sent as an attachment (`content-disposition: attachment`, `text/x-patch`) and may be up to 200 MB. The app checks
`sha256` over what came before it offers the file.

Refusals: `gone` (deleted, or there never was one).

### 11.2 What one on a copy did, and bringing it back

`session.start` and a scheduled start take `sealed.onCopy`: the server makes a copy of the
repository the folder is in, at the commit checked out now, and the session works there and can't reach the real folder at
all. What isn't committed in the real folder isn't in the copy, and the start says so. `onCopy` with `writeFolders` is
`invalid`; a folder outside a repository, or without a commit, is `invalid` with `field: "sealed.onCopy"`; a copy over
2 GB (with `isolated_room`: over its size, §11.20) is `too_large`. The confirmation `sealed_start` names the copy. `SessionSummary.sealed.copy` says where it came from
and until when it is kept; with `isolated_kept` (§11.13) `keptUntil` is absent and it is kept until somebody deletes it .

- **The project's list.** A project names what must not be changed in `.nebrio/protected` at the top of its repository:
  one pattern on each line, as in `.gitignore` without `!`; `#` begins a comment; at most 200 lines and 16 KB. The server
  reads it from the real folder when the session is started, before the copy is made, and keeps what it read; nothing the
  session does to any file of that name matters. The list protects itself: `.nebrio/protected` is always on it. One that
  can't be read marks every file.
- **Marks** (`WorkFile.marks`): why a file should be looked at first. `protected`: it is on that list. The rest is by a list of the server's: files that would make the
  person's own tools run something (`runs_by_itself`), that agents obey (`agents_read`), that have more rights
  (`more_rights`) or lead out of the folder (`link_out`). Marked files come first in `files` always.
- **The digest** binds the yes to what was seen. It is a SHA-256 (hex) over lines with "\n" between them: `beganAtCommit`; the commits' ids, from the oldest on;
  then for every file not committed, by path, its path (JSON-quoted), how it changed, its mode and the SHA-256 of its
  contents. `realMark` is the server's own word for how the real folder stood: any change to what `real` says changes it.
- Reading never runs anything a folder names, neither in the copy nor in the real folder (DESIGN §9.1).

#### `sealed.work.read`

Everything a session on a copy changed since it began, and how the real folder stands. Only when it waits or
has ended. `filesTotal: 0` with no `incomplete` is "it changed nothing"; an `incomplete` look is never that, and nothing
can be laid on top from it. Where only the number of files was too great (`too_many_files`) the whole can still come as a branch (§11.17), and the app offers that.

Refusals: `busy` (it is working), `gone` (the copy was deleted), `invalid` (it doesn't work on a copy).

#### `sealed.work.diff`

One file's lines, as `changes.diff` gives them (§10.1), closed files closed: since the copy began, or in one
`commit`.

Refusals: `stale` (the work isn't the one with this `digest` any more), `gone` (the copy was deleted).

#### `sealed.work.bring`

Brings the work into the real folder, always after a yes (`bring_work`) whose `says` names both folders, how
many files change, and every marked file among them.

- `on_top`: the files as the copy has them, laid on the real folder as changes nobody has committed, without those in
  `leaveOut` (the app starts with every marked file left out). Only when the real folder has no changes in the same files.
  All of them or none: if one can't be written, those written are put back.
- `branch`: a new branch at the commit the copy began at, with the session's commits and one more for what wasn't
  committed. Nothing is checked out, so it changes no file the person has open; it is possible when the folder has moved on
  and when the same files changed. A branch takes everything: marked files are named in the question.

Closed files are never brought; they are named in `notBrought`. The request names the `digest` and `realMark` the person
saw. If the real folder is any other way when it is asked, or when the yes comes, the answer is `folder_changed` and
nothing was done: the app reads the work again, says what is different, and the person decides anew. The server runs no
program for it: no hook, filter or signature. Asked again after it was done: with the same request, the remembered answer;
otherwise a new question.

Refusals: `needs_confirmation` (always), `stale` (the work has changed), `folder_changed` (the real folder has moved on or has changes in the same files), `busy` (other work is being brought into this folder), `gone` (the copy was deleted), `invalid` (a branch of that name exists, or can't).

#### `sealed.work.discard`

Throws the copy and its patch away before their time. The yes (`discard_work`) says how many commits and
files weren't brought. One deleted already answers `already: true`.

Refusals: `needs_confirmation` (always), `busy` (the session still runs).

### 11.3 Always isolated

`ServerSettings.isolatedNote` is one of three: `not_told`, `may_offer` (the agent note of §10.8)
and `always`.

With `always`, a sub-agent that an agent of Claude Code calls for becomes an isolated session by itself (feature
`isolated_by_itself`; how: DESIGN §10.30). The agent gets no error and loses no turn; asking again changes nothing. Sub-agents that only
read run as they are, held to reading. When no isolated session can start, or the server doesn't answer, **no sub-agent runs in its
place**: the agent is told why. Never inside an isolated session, whose sub-agents work as ever. Its places are those of §11.1.
For Codex it does nothing, and the app says so beside the switch.

**What apps see.** The session is one like any an agent started: `startedBy` names the asking session, `sealed` has its copy and its end.
New is `sealed.inPlaceOf`: what the agent called it (`askedAs`), the kind of sub-agent it asked for, the sub-agent that asked if it wasn't the main
agent, for whom it runs now (`waits`) and what was handed back (`given`). It is shown **once**, as this session, "in place
of a sub-agent": the small sub-agent that carries its report is in neither `session_activity.helpers` nor `session.board`. In
the chat the `helper` entry stays where the agent asked, with `turnedInto`; a tap opens the isolated session, or, without
`sessionId`, says why there is none.

| `waits.kind` | The app says |
|---|---|
| `asker` | nothing |
| `person` | "It works for you now; the agent that asked has gone on." Only once `given.outcome` is `asks`, or a person wrote to it |
| `nobody` | "Nobody waits for its result. It ends at …", with "Let it go on", which is a message to it, and "Stop" |

**How it stands** (`given.outcome`, `turnedInto.outcome`, `cli.isolated.record`), cut by what the asking agent does next. The server says it from what it knows itself:

| Word | Means | The asking agent |
|---|---|---|
| `finished` | it came to its end by itself. Whether it managed the task is in its own words, which the record names as not checked | reads the report; its changes are on the copy |
| `failed` | it broke: its agent, its container or its door | isn't done; may ask for something else |
| `out_of_time` | its minutes were up | isn't done; may ask for the rest |
| `stopped` | a person stopped it | doesn't start it again unasked |
| `nobody_waited` | nobody followed it any more | isn't done; may ask anew |
| `asks` | it waits for the person | goes on with other work |
| `still_runs` | it runs, or waits for a place | runs `next` |
| `refused` | none could start, and why | tells the person; the same again won't help until that changes |
| `not_started` | the small sub-agent never ran its command | may ask once more |
| `not_known` | the server can't tell how it ended | doesn't count it as done |

Only `finished` may be shown as done, in the app's word for any session that ended by itself. The chat entry's `state` follows it: `succeeded` for `finished` alone; `running` for
`still_runs` and `asks`; `stopped` for `stopped` and `nobody_waited`; `ended_unknown` for `not_known` and any word the server adds later; `failed` for the rest. `given.how` says whether the record stands in place of the small sub-agent's words (`in_place`),
beside other words of its (`beside`: the app says "The sub-agent said something else. This is what happened."), or comes with the agent's next step (`to_come`).

**Work that can't be shut in.** An agent that begins a task with `NOT-ISOLATED(<need>): <why>` makes an ask of the kind `outside` (in
`session_changed`; answered by `ask.answer`, §6.4). `what` is `helper`, `more_work` or `workflow`; `need` is `docker`, `real_folder`, `home_network` or
`sign_in`, and like `reason` it is the agent's claim: the app writes "The agent gives as a reason that it needs Docker.", never "It needs Docker". Above it, in the app's own words:
"Everything else here is isolated; this wouldn't be. With your yes it may do whatever the agent itself may, this one time." The `task` is shown as text, whole; at `whole: false` there is only "No", and "Look at it at the computer".
Never announced as harmless, never grouped with others, no standing answer. Not answered at the devices, it stays open at the terminal; where nobody
is there to ask, nothing runs. A `need` or `what` the app doesn't know is shown with `short`.

#### `isolated_note.set`

Sets it. `may_offer` is said only by a paired device. `always` needs `isolated_always` and only a paired device can say it: the command line can only take
it away (`nebrio sealed note may-offer|not-told`). It counts for sessions that begin after it.

`workflows` (only beside `always`, else `invalid`) says what an agent's own workflows do, whose agents can't be turned one by one: `ask` (each workflow is one question to
the person; so at first) or `off` (agents have none). Left out, it stays as it is, as long as `always` does: it goes with `always` and begins again at `ask` the next time. A device that changes `workflows` alone doesn't become the one that said `always` (SAFETY TS-6). From `ask` to `off` needs no yes, as it only takes away; back to `ask` does.
`ServerSettings.isolatedWorkflows` has it, only while `always` is on.

The confirmation `isolated_always` says in plain words what happens by itself, that nothing runs instead when the server is gone, and, as its
`warning`, **what it can't catch**: an agent that does the work itself, the agents of a workflow, skills that start agents of their own, a Claude Code started with switches that leave settings out.
The app shows the same words beside the switch for as long as it is on, not only when it is turned on. `command` is what is written into the person's settings of Claude Code.

Refusals: `needs_confirmation` (`always`), `feature_off` (starting by command is off), `machine_cannot` (no isolated sessions on this computer; a Claude Code older than 2.1.295, which can't hold a sub-agent back when the server is gone; or the person's settings file of Claude Code can't take
the gate: it is a link, can't be read as settings, can't be written, or changed while this was asked). The file is looked at first, before any yes is asked for, and `says` names it and what to do.

### 11.4 What hangs under a session, and the board

What lists show under a card needs nothing new: running sub-agents are in `session_activity`, isolated sessions are sessions
whose `startedBy` names their parent, waiting ones are in the line. The app draws only those still at work, in question or
waiting; a finished one hangs under nothing and is counted nowhere (DESIGN §10.4). New is only that a session whose own turn
is over while isolated sessions it started still work is `under_way`, `because: "isolated"`; with
sub-agents alone still at work it is `helpers`, with both, or anything else, `set_going` (§11.18).

#### `session.board`

Every sub-agent and isolated session of one session, with what each did last, how long and how much it used.
At work first, then waiting, then ended, newest first. `use` and its `microUsd` are absent when not known. The app asks
again when `session_activity` or `session_changed` came for one of them, at most every 3 s while the page is open.

Refusals: `gone` (the session is no longer there).

### 11.5 Several accounts

For Claude Code and for Codex, each on each server. An account is **a configuration folder of the agent's own**
(`CLAUDE_CONFIG_DIR`, `CODEX_HOME`) that the agent signed in to by its own flow. The server makes the folder, names it, starts the agent
with it and asks the agent whose it is. It never opens what the agent keeps there to sign in with; nothing is copied from one to another, compared or put
back; and no message has a place for any of it.

- **The usual folder** (`~/.claude`, `~/.codex`) is the first account, `usual: true`. It is always there, in use until the person chooses
  another, and can be renamed but not removed: signing out of it is `agent.sign_out`.
- **Adding one** makes a folder, puts into it what the person chose to share, and starts the agent's own sign-in there, in a terminal
  the person sees. `page` is the address the agent itself prints, to be opened on this device; everything else happens between the person, the
  agent and its maker.
- **Whose it is** (`whose`, `plan`, `endsAt`) is what the agent answers to its own documented question (`claude auth status`; Codex's
  `account/read`), the address half covered, kept in memory. One that can't be asked is `not_known`, never signed out.
- **What it shares** is chosen when it is added and said ever after (`shares`). `follows`: the standing instructions and the skills (sub-agents, commands and output
  styles with them) are read from the usual folder, and are changed there only. `copied_once`: MCP servers and settings are put in before the agent first runs,
  and are that folder's own from then on, so no two programs write one file. `leftOut` names what wasn't taken: whatever carries a key, a command that
  makes one, a hook, a mode that never asks; and an MCP server's sign-in, which is made anew there. The person's "never" rules
  hold with every account, shared or not. Plugins aren't shared.
- **Which one is in use** says one thing: the folder **new** sessions start with. Running ones stay where they are until they are restarted,
  and the yes says how many. `SessionSummary.account` says which one each has.
- **Going on with another.** A session restarted or resumed goes on with its own account, unless `accountId` names another. The app asks which, when
  they differ, with the one in use chosen beforehand; the server by itself always means its own. With another, the agent reads the whole conversation
  there and goes on as a new session (`sessionId` in the answer, `continuedAs.how: "moved_account"`), after a yes (`other_account`); the old one stays as it was, where it was. The agent
  does that itself, by its own way of going on from a conversation; where it can't, the server says so and hands over as `session.move_agent` does.
- **No way round a limit**. The server never changes the account by itself: not at a limit, not when a sign-in has ended, not for a
  schedule. A session that stands at its account's limit can't go on with another (`forbidden`), its going on waits for its own, and
  nothing that speaks of a limit, neither message, notification nor page, names accounts.
- **Conversations** of every account are in the same lists, searched and read alike; also those of one removed.
- **Isolated sessions** have a sign-in of their own, `isolated`: not an account anybody can use elsewhere, and none of the accounts is used in them
  (§11.13).
- **Providers** (an API key of the person's own) are beside this (§6.8). With `runs_on` both are one list to the person (§11.21): while something with a key is what new sessions start on, `inUse` still says which subscription is meant wherever one is
  meant without a name, and `accounts.use` makes new sessions start on a subscription again.

#### `accounts_changed`

Every agent's accounts, how each stands, which is in use and the sign-in under way, after any change, one made at the computer too. Also
`snapshot.accounts`. Every device sees the sign-in's steps, and can open its terminal (§8, `signin=<attemptId>`). What that shows and what is
typed there is kept nowhere, not even as lines to scroll back to, and never logged. It ends (`terminal.ended`, `session_ended`) with the agent's program.

#### `accounts.add`

Makes a folder under `name` (1 to 36 characters on one line, unlike the others') with `shares`, and starts the agent's sign-in in it. The
answer names both. If the sign-in isn't finished the account stays, signed out; it can be signed in to later or removed.

Refusals: `invalid` (the name is taken), `too_large` (ten are there; `size` is how many there are, not how many there would be), `busy` (the agent is being signed in to), `machine_cannot` (`canAdd` says why).

#### `accounts.signin`

Starts the agent's own sign-in in an account's folder, or (`where` `isolated`) in the isolated sessions' own. The same request while that one runs
answers its `attemptId`. One already signed in needs a yes (`replace_account`); the isolated one always needs one (`isolated_signin`), whose
`warning` says that what runs inside can use the sign-in.

Refusals: `needs_confirmation` (as above), `gone` (removed), `busy` (another sign-in of this agent runs), `machine_cannot` (no container program, for the isolated one).

#### `accounts.signin.stop`

Ends it. Harmless if it is over (`already: true`).

Refusals: none of its own.

#### `accounts.use`

Makes one the account new sessions start with. Always after a yes (`use_account`) that says how many run with others and that they stay
there. The agent is asked first whether it is signed in there. `running` is that number at the moment it was done; the one in use already
answers `already: true` without asking. `basedOn` is the `revision` the person saw.

Refusals: `needs_confirmation` (always), `gone` (removed), `stale` (the accounts have changed), `invalid` (not signed in), `machine_cannot` (managed, or set outside).

#### `accounts.rename`

Gives one another name; the usual one too. The folder stays where it is.

Refusals: `gone` (removed), `invalid` (the name is taken).

#### `accounts.set_main`

Makes it the main one: first in the list, and where `nebrio accounts use` without a name goes. It changes nothing about what is in use.

Refusals: `gone` (removed).

#### `accounts.remove`

After a yes (`remove_account`): the agent signs out there by its own command, and the account leaves the list. The account itself stays at
its maker's, and the folder stays on the server, since its conversations are in it; `nebrio accounts` says where. If the agent couldn't
sign out, nothing is changed. The main one gone, the usual one is main. One removed already answers `already: true`.

Refusals: `needs_confirmation` (always), `busy` (in use, or sessions run with it), `forbidden` (the usual folder), `server_broke` (the agent didn't sign out).

### 11.6 Speaking to the server

Whether a server listens is `snapshot.speech`; what a device uses is chosen on the device (DESIGN §10.6).
The server uses a recogniser already on the computer when one answers at `127.0.0.1:10300` in the Wyoming protocol, and
otherwise its own, once fetched. `languages` says what it knows: when the phone's language isn't among them the app says so
and offers the phone's own listener.

**The channel.** `GET /v1/take?pass=<pass>` upgraded to a WebSocket, by the device the
pass was made for; one take, then it closes. The app sends `speech.start` and at once the sound as it comes: binary
messages of 16-bit little-endian samples, one channel, 16,000 a second, each at most one second (32,000 bytes), usually a
tenth. It doesn't wait for `speech.ready`; the server holds what comes while its recogniser loads. `speech.words` comes
several times a second. After `speech.stop` comes one `speech.done` or `speech.failed`, and the server closes.

**What the app does with it.** `heard` and `guess` are shown, one after the other, where the cursor stood when listening began, or at the end of the box if it wasn't moved; words that were selected are replaced. A space is set before and after
where a word would otherwise touch another. `speech.done` takes the place of both. Dropping the take takes out only what this take brought and puts the selected words back; files stay as they are.
Speaking is begun by **holding Send**, on an empty box always; with words or files in it holding goes on speaking or sets the message for later, as the device is set (speaking until the person changes it). Nothing of it is on the wire (DESIGN §10.6). Nothing is sent by itself: the person edits and sends (`dictated: true`). No `speech.ready` in 3 s, a
`speech.failed`, or the channel lost: the phone's own listener takes over, what was heard and guessed so far stays, and the app
says who listens now. Without the phone's listener, it says that listening stopped and keeps the words.

Sound and words are in memory only, on both sides, and dropped when the channel closes; logs say when, how long and how
fast, never what.

#### `speech_changed`

Whether the server can listen, after it changed; while fetching, at most once a second.

#### `speech.check`

Looks again now for a recogniser on the computer, and at the server's own.

Refusals: none of its own.

#### `speech.fetch`

Fetches the server's own recogniser. `bytes` is the size the person was shown. Progress comes in
`speech_changed`. Each file is checked against the size and SHA-256 the server's release carries before anything uses it;
one that differs is deleted (`failed`, `wrong_file`). `SpeechStatus.credit` says who made it and under which licence; the app shows it whole beside the offer and beside the word that takes it away. Asked while it is being fetched, or when it is in place, it answers
`already: true`.

Refusals: `machine_cannot` (too small a computer, or a kind it isn't made for), `stale` (it is another size now).

#### `speech.fetch.stop`

Stops fetching and deletes what came. Not fetching answers `already: true`.

Refusals: none of its own.

#### `speech.remove`

Takes the server's own recogniser off the computer. None there answers `already: true`. One that was found on
the computer isn't the server's and is never touched.

Refusals: `busy` (somebody is speaking to it).

#### `speech.pass`

A pass for one channel: 30 s, once, this device. Asking for it also starts the recogniser, so the app asks when
a message box is opened for writing on a device whose choice is the server, and again on the press if the pass has lapsed:
loading takes 2 to 3 s, and is then usually over before the first word.

Refusals: `feature_off` (this server can't listen now), `busy` (four are speaking already).

#### `speech.start`

App. The first frame. `takeId` is made by the app; `language` is the phone's, as a hint.

#### `speech.stop`

App. No more sound: `keep: true` asks for the finished text, `keep: false` drops the take, and nothing more
comes.

#### `speech.ready`

Server. The recogniser is there and takes the sound; what came before is not lost.

#### `speech.words`

Server. Everything said since the take began, in two parts, and each frame replaces the one before. `heard` is what the recogniser
has gone over carefully: from here on only the finished text words it differently. `guess` follows it: what was said in the last seconds, read
in haste, so the next frame may say it otherwise. Neither goes into a message by itself; the finished text does. `n` is the frame's number, from 1:
one that comes late, with a number already passed, is dropped.

#### `speech.done`

Server. The finished text, listened to again in stretches of 15 s and more. Empty when nothing was said.

#### `speech.failed`

Server. It can't go on, and why. The words already shown stay in the box.

### 11.7 The newest model



- `SessionSummary.modelFrom` says whether a session runs on the agent's `standard` model or on one chosen `by_hand`, from
  the start's own choice and what the agent's record keeps of later ones. Absent: it can't be told.
- With the switch on, `session.restart` starts a `standard` session with the model that is standard now and answers
  `modelNow` when that is another one. `by_hand` and not known never move. Restarts the server makes by itself count as
  restarts; a session that only goes on (`session.pick_up`) keeps its model.
- **New sessions** start at the server's standard model and effort whatever was chosen last. `models.list` `usual`
  names the model that is today, and `usualEffort` the effort; the app sends neither unless the person picks one.
- **Models newer than the server knows** (`contextFrom: "family"`): `contextTokens` is their family's, and there is no
  `price`; what a session on one cost is then not known (`costUnsaid: "no_price"`), never a guess. `priceAbove` is a second
  price from a number of tokens in.

### 11.8 Allowing what was blocked, after a turn

Feature: `after_turn_prompts`. Claude Code may open a prompt after a turn to allow what its own judgement or the network
rule blocked. The session then `asks_you` by `menu`, with a menu of kind `allow_blocked`: `what` was blocked, whole, by
what, and the `choices` this showing takes. `menu.choose` answers it with the press `allow` and its `digest`:
`always`, `leave`, `once`, or `this_session`, which closes the prompt and allows nothing. The person is offered to allow it once or from now on, or to leave it; `choices` holds only what this version of the
agent has a key for. Where it has none for a single time (as far as is known today), `once` isn't among them and the narrowest is
`this_session`: its button then says "Approve for this session", never "once". A press whose `showingId` or `digest` isn't the open one is refused `menu_changed`
and nothing is pressed.

It is answered in the opened app only, never from a notification or the widget, which offer "Open"; `always` is a rule that
stays, so the app makes sure of the owner first, as for an ask's standing rule. A server that can't read the prompt sends an
`unreadable` menu, as ever: "open the terminal".

### 11.9 A terminal the app draws itself

`terminal.screen` carries `modes`, what the program in it has switched on (whether it takes a
paste as one piece, the mouse and how it is written, which cursor keys, the other screen, the cursor), since a whole screen
alone doesn't say; later changes come in `terminal.output` as the terminal writes them. A session's terminal can be opened with
`earlier`, and the first screen then has up to that many earlier lines in `before` (none while the other screen is up), so the app can
scroll and find in them. Before several lines are pasted into a program that doesn't take a paste as one piece, or when
that isn't known, the app asks, with the number of lines and the first one.

### 11.10 The server's own commands

As §10.7; `nb` is the same program under a short name: alone it lists the agent sessions held for the owner's shell, with
one's id or name it puts it on this screen, and with anything else it is `nebrio`. The command's own lines begin
`nebrio: `.

| Command | Does | Exit codes |
|---|---|---|
| `nebrio sealed <task> … [--wait] [--copy]` | As in §10.7, with several at once (§11.1). `--copy` works on a copy (§11.2). `--wait` joins the line when every place is taken and follows it from there; its id follows, stops and takes it out of the line. | as in §10.7; 75 every place taken (without `--wait`), the line full, or try again |
| `nebrio sealed <task> … [--no-internet] [--clean]` | Starts one that reaches less (§11.12); either, both or neither. `--clean=project-too` leaves the project's own instructions out as well. What holds is in the first line it prints and in `status`. | as in §10.7; 69 also `internet_off`; 71 `not_shut`; 64 a word it doesn't know |
| `nebrio sealed <task> … [--preset <name>] [--reach <list>]… [--site <name>]… [--finish <minutes>\|never] [--browser] [--tools <names>]` | The choices of §11.13. `--reach` and `--site` hold it to these places. What is said beside a preset only takes away from it. Refused by the server, whatever this command checked first. | as in §10.7; 69 also `not_yours_to_choose` |
| `nebrio sealed more <id> [<minutes>]` | More time, 15 when not said: by the session that started it, or in the owner's own shell. Prints `cli.sealed.started` with the new end. | 0, 1 it has ended, 69 no more than this, 77 not its starter |
| `nebrio sealed choices [--json]` | What may be chosen here (`cli.sealed.choices`): to an agent only what agents may use. | 0, 70 |
| `nebrio sealed preset list\|show\|set\|remove`, `nebrio sealed places list\|show\|add\|remove` | The person's presets and lists. Changing one: only in the owner's own shell, with a yes typed there; never the home network and never for agents to use, which are a device's to give. Every device is told. | 0, 1, 64, 77 |
| `nebrio sealed internet [on\|off]` | Says whether isolated sessions may reach the internet, and turns it on or off (§11.19). `off` asks nothing and names those running that have it. `on` only in the owner's own shell, with a yes typed there. Every device is told. | 0, 1, 64, 77 |
| `nebrio sealed <task> … [--internet] [--disk <GB>] [--no-wait]` | `--internet` asks for the whole internet; without a word about it, the start has what there is: the internet where it is on, else none, and the first line says which. `--disk`: at most so much for this one (`none`: no limit); an agent only less than the setting. A start for which memory is short waits by itself, with or without `--wait`; `--no-wait` has it refused instead. | as in §10.7; 69 also `internet_off`, `not_yours_to_choose`; 75 `no_memory`, `no_room` |
| `nebrio sealed room [disk <GB>\|none] [memory <GB>\|none] [--json]` | The two sizes, what is free, and whether one more could start now (`cli.sealed.room`); with a size, sets it, only in the owner's own shell. | 0, 1, 64, 77 |
| `nebrio sealed more-room <id> <GB>\|none` | Lets one write more; one that was stopped for it is then resumed with `nebrio sealed tell`. Only in the owner's own shell. | 0, 1, 64, 77 |
| `nebrio sealed left [<id>] [--yes] [--json]` | What the look at the end couldn't move, read or put right (`cli.sealed.left`); with an id, the word that it is dealt with (§6.5 `sealed.put_back`). | 0, 1, 64, 77 from an agent |
| `nebrio sealed line` | The line, with places. `nebrio sealed line remove <id>` takes one out: only what the same session put there, or anything when typed in the owner's own shell. | 0, 1, 77 |
| `nebrio sealed limit [1\|3\|5\|10]` | Says how many may run; sets a **lower** number. A higher one, or none, is a device's to give. | 0, 69 |
| `nebrio sealed note may-offer\|not-told` | Takes `always` away (§11.3), with the server running or not: the gate comes out of the person's settings with it. | 0, 69 |
| `nebrio isolated run --ticket <ticket> [--json]` | For the small sub-agent of §11.3, which has the ticket from the server: starts the isolated session the ticket stands for, or joins the line, and follows it. Returns by itself after 150 s, or as soon as it is over. The same sub-agent running it again follows what there is and starts nothing. The task isn't in it and can't be given. | 0 whenever it could say how it stands (also failed, refused, asks); 75 `ticket_lapsed`; 77 `not_your_ticket`; 70 the server isn't there |
| `nebrio isolated watch <id> [--json]` | Follows it again, for the same sub-agent: returns after 150 s, or as soon as it is over, or as it asks for longer than 15 minutes. Ends when the process that started it is gone. | 0, 70, 77 |
| `nebrio isolated report <id> [--json]` | The whole record, with the session's last words uncut, up to 100,000 characters (the app has the conversation whole): to the session that asked, its small sub-agent, or in the owner's own shell. For 7 days after its end. | 0, 1 there is none (any more), 70, 77 |
| `nebrio work begin\|say\|end` | For scripts: announces a piece of work under the session it is called from, says how far it is and how it ended (§11.18). | 0, 64, 70, 75, 77 |
| `nebrio accounts [--agent <agent>] [--json]` | The accounts, the main one and the one in use marked, how each stands, where its folder is, and the isolated sessions' sign-in (`cli.accounts`). | 0 |
| `nebrio accounts add <name> [--share instructions,skills,tool-servers,settings\|none]` | One more account: the agent signs in to it here in the terminal, as it always does. What it shares with the first is asked part by part, unless `--share` says it. | 0, 1, 64, 77 |
| `nebrio accounts sign-in [<name>\|--isolated]` | The agent's own sign-in in this terminal, for an account or for the isolated sessions (that one after a yes typed there). It needs a terminal; `--yes` doesn't stand for the person. | 0, 1, 64, 77 |
| `nebrio accounts use [<name>]`, `rename <name> <new>`, `main <name>`, `remove <name>` | As §11.5. `use` and `remove` ask first, saying how many sessions run; without a terminal they need `--yes`. All changes are refused inside an agent's session (77). | 0, 1, 64, 77 |
| `nebrio accounts add <name> --as <what>` | What Claude Code runs on, other than a subscription (§11.21): `anthropic`, `openrouter`, `address`, or a service by its id (`nebrio accounts services` lists them). `--address <address>`, `--model <name>`, `--small-model <name>`. The key is asked for here and not shown while it is typed, or read with `--key-from-stdin`; never an argument, which every user of the computer could read. It is tried first, and what was found is said. | 0, 1, 64, 70, 77 |
| `nebrio accounts try <name>`, `change <name> …`, `services` | Tries the key that is kept; changes the address, the models or, with `--key`, the key; the services this server knows, with who sees what is written and who is paid. | 0, 1, 64, 70, 77 |
| `nebrio accounts move <session> <name>` | As `session.move_to`: says first what goes along, who hears it and who is paid. Without a terminal it needs `--yes`. | 0, 1, 64, 70, 77 |
| `nebrio sealed <task> … [--on <name>]` | One that runs on this entry instead of the isolated sessions' own sign-in (§11.21). Only in the owner's own shell: an agent doesn't choose what costs. | as in §10.7; 69 also `not_yours_to_choose` |
| `nebrio setup --beside` | A server next to a Nebrio that stays for now, to try this one: the older one, or another of this program. It has a state folder, a program folder, a service and a row of ports of its own, each called by the usual name with `-beside` behind it (STORAGE §2.1), and the command `nebrio-beside`, which is `nebrio` with `--beside` said beforehand. The other one isn't stopped, asked, opened or changed, and there is no question about it. Claude Code's settings and the shell's start files have room for one Nebrio, so they stay the other's: `hooks on` and `shell on` are refused (1), and only sessions started from a device ask through it. Not together with `--state` or `--leave-older-sessions` (64). `--look` as below. Every other command takes `--beside` too; `nebrio uninstall --beside` ends the trial. (SAFETY TS-33) | 0, 1, 64 |
| `nebrio setup` on a computer with the older Nebrio | Says what is there and what isn't read, with what to write down, names sessions open in its terminals and waits for a yes, then takes its place (DESIGN §10.11). Ports: as below, never one the older program used; the person is told that a firewall's rule for the older one's can go. `--look` only says it and changes nothing, also when the program is run from a folder that isn't its place, as the installer does before it puts anything in its place. `--yes` doesn't cover open sessions: that is `--leave-older-sessions`. | 0, 1, 64 |

**Which ports.** A server has three in a row: for apps, for web links, and on loopback for the agents' hooks. Each user of a computer has a server of their own, with its own state, keys and pairings, so each needs a row of their own. At its first run `nebrio setup` takes the first row of which all three are free: 6327 to 6329, else 6330 to 6332, and so on, ten rows, up to 6356. It
writes the row down (STORAGE §2.8 `program.json`), prints it, and names exactly those two of it that a firewall has to let through. From then on the row stays: pairings, firewall and hooks rest on it, so neither the server nor another `setup` ever changes it unasked. `--port <first>` sets another, also
later; the hooks are written anew with it, and paired devices hear of the new address while they are connected (`server_changed`, §3.3), else they have to be paired again, which is said before. If none of the ten rows is free, it stops and names `--port`. If a port of the row is taken when the server starts, everything
that doesn't need that port runs, `nebrio doctor` names who holds it, as far as the system says, and it is tried again. A server never calls or answers on a port of another user's (SAFETY TS-147).

#### `cli.sealed.queued`

What `nebrio sealed --wait --json` prints first when it joined the line: its id there, its place, how many run
and how many may. `for`, when there, says that it is something else than a place it waits for. While it waits, `cli.sealed.line` says `waiting` with `for`: `memory`, `place`, `room` (on the disk) or `internet` (§11.19); `own_question` is said while a question
of the agent program's own is open.

#### `cli.sealed.choices`

Feature: `isolated_choices`. What `nebrio sealed choices --json` prints: the presets and lists whoever asks may use in this folder, with
every name on them, the most minutes, and whether only starts without internet are allowed. Presets and lists an agent may not
use aren't named to it, nor how many there are.

#### `cli.isolated.record`

Feature: `isolated_by_itself`. What `nebrio isolated run`, `watch` and `report` print with `--json`, as one line; without it they print `says`. `outcome` is a word of §11.3. `over: true`:
nothing more is to be run, and `says` is the record, to be handed back as it is. `over: false`: it still runs, and `next` is the one command to run
now. `says` begins with Nebrio's own line; the session's words in it stand behind `│ `, each line of them, with characters that hide or turn text made visible, and a line of theirs never stands without that mark.
There is no command by which an agent answers a question from inside: that is the person's. `nebrio sealed tell` and `answer` are refused (77) for a session in place of a sub-agent, but in the owner's own shell.

#### `cli.refused`

What any command with `--json` prints instead when it refuses: why, a sentence with what can be done, and the
exit code it ends with.

#### `cli.accounts`

What `nebrio accounts --json` prints: exactly what a device sees, and no more; `runsOn` as in `snapshot`. Whose an account is, is asked of the agent, never read from its files.

#### `cli.install.found`

What the installer found and would do, printed by `--look --json` before anything is changed, and by every run into its log: the system and whether it fits, what is missing and how it comes, whether Nebrio is there and in which version, whether the older program is, what needs
administrator rights and why, and what it will put where. What comes by a command that needs those rights stands in `missing` and in `needsAdmin`, with the same command. The open
sessions of an older Nebrio aren't in it: they are asked about once the program is fetched and can look (`cli.setup.older`). DESIGN §11.4.

#### `release.manifest`

The file `nebrio-release.json` of every release: the version, the version code, every file with its size and SHA-256, what an optional package that failed is, and what isn't signed. DESIGN §11.2.

#### `cli.setup.older`

What `nebrio setup --look --json` prints about an older Nebrio on this computer: what is there, what would be
taken out and from where, what isn't read, and the sessions open in its terminals. `openSessionsUnknown` says they couldn't
be listed, which is never "none".

### 11.11 All servers together

Nothing new is on the wire. The list, the past ones and the page of what waits are put together by the app from every
paired server's own `snapshot`, `history.page`, `schedules` and `sealedLine`, each row with its server. A server that
doesn't answer is named above the rest with when it last did, and never delays them; one without a feature is named as
lacking it (DESIGN §10.10). A row that hangs under another does so here as in its server's own list: `startedBy` names a session of the same server, and
showing more than one server never makes it a row of its own.

### 11.12 How much an isolated session may reach

Feature: `sealed_less`. Two choices for one start, apart from each other, that only ever take away. There is no new message:
they are in the starts there are.

- **How it is said.** `sealed.network` is `"less"`, and `sealed.less` says what is left: `network` (`maker_only` is "no
  internet"; `internet_only` and `home_network` are as ever, for a start that is only clean) and `clean` (`no`,
  `own_left_out`, `project_left_out_too`). An ordinary start is said without `less`. `"less"` without `less`,
  `less` beside another `network`, one that takes nothing away, and a field in `less` that the server doesn't know are
  `invalid`, `field: "sealed.less"`: a start is said in one way, and what isn't understood isn't passed over.
- **No internet** (`maker_only`): it reaches the agent's own maker for the model's answers, through the server, and nothing
  else: no page, no download, no package, no name lookup, no other computer, nothing else on this one. What the maker would
  search, read or run for it is refused too. It can't have another provider: `providerId` other than `subscription` is
  `forbidden`. How, and what can't be made sure of: DESIGN §10.13.
- **Clean start**: without the person's standing instructions, skills, sub-agents of their own, hooks, plugins, memory and
  connected tools. What the folder brings stays, its approved MCP servers too, unless `project_left_out_too`. The person's
  "never" rules hold in every isolated session: they only take away.
- **Checked before the first word.** The agent is started only after the server has made sure that the internet is shut. If
  it can't, or can't within its time, everything made for the session is taken away again and the answer is `not_shut`. It
  is never started with more than was asked for.
- **For good.** The choice belongs to the session: restarting, picking up, clearing, going back and a server that starts anew
  keep it, and no request changes it. `session.move_agent` is `forbidden` for any that reaches
  less, `session.move_provider` for one without internet.
  A prompt to allow what was blocked (§11.8) offers only `leave` there. If its network is changed from outside while it runs, it is ended at once, `failed`, saying so.
- **Who chooses.** The person, in the app's form (off at first, not remembered from the last start), for a schedule, or at the
  computer; an agent, by a word on the command (§11.10). With `ServerSettings.agentsNoInternet` on, a start by an agent
  that doesn't say `--no-internet` is refused (`cli.refused` `internet_off`), so that it knows, and nothing is started. A start counts as
  an agent's unless it is known to come from a device, a schedule or the owner's own shell. The switch changes nothing for
  sessions that run.
- **With "always"** (§11.3) and the switch on, a computer where the internet can't be made sure to be shut counts as one where no
  isolated session could start: the record says `refused` and why, and no sub-agent runs in its place. With the switch on, a session in place of a
  sub-agent is started without internet by itself, and the record says that it had none.
- **No end by time** (`minutes` absent) is so for a start in the line too (`SealedWaiting`): only a person can have asked for it.
- **In the line** (`SealedWaiting.less`) the choice waits with the start. At its turn it is looked at like the rest: one an
  agent put there with the internet, when the switch is on by then, is `could_not_start` `internet_off`; it isn't quietly given
  less, and `not_shut` isn't quietly given more.
- **What it tried** (`sealed.tried`, `cli.sealed.line` `ended` `tried`): how often it tried to reach what it couldn't, and the names it
  tried most, or that it asked the maker for the web (`makers_web`). It is what was seen: a program that uses a bare address
  isn't counted, so the app says "at least". The names are the session's words, never links.
- **Shown** on the card, the session's page, the board (`BoardRow` `isolated` and `waiting`), the line and by the command, in
  the app's own words: "no internet", "clean start", "clean start without the project's instructions". A word an app doesn't
  know in `less` is shown as "reaches less than usual".
- **Every isolated session gives way** to what else the computer does, with or without these choices; nothing is said of it.

### 11.13 Isolated sessions that are easier to live with

Four features, each announced only when all of it works on this computer: `isolated_choices` (finishing, more time, places, what was
reached, presets), `isolated_push`, `isolated_kept` (old copies, packages) and `isolated_browser`. How each is done and what
can't be held: DESIGN §10.15 to §10.19.

- **Where the sign-in is** (`sealed.signIn`, also in `cli.sealed.started`). `box`: a subscription has one for each agent, which all isolated sessions use and nobody else does. The person signed in
  there once (`accounts.signin`, `where` `isolated`), the agent keeps it fresh, and the server never opens it. Each session has a folder of the agent's own to itself; **only the one file with
  that sign-in is shared by all**. What runs inside can use it, read it and spoil it for all, and the person is told so before they start one: in the yes for the sign-in and in the `warning` of every
  `sealed_start`. `key_outside`: with an API key of the person's own (a provider), which the server puts on outside; nothing inside can read it. An app that doesn't know the word says
  that what runs inside may be able to use the sign-in; so it does where `signIn` is missing. A start with nobody signed in there is `machine_cannot`, before anything is made.
- **What a project says about it doesn't count.** Where the agent goes with its sign-in, and how it signs in, is said by the server at every start. Settings of the project that say otherwise are held off, and `sealed.heldOff` names them on the card and the yes before the start does too; nothing is asked. A sign-in for the
  maker that is on its way to somebody else in the clear is cut, `why: "sign_in_elsewhere"` in what was reached (SAFETY TS-149).
- **The door passes or refuses**, however far the session reaches. It changes nothing of what the agent and its maker say to each other: it lets it through byte for
  byte, or the whole request is refused in Nebrio's own words. It passes what it doesn't know and refuses what reaches out. It adds nothing but an API key of the person's own. DESIGN §10.22.
- **Signing in and renewing** go to the maker through the door unopened, one session at a time; another is refused for that moment and asks again by itself.
- **Reach, the third choice.** for `less.network` `places`. Which ones stands in `less.places`: whole lists of the person's (`lists`), and single ones by
  themselves (`names`: `example.org`, or `example.org:8443`; 443 when not said). The agent's maker is always reached and never named.
  A name is a whole one, in lower case, letters beyond ASCII written as `xn--`. Never a number, a name of one word or of the home
  network. `*.example.org` may stand only on a list, and means all that end in `.example.org`, not that name itself.
- **Fixed at the start.** The lists are read once, when the session is made; `sealed.mayReach` says every name it got. Changing a list changes later
  starts only. While it runs nothing changes its reach (§11.12): `session.move_agent` is `forbidden` for one held to places or with fewer tools, `session.move_provider` for one held to places. A start that waits, or a schedule, gets the lists as they are at its turn, but only names the yes for it covered:
  a name put on since is left out until the start is agreed anew; a list or preset gone, or taken from agents, is
  `could_not_start` `choice_gone`.
- **Fewer tools.** `less.tools` names which of the person's connected tools it gets; empty is none. With a list of places a tool
  reaches what the session reaches.
- **Where it is said.** All that takes reach away stands inside `less`: a server refuses a word or field there that it doesn't know, and an app
  shows one it doesn't know as "reaches less than usual". `minutes`, `finish`, `browser` and `presetId` stand
  beside it, since a server that passed them over would give no more reach. An app sends none of them without the feature.
- **Finished by itself** (`finish`; ten minutes when not said). Its time begins when it has said its last word and nothing is open or
  under way: no turn, message waiting, question, and nothing it waits for (§11.18; here a command whose state can't be told counts too). `finishesAt` says when; a message to it, or
  anything that begins again, takes that away. It then ends with `overBecause: "finished"`, the line `ended` says `finished` with the exit code of
  a done one, and it can be resumed like any other. `time_up` stays what it was. `endsAt` holds whatever `finish` says.
- **What it reached** (`sealed.reached`), for every isolated session: places, how often, bytes sent and received, what was refused and why.
  Never an address within a site, never contents. The unusual come first; within these, and within the rest, by how much was sent, the most first: `much_sent` (over 10 MB, and more than it
  received), `never_before` (no session in this project went there, and it is on no list), `often_refused` (ten times), `odd_name` (letters that
  pass for others, or a known name inside a longer one), `by_address`. `complete: false` is shown as "at least". `tried` goes on being sent for sessions without internet.
- **Presets.** A preset only fills in the form: what holds is what the start itself says, and the server judges that. `presetId` is for
  the name on the page. An agent names one on the command; the server fills it in and takes away what the agent said beside it.
  A project can hold none: nothing in a folder is read as one.
- **The browser** (`browser`, feature `isolated_browser`): inside the container, new for each session. Its pictures are files of the
  copy under `nebrio-pictures/`, seen and brought as the rest of the work (§11.2), marked `picture_taken` and left out at first.
- **The form** shows three things: the preset, how long, and what it may reach (all of the internet, a list, none). The rest is under "More".

**Whose choice it is.** The server decides by who asks (§11.12: an agent, unless known to come from a device, a schedule or the owner's
own shell); the command decides nothing. Making anything stricter asks nothing, from anybody who may change it at all.

| What makes it wider | An agent, by the command | The owner's own shell | A paired device |
|---|---|---|---|
| A list with `agentsMay`, or fewer places | yes | yes | yes |
| A list without `agentsMay`; a name on no list (`sealed_places`) | no: `not_yours_to_choose` | with a typed yes | with a yes |
| `home_network` | no | no | with a yes, each start; never through a list or a preset for agents |
| The internet as a whole | unless `agentsNoInternet`, which also shuts every list and preset with places: `internet_off` | yes | with a yes |
| A preset with `agentsMay` | yes, and less than it gives; its read folders and tools come with it | yes | yes |
| Making or changing a preset or list | no | with a typed yes | yes |
| Letting agents use one (`agentsMay`), or widening one they may use | no | no | with `isolated_wider` |
| Minutes at the start | to `agentsMostMinutes` | to 240 | to 240, or no end |
| Raising `agentsMostMinutes` | no | no | with `isolated_wider` |
| `sealed.more_time` | its own sessions, to `agentsMostMinutes` in all | to 240 in all | to 240 in all |
| `finish` later or never; `browser` | yes, but not beyond a preset it names: neither reaches further nor lasts longer | yes | yes |
| `agentsNoInternet` off | no | no | yes |
| `isolatedInternet` on, without which every row above that reaches further gives nothing (§11.19) | no | with a typed yes | with `isolated_internet_on` |
| More disk than the setting for one start or one session (§11.20) | no: `not_yours_to_choose` | yes | yes |
| Either size for all (§11.20) | no | yes | yes |
| Pushing (`sealed.work.push`) | no | no | with a yes, by the owner's own hand (`OwnerAskedBy`) |
| Throwing copies away (`sealed.kept.discard`), `oldCopiesAfterDays` | no | no | with a yes |

A device that is removed takes back what it gave agents: `agentsMay` of what it set last is off, `agentsMostMinutes` it raised is 30, and
`oldCopiesAfterDays` it set is off, and so is `isolatedInternet` it turned on. Its presets and lists stay for the person.

#### `sealed.more_time`

Feature: `isolated_choices`. 15 more minutes, or what is left up to 240 in all. It names the `endsAt` the person saw, so two taps, or two
devices, give it once. It widens nothing but time. `endToldAt` is taken away and the word before the end comes again.

Refusals: `stale` (it ends at another time by now), `forbidden` (it has the most there is), `gone` (it has ended), `invalid` (it has no end by time).

#### `isolated_choices.change`

Feature: `isolated_choices`. One change to presets, lists, the most minutes for agents, or old copies. A `put` replaces the whole of the one with that
id; ids are the app's to make (a random one for each new). `packages` and `project_code` can be changed, and `remove_list` puts them back as the
program brings them. Whether a name is one of many people's sites, and what is said beside it (`warns`), is the server's to
judge: `*.` before a name under which anybody can have a site is refused.

- `isolated_wider` is asked when agents would get more by it: `agentsMay` on, a name or folder more, or a wider start, in one they may use, more minutes.
  Its `says` lists each name and each preset that uses the list; `warning` is there when anybody can put things at one of them.
- `discard_copies` is asked for `old_copies` with `days`, and says how many would go today.

Refusals: `needs_confirmation` (as above), `stale` (changed since `basedOn`), `forbidden` (the home network, or a folder that may never be read, for agents), `invalid` (not the name of a place, or of sites of anybody), `too_large` (no room for one more).

#### `isolated_choices_changed`

Feature: `isolated_choices`. All of them, after any change, from a device or the terminal; `changedBy` says whose. The same is in `snapshot.isolatedChoices`.

#### `sealed.work.proposal`

Feature: `isolated_push`. What a push would send and where, and a draft of its title and text for the person to change. Only for a session on a copy that waits or has
ended. Nothing leaves the computer for it, but for asking the place whether the person's tool is signed in. `place` is read from the
real folder, never from the copy; `cannot` says why there is no pushing. `messages` are the session's own commit messages.

Refusals: `busy` (it is working), `gone` (the copy was deleted), `invalid` (it doesn't work on a copy).

#### `sealed.work.push`

Feature: `isolated_push`. Pushes the work as a **new** branch to the place the project's code is kept at, and opens a pull request when `pull` is there. By the
server, with the person's own `git` and `gh` or `glab` (DESIGN §10.17). Always after a yes (`push_work`), which names the place, the branch, how many
files, and as a `warning` every file the place runs by itself; and the app makes sure of the owner first, as for Allow.

- `title` and `text` are what the person sees in the boxes when they press; the server sends exactly that and adds nothing.
- `commits: "one"` makes one commit with them, under the person's name. `as_they_are` sends the session's commits with their messages, which the app
  shows whole first; `leaveOut` must then be empty.
- Closed files are never pushed. Marked files start left out, and are named in the question if not.
- `digest` and `placeMark` are those of the proposal the person saw. Anything else by now is `stale`.
- The branch never replaces one: if one of that name is there, it is `not_pushed`. The default branch, or a name `git` might read as anything but a branch, is `invalid`.
- The branch may be there without the pull request: `ok` with `pullFailed`. `no_answer` means that it can't be told.
- Asked again with the same request: the remembered answer. After a crash the server looks whether the branch is there with that commit before it says anything.

Refusals: `needs_confirmation` (always), `stale` (the work or the place is another than the one seen), `busy` (it is being pushed, or works), `gone` (the copy was deleted), `forbidden` (a closed file is in one of the commits), `invalid` (the name of the branch, or no place to push to), `not_pushed` (refused there, no answer, or not signed in).

#### `sealed.kept.read`

Feature: `isolated_kept`. Every copy with its size and whether its work is back, looked at now, and the packages kept. `back` is said only when every change has
the same contents in the project, committed or lying there; `pushed` alone isn't back. What can't be told is `cannot_tell`.

Refusals: none of its own.

#### `sealed.kept.discard`

Feature: `isolated_kept`. Throws copies away together, or empties the packages. Only copies that are `nothing_changed` or `back` may be named; with any other
among them nothing is done. After the yes (`discard_copies`, which names each) every copy is looked at once more just before it goes: one that
isn't back by then stays and is counted in `left`. A copy whose work isn't back goes only by `sealed.work.discard`, one at a time, whose
question says what is lost. Packages need no yes: they are fetched again. Those a running session has stay.

Refusals: `needs_confirmation` (copies), `stale` (changed since `basedOn`), `forbidden` (one whose work isn't back, or can't be told), `busy` (another is under way).

### 11.14 Calls to MCP servers that run now

How many run, for the lists; which, for whoever taps. How the number is come to and why it can't stay where it was: DESIGN §10.23.

- **`SessionSummary.callsOut`**, beside `backgroundCommands`: `running` (all that have run for three seconds, sub-agents' too) and `background` (those of them
  the agent moved to the background, as it does after two minutes: they go on after the turn). It comes in `session_changed`, at most once a second for each session; a fall to 0 at once.
- **When a call counts.** From when it really runs. While it waits for the person's yes it isn't counted, and that time isn't its own. Until its answer, its failure or its end.
  After an interrupted turn those the turn waited for are gone at once, and with a clear too; one in the background goes on after a clear and counts for the new conversation, where its end arrives. With the end of the session or of the agent's program, all.
- **Both 0** is none. **Absent** is not known: an agent whose calls can't be told yet (Codex, until it was measured that its reports can be relied on), or the first
  moments after the server's start. The app then says nothing, never "none".
- **What a call was given and what it gave back** is in none of these messages, and the server puts it in no log: only the names of server and tool, guarded.

#### `session.tool_calls`

The calls going on right now. The one that has taken longest leads; 50 are listed, and their full number is said. `where`: `turn` or `background`; `helperId` for a sub-agent's. `startedAt` is the
server's time, so the app counts on with its offset. None any more is an empty list. The app asks at the tap, and again when `callsOut` changes while the sheet is open.

Refusals: `gone` (the session has ended), `moved` (it goes on in another).

#### `session.tool_call.stop`

Asks the **agent** to stop one in the background: the server types one message as the person's into the session, seen in the chat, that names the server, the tool and the agent's own
number for it. The answer says that it was asked, not that it stopped: `stopAskedAt` stands beside it until it has ended. Asked again: `already: true`, no second message.

Refusals: `gone` (the call has ended), `moved` (the session goes on in another), `not_controllable` (the turn waits for the call: stop the turn; or the session's terminal isn't the server's), `terminal_has_words` (somebody's words are in the box), `busy` (a question is open in the session).

### 11.15 The agent's own questions for isolated sessions

What the agent asks before it works in an isolated session is asked once in the app, in the agent's own words, and given to it in there as the person answered. How: DESIGN §10.24.

- **`snapshot.isolatedAnswers`**: for each agent its `questions` in the order to show them, each with `says` (ours), `words` (the agent's, whole), `choices` where there are any, the `digest` of what is
  shown, and `answered`. Without `answered` for each, no isolated session of that agent starts. `folders` are those trusted for isolated sessions.
- **Other words, another question.** With a new version of the agent whose words differ the `digest` is another and `answered` is gone. The words are always read in a terminal of the same kind and size, since they differ by terminal.
- **Codex** may have two: `works_unasked` (its warning before full access) and trust in a folder. Its app server is told not to grant trust by itself (`disableImplicitProjectTrust`): only a person says yes.
- **Trust** is asked at the start: `needs_trust` with the agent's words, answered by the same request with `trust` (§6.3). It holds for that real folder, also when the session works on a copy, for later isolated starts, and
  for nothing else. For an isolated session the server knows it before anything is made.
- **Whoever starts one** needs the same answers. A start by command (`nebrio sealed`), by an agent too: `cli.refused` `answer_in_app`, exit 69. From the line: `could_not_start`, `answer_in_app`. A schedule: `would_ask`
  when it is put, naming `own_questions` or `trust`; at its moment, `failed` with a sentence. A preset holds no answer, and nothing in a start says one but `trust`.
- **A device that is removed** takes its answers with it.

#### `isolated_answers.give`

The person's yes to one question, with `choice` where there are `choices`. `digest` is that of the words they saw. There is no "no" to send: then nothing is sent. For `works_unasked` the app makes sure of
the owner first, as for Allow. The same again answers `already: true`.

Refusals: `stale` (the words are others by now), `gone` (this version doesn't ask it any more), `invalid` (a `choice` that isn't one of them, or none where one is needed), `feature_off` (isolated sessions are off).

#### `isolated_answers.take_back`

Takes back one answer, one folder, or all folders. Sessions that run keep what they began with; the next start asks. What isn't there answers `already: true`.

Refusals: `feature_off` (isolated sessions are off).

#### `isolated_answers_changed`

All of them, whole, after an answer, one taken back, or other words in a new version; `changedBy` where a device's person did it.

### 11.16 Two images

`sealed.image` in a start, a schedule and a preset: `with_tools` (compilers and package tools; what a start takes that says nothing) or `small`. By command `--image small`.
A word that isn't one of the two is `invalid`, with its field (`sealed.image`, `what.sealed.image`, `change.what.image`): one that was passed over would start the other image without a word.
No image holds an agent: the computer's own is lent to it, read-only (DESIGN §9.4), so an agent's update makes no image outdated.
`sealedStatus.images` says for each how it stands, its size and its `tools` by name; `sealed.image.build` takes `image`, and without it builds `with_tools`. A session keeps its image
when it is started again.

### 11.17 Said more exactly

Nothing here changes a message.

- **Before `hello`** nothing is run; without one within 12 seconds the connection is closed (§3.6, silent too long). **The order of requests** (§4.5) is kept for each device, not each connection. Looks and what may take long wait for nothing and hold nothing up:
  `changes.*`, `sealed.work.read`, `sealed.work.diff`, `sealed.work.proposal`, `sealed.work.push`, `sealed.kept.*`, `sealed.patch.open`, `session.board`, `session.tool_calls`, `session.awaited`, `sealed.status`, `speech.check`,
  `speech.pass`, `toolserver.details`, and the stop of a sign-in. So a second push hears `busy`.
- **A yes** that is used, too old, another device's or for other fields is no yes: `needs_confirmation` with a new token. Where one request needs two, the newer token carries the earlier yes. None of a removed device's is good.
- **A feature** is announced when all its requests are served, its part of the snapshot is there, its setting too, and the feature it stands on: `sealed_less`, `isolated_push`, `isolated_kept` and `isolated_by_itself` on `sealed`; `isolated_choices` on `sealed_less`; `isolated_browser` on `isolated_choices`; `isolated_internet` on `sealed_less`; `isolated_room` on `sealed`. The snapshot's `isolatedAnswers` is there only with `sealed`, which doesn't wait for it: absent beside it means not known (the agents' files couldn't be looked at yet), and the app says nothing of the agents' own answers, never "none". Where the computer can't run isolated sessions (`can.sealed`), `sealed` is announced all the same, so that the app can say why. The setting of `isolated_by_itself`, `isolatedWorkflows`, is there only while `isolatedNote` is `always`: its absence at another time doesn't hold the feature back. An app asks for every one that a request's fields need.
- **`feature_off`** may answer any request that names an agent: it is off here. `forbidden` at `session.restart` is only for one that names an account or an entry (§11.21). `session.move_provider` is `forbidden` without internet or held to places. A start whose session was to have an account
  removed since: `gone`, field `accountId`, before anything is ended. An isolated start whose writing couldn't be counted is `busy`, `retry: "later"`: `machine_cannot` would take the offer away for good.
- **At once, on a session**: a rename waits (`later`) also while the session isn't running or its box holds somebody's words. After `/rewind` in Claude Code the session keeps its id. `effort: null` is Claude Code's `medium`. An `end` or `restart` whose outcome couldn't
  be seen is `busy`, `retry: "no"`, with a sentence.
- **Ids.** A session's id is a text and nothing more: of two conversations with one id in two accounts the second is `<id>@<accountId>`, and the account's name stands behind the row's name. A sub-agent is named with or without `agent-` before its id. A menu that can't
  be read has the `showingId` `unreadable-<shortId>`, the same as long as it stands, and can't be pressed (`menu_changed`).
- **Notifications.** A Reply is never kept behind something and doesn't follow a clear: `moved_on`, its words back in the box. "No own words" for a question's buttons is said of the answer, not of the question. An ask
  read only from a screen is `whole: false` and offers `refuse` alone.
- **Trust's words** are one line for each run of rows without an empty one between; the choices and the row that names the keys are left out, and so are empty lines; hidden characters are made visible. The `digest` is over the folder, a line break and exactly that.
  At an isolated start this question comes before the start's own yeses: a yes to a start that then couldn't be would be asked for twice.
- **Signs in text.** A character made visible is `⟨U+202E⟩`, with its number in four to six capital hex digits, wherever a text is cleaned; an app may compare it. What covers a secret is `⟦hidden⟧`, wherever a text is shown; in a setup it has a number where the server can put the value back (`⟦hidden:1⟧`, §6.8).
- **Models.** `SessionSummary.model.id` is the whole id of the model that answered (`claude-opus-5-5`); a list for choosing may hold the agent's short word (`opus`), and a usage limit page names only a family. So two places are matched by `label`, never by `id`.
- **Work outside, as a menu.** The dialog behind an ask of the kind `outside` can't be pressed by `menu.choose`: `not_controllable`, with `howAtTerminal`. It is answered by `ask.answer` or at the terminal.
- **A reader's refusal comes first.** What the contract's own reader refuses (a branch called `--mirror`, less reach beside a provider) never comes to the piece behind it, so `says` may then be a general sentence; cause and `field` are the same.
- **`terminal.ended`** comes first, then the close: the codes of §3.6 for a removed device and for a stopping server, else 1000. Of the earlier lines the newest that fit in a frame are sent. The size of a sign-in's
  terminal stays with the device that opened it.
- **Starting and refusing.** `sealed.onCopy` with `writeFolders` is `invalid`, field `sealed.onCopy`. A home network the owner switched off is `forbidden`; so is a browser where there is none, or beside less reach (field `sealed.browser`). `session.restart` and `session.pick_up` may also say `machine_cannot`, `feature_off`, `folder_gone`, `gone` and `not_shut`; the preview of a move says `machine_cannot` where the move is `forbidden`. A setup change an agent hasn't got is `feature_off`; one whose thing is gone, `stale`;
  one that must be done at the computer, `server_too_old` with `howAtTerminal`. `schedule.put` says what can't be shut as `feature_off`, field `what.sealed.less`. `schedules_changed.lost`: the list was damaged, and so many are gone.
- **The work of a copy.** `digest` is over one line for each file: its path in JSON, how, its mode in six octal digits, its SHA-256 (`-` when it is gone or closed; for a submodule, which has no contents here, the id of the commit it stands at). If `.nebrio/protected` can't be read, every file is marked. Work with more files than can be compared is
  `too_large` at `sealed.work.bring`, with the number; as a branch it can still come. A folder git takes for a repository is marked and starts left out (SAFETY TS-112). A commit with a closed file, and those after it, are made anew without it. `as_they_are` leaves what isn't
  committed; the question names it. An address with a user in it is `address_not_allowed`; where the person's own `insteadOf` would send it to another project, likewise.
- **Commands and codes.** `cli.refused`: `other` for what has no word, and for `usage` or `server_not_running` where the command's row has a number of its own for it (§10.7), with the exit code the command always had (69 for raising the limit). `doctor` ends with 3 when something couldn't be looked at and nothing is wrong, 1 with a warning. For `ended` of a session: the look not finished 3, something found 2, time up 4, stopped 5,
  failed, `room_used_up`, `computer_full` and `memory_used_up` 1, else 0 (`gave_way` too). `commands.list`: `name` carries its `/`; `takes` is in the form `<…>`.
- **An agent that isn't listed** in `accounts_changed` is one of which the server says nothing, not one without accounts. In `accounts_changed`, `changedBy` names the device whose person did it. In `isolated_choices.change` a field left out isn't the same as `null`: write it left out.
- **Speaking**: 30 s without sound end a take with `listener_stopped`; sound before `speech.start` closes the channel (1000). **The hand-over on a computer** (§2.3) is `nebrio://join#…`, since only Android's browsers know `intent:`.

### 11.18 What a session set going and waits for

A session isn't done while something it set going still runs and it waits for that. How many of what is in the summary, for every list; which, one request
says. How the server knows of each, and what it can't know: DESIGN §10.31.

- **The state.** While its own turn runs a session is `under_way`, `because: "main"`, whatever else runs. When that is over and something still counts, it stays `under_way`: `helpers` (only sub-agents and workflows count), `isolated` (only
  isolated sessions), `watching` (only things it watches), else `set_going`. As long as an answer of the person's is wanted the state is `asks_you`, even while such things run. It is `at_rest` only when nothing counts and nothing has ended in the last 10 seconds, the time the agent has to
  begin a turn because of it. So "done" is said **once**, after the last; not when the agent's own words sound like it. `stop` can stand beside the last four: the agent then can't take up what comes, and what runs goes on.
- **`SessionSummary.awaited`**: `counted` (each kind that counts, with how many, in the order of the list below), `alsoRuns` (what runs and doesn't count, in the same shape and order), `ended` (all that ended since the person last wrote) and `endedBadly` (how many of those failed or
  ended without a word). At most once a second for each session; the fall to nothing at once. `counted` is empty exactly when the session waits for nothing. **Absent** is not known, the first moments after the server's start among them: nothing is said. No file keeps
  what the state was, so after a start only what can be seen decides: a session under whose program something runs is held at work until it is known what that is, 30 seconds at most, and then stands as it is found.
- **What counts.** `helper`, `workflow`, `isolated` (in the line, too), `agent_program`, `announced`, `command`, `tool_call` (only one in the background), `watch`. Something with others of the list **running under it** isn't counted: they are. One command with twelve agents under it is
  twelve agents. Each is counted once, also when it is known in two ways.
- **What runs and doesn't count** says why (`whyNot`): `person`, `alike` (they said so of one like it), `too_long`, `nobody_told` (what a command left running that has itself ended: the agent never hears of its end). It stays in the list.
- **Too long.** A command, a watch, a call: 8 hours after it began. An agent program, an announced piece of work: 8 hours after its last sign, and 1 day after it began whatever signs it gives. Sub-agents, workflows and isolated sessions have an end of their own and always count.
  If that was the last, the session comes to rest and what is told says "1 command still runs". That the person said "counts" for one outweighs all this, until it ends.
- **The end.** By whatever ends first: the agent's own word, the program's end, `nebrio work end`. Whose program is gone while nobody said how: `ended_unknown`, "ended, without saying how"; for an announced one, after 10 minutes without a word more. What ended is never brought back by an older report.
- **When it is told.** The apps tell of a finished session when it comes to `at_rest`, once for that turn: §10.5's row, with "2 of 12 failed" (`endedBadly` of `ended`) when `endedBadly` isn't 0. A summary at rest names no turn: the app keeps `turn.startedAt` of the last one it saw, and tells once for each. Nothing is told when one thing ends and others run on; that one failed is to be seen in the list. When it comes to rest because a person said "doesn't count", the device it was said on tells nothing.
- **Who may be asleep.** "The session next rests" (§6.3 `later`), a session "at rest" for its MCP servers (§6.5), and whether a message goes straight in, look at the session's **own turn** alone: `under_way` for another reason than `main` is as good as resting there. A quiet moment for an agent's update (§6.11), a restart's question and
  `finish` (§11.13) look at the state: what counts isn't interrupted unasked.
- **Older ways of saying it** stay as they are: `backgroundCommands`, `callsOut`, `session_activity`, the board. An app shows the numbers of `awaited` where it is there, and never adds them to those.

#### `session.awaited`

All of them in one list, whatever the kind: what hasn't ended first, the longest first, then what ended since the person last wrote (at most a day ago), the latest first; at most 200, and `total`. The app asks at the tap, again when `awaited` changes, at most every 3 s,
and else every 10 s while the list is open.

- `name` is in the words the agent or the script gave it; without any, the command itself, masked and cut. `last` is what it said or did last: a sub-agent's and an agent program's step, a script's own words, for an isolated session its last step or question. **Of a command its output is never sent**, and `last` is then only what is known otherwise.
- `counts`: the session waits for it. Also true of a row whose others under it are counted in its place; the numbers in the summary are of the rows with nothing under them that counts.
- `under` names the row it runs under. `helperId`, `sessionId`, `callId` say where a tap leads. An agent program that is a session in the list too is one thing, with its `sessionId`.
- `canSay`: whether `session.awaited.count` may name it; `alike`: what else it would hold for, as it is compared.
- `cantSee`: what can't be told of this session: `commands` in the background, `agent_programs`, `left_running`. An empty list then reads "From here nothing can be seen of it", never "nothing".

Refusals: `gone` (the session has ended), `moved` (it goes on in another).

#### `session.awaited.count`

A dev server runs for ever, and nobody waits for it: the person says so, or takes it back. `alike: true` says it of every one like it in this project, for good or until it is taken back; with `false` for this one, until it ends or the server is started anew: that word is kept in memory only, and after a start the thing counts again. "Alike" is the same command but for its numbers, or the same
name a script gave; never something of the agent's judging, and never guessed by the server from what a command looks like. It holds for what runs under it, too, but for a row of which they said otherwise. It ends nothing and stops nothing. Every device sees it by the next summary. It asks for no yes: the worst it does is a "done" too early, and the same tap takes it back. Said again: `already: true`.

Refusals: `gone` (it has ended, or the session has), `moved` (the session goes on in another), `forbidden` (`canSay` is false), `invalid` (field `alike`: it has none).

#### `cli.work.begun`

What `nebrio work begin <name> --json` prints: the piece's id, the session it stands under, when. Without `--json` the id alone, on one line.

**The command for scripts.** For what can't be seen from outside: a program that let go of its terminal, another home folder, a container (the script outside says it).

| Command | Does | Exit codes |
|---|---|---|
| `nebrio work begin <name> [--pid <number>] [--json]` | Announces one piece of work under the session it is called from. It lives as long as the process that called the command, or the one named. | 0, 64 usage, 70 the server isn't running, 75 `too_many`, 77 `no_session` |
| `nebrio work say <id> [<words>] [--done <n> --of <m>]` | How far it is. The newest counts; more than one in a second are passed over without a word. | 0, 64, 70, 77 `not_found` |
| `nebrio work end <id> [done\|failed\|stopped] [<words>]` | How it ended; `done` when not said. A second end changes nothing. | 0, 64, 70, 77 `not_found` |

- **Under its own session only.** The server finds the session by whose program the caller's process descends from, or, for one that let go, by the key Nebrio put into that session's environment (`NEBRIO_SESSION_KEY`). No option names a session. An id of another session's is `not_found`, which says nothing of whether it exists.
  In the owner's own shell there is no session: `no_session`.
- **Its text is only ever text.** Name (72 characters) and words (200) are masked, cleaned and cut, never refused for their length, shown as the script's under the app's own heading, with no link, no button and no format in them, never in a notification's title, and never typed or handed to any agent.
- **It never breaks a script.** Each answers within 2 s or gives up (70). `say` and `end` with an empty id do nothing and end with 0, so a script goes on whose `begin` failed. `nebrio work --help` shows the four lines a script needs, with `|| true` behind each.
- **At most** 50 running of one session, and 200 begun in an hour: then `too_many`.

### 11.19 The internet for isolated sessions is a switch

Feature: `isolated_internet`. T-20. `ServerSettings.isolatedInternet` says whether isolated sessions on this server may reach anything but their agent's maker. It is **off until a person turns it on**: at the first installation, after an
update from a server that didn't have it, and when the file it stands in was changed from outside. How it is held: DESIGN §10.32.

- **Off** means every isolated session is `less` with `maker_only` (§11.12), whoever starts it and however: from the app, by command, by an agent, on a schedule, from the line, in place of a sub-agent, resumed, restarted. The whole internet, the home network and a list of places
  (`internet_only`, `home_network`, `places`, also within `less`) are refused `internet_off`. Packages the server keeps still reach it, since they come from the server (§11.13). `agentsNoInternet` and `sealedHomeNetwork` keep what they say and give nothing until it is on again.
- **A server without the feature** has no such switch, and each start chooses as in §11.12. An app that doesn't know it shows the refusal's sentence.
- **Where a reach is chosen** the app shows what the switch forbids, can't be chosen, with "Off for isolated sessions on attic-box" and the way to the switch; "no internet" is what is chosen. A preset that reaches further is shown the same way. Nothing is changed in a preset, a list or a schedule.
- **Without a word.** A start that doesn't speak of its reach gets what there is: by command, and in place of a sub-agent. Its first line, its card and the record say that it has none.
- **An agent that asks for it** (`--internet`, `--reach`, `--site`, a preset that reaches further) is refused once with `internet_off` and a sentence: only a person can allow it, asking again changes nothing, and one without can be started. The guide says so beforehand.
- **A schedule** that needs it stops (`stopped`, `internet_off`) as soon as the switch goes off, and says so; **a waiting start** stays in the line, `waiting` `for: "internet"`, without a place and holding nobody up. Neither runs with less. Both go on by themselves when it is on again; what a
  schedule missed meanwhile is treated as any missed moment (§10.2). Either can be removed or changed as ever.
- **Resumed, restarted, sent on.** One that had the internet is refused `internet_off`. `session.pick_up` with `noInternet: true` brings it back without, and that is then its reach for good, as every reach is (§11.12).
- **Turning it on** needs `isolated_internet_on` from a device, or a typed yes in the owner's own shell. `says` tells how many waiting starts and schedules go then, and whether the home network comes back with it; `warning` that what runs in one can send away what it can read. After that all is as in §11.12 and
  §11.13: each start chooses, and `agentsNoInternet` can still say that agents' ones have none.
- **Turning it off** asks nothing. Those that run and have it go on; the app names them (`SessionSummary.sealed`) and offers to end them, all or one by one (`session.end`).
- **A maker that isn't read** (`makerUnread`): an agent with a sign-in whose way to its maker can't be looked into is held to that maker's addresses by name (LISTS 18) and what it says there passes unopened. Then Nebrio can't refuse what the maker would search or fetch for it; its own web search is switched off
  in its settings instead. The form, the yes and the card say it: "Nebrio holds it to OpenAI's addresses but can't read what it says there." Where even that can't be held it is `not_shut`, as before.

### 11.20 How much disk and memory an isolated session takes

Feature: `isolated_room`. T-20. `ServerSettings.isolatedRoom` holds two sizes for every isolated session of this server, for Claude Code and Codex alike. How it is counted and what the numbers are for: DESIGN §10.33 and §10.34.

- **Disk**: 5, 10, 20 or 50 GB, or no limit; 10 GB until somebody chooses. It counts what the session writes from its start on: the whole copy of the project, its tools' caches, its own files. Of a folder it works in itself, only what came to it. `sealed.disk` in a start says another size for that one.
- **Memory**: 2, 4, 8 or 16 GB, or no limit; at first 4 GB where the computer has 16 GB or more, else 2 GB. It holds from a session's next start on. A size of which not even one fits can't be chosen (`IsolatedRoom.memory.sizes`, `fits: 0`).
- **A size another than these** is shown as it is and never changed by showing it. `isolated_room.set` takes whole GB from 1 to 1,000.
- **On the card** (`sealed.room`): what it may take, what it has taken (`usedBytes`; absent is "not counted yet"), `near` from 75 % on, and the largest folders. The session hears it at the same moment, and once more at 90 % (why there: DESIGN §10.33), with what takes the most.
- **Past it** the session is held still, then ended as one that is stopped: its work is made into a patch and looked at, its copy and its own files stay. `overBecause` is `room_used_up`. To go on: `sealed.more_room`, then `session.pick_up` or simply a message.
- **The computer keeps room for itself**, whatever the sizes say: 10 GB, or a tenth of the disk where that is less. Below it nothing starts (`no_room`; those in the line wait `for: "room"`). Below half of it every isolated session is held still, the one that wrote the most since is ended (`computer_full`), and the others go on.
- **Memory for one more** is looked at before every start, whoever starts it, also at a picking up. If it isn't there, the start joins the line, `waiting` `for: "memory"`, and goes by itself; a device gets `waits` with the session's id. A schedule's is `due`, `waitingFor: "memory"`. The number at once (§11.1) is a limit beside it.
- **Giving way.** One whose work is over and that is only kept for a further word ends when another waits for memory or a place: `overBecause: "gave_way"`. The app shows it as one at rest, with its box; what is written there resumes it first. One at work, or that asks something, or has a message waiting, never gives way.
- **A program stopped for want of memory** (`room.memoryStops`) is said on the card, in the chat and to the session. When it is the agent itself, the session ends: `memory_used_up`.
- **Copies together**: `sealed.kept.read` and `sealed.kept.discard` (§11.13) are the page for them; `isolated_room.read` says beside it what is free and what is kept free.

#### `isolated_room.read`

Feature: `isolated_room`. How the computer stands now: the disk, the memory, how many of each size fit, and whether one more could start, with the server's sentence. The app asks when the page opens and every 10 s while it is open.

Refusals: none of its own.

#### `isolated_room.set`

Feature: `isolated_room`. Sets one of the two sizes. It asks for no yes: the room the computer keeps for itself holds whatever is chosen. Set to what it is: `already: true`. Those that run keep the memory they have; the disk size holds for them too, but a smaller one
never below what one has already written and a tenth more. Every device hears `settings_changed`.

Refusals: `invalid` (not a size, or more memory than one session could have here; field `change`).

#### `sealed.more_room`

Feature: `isolated_room`. Another disk size for one session, running or ended. It starts nothing.

Refusals: `invalid` (not more than it has written; field `disk`), `gone` (no such session, or its copy is gone), `no_room` (the computer hasn't that much to give).

#### `cli.sealed.room`

Feature: `isolated_room`. What `nebrio sealed room --json` prints: the switch of §11.19, the two sizes, and `isolated_room.read`'s answer.

#### `cli.sealed.left`

What `nebrio sealed left --json` prints: each place the look at an end could do nothing about, by session and folder, with why, and when somebody said it is dealt with. It is listed as long as the session's record is kept.

### 11.21 What Claude Code runs on

Feature: `runs_on`. T-21. One list for each server: every subscription Claude Code is signed in to, every key for Anthropic's API, every service and every address of the person's own, each with a name they gave it. A line of it is an **entry**. Codex isn't in it.
How it is held: DESIGN §10.37.

- **Two sets stay underneath**, and the list is made from them: a subscription is an account of Claude Code (§11.5), everything else is a provider (§6.8). An entry has the id of the one or the other, and what only that kind has is said there: whose it is and what is left of it, the address,
  the models, the credit. Adding, changing and removing go through those requests: `accounts.*` for a subscription, `provider.*` for the rest. Names are told apart over the whole list (`invalid`, `field: "name"`).
- **Kinds.** `subscription`; `anthropic_key`, a key for Anthropic's API, paid by use and apart from every subscription; `openrouter`; `service`, one that `runs_on.services` knows, by its `serviceId`; `own_address`; and `own_setup`: the usual folder where the person, or their organisation, has set Claude Code up for a key or a cloud's service
  (DESIGN §10.37). The last isn't made, changed or tried here.
- **New sessions** start on the one with `forNew`, unless something else is chosen. `runs_on.use` changes it, after a yes. It is always one of the list, so the one that is can't be removed.
- **Chosen for each session**: `runsOn` in `session.start`, in a schedule's start, in `session.restart` and `session.pick_up`, in `session.move_agent` to Claude Code, and `session.move_to`. Two sessions side by side may run on two entries. Without it a session that is there keeps the one it has, whatever is for new
  ones now; a schedule set without it starts on the subscription in use, never on what costs.
- **What a session runs on** is `SessionSummary.provider`, where its `id` isn't `subscription`, else `SessionSummary.account`. Each says the name. The app shows it on the card where the list has more than one, and always on the session's page.
- **What costs asks.** An entry with a key needs `paid_provider` at each start, as before; a schedule once, when it is set, for all its runs (§10.2).
- **Nothing changes by itself.** Used up, without credit, a key turned down, no answer: the session says so, and the person chooses. The server never moves one, offers no switch that would, and doesn't let a subscription's place be taken by something that costs. A session that stands at a subscription's limit
  can't go on with another **subscription** (§11.5): `forbidden`; with a key of the person's own it can, once they choose it, and what speaks of the limit doesn't name one subscription as the way round another's.
- **Sign-in and keys.** A subscription's sign-in goes to Anthropic alone, and an entry's key to that entry's address alone, whatever is chosen, changed or typed wrong. A session that would send either elsewhere, because a settings file leads there, isn't started: the refusal is `forbidden` (`field: "runsOn"` where the request
  named one) and says whose settings lead elsewhere; for another key it names the file and the name in it. Other names a project brings are put out of force, and the session starts.
- **Isolated sessions** choose from the same list. `isolated.possible: false` says of an entry that it can't be used in one, and why: a subscription, since they have a sign-in of their own; an address without `https`, since the door can't pass it on. `runsOn: "isolated"` names that sign-in, which is also what holds
  without a word. A move asks `other_entry` alone, not `sealed_start` once more: nothing it reaches is changed. One without internet, or held to its maker, has no other (`forbidden`, `field: "runsOn"`).
- **An app without the feature** goes on as before: `accounts_changed` and `providers_changed` say all it knows, and its starts without `runsOn` begin on the one for new sessions.

#### `runs_on_changed`

Feature: `runs_on`. The whole list, after any change to it, one made at the computer too. Also `snapshot.runsOn`, which is there exactly when the feature is announced; where Claude Code isn't installed it isn't.

#### `runs_on.services`

Feature: `runs_on`. The services the form knows, by name: where each answers, what kind of key it wants, who sees what is written, who is paid, and what its own documentation says besides. Help for filling the form in, never a condition: every field can be changed, and one that isn't in it
is an address and a key. Nothing in it is a recommendation. The app asks when the form opens and keeps none of it.

Refusals: none of its own.

#### `runs_on.use`

Feature: `runs_on`. New sessions start on this entry from now on. Always after a yes (`use_entry`) that says how many sessions run on others and stay there, and who is paid from then on. Something with a key has to be complete, a subscription signed in: it is asked first. The one that is already answers
`already: true` without asking. `basedOn` is the `revision` the person saw; `running` as at `accounts.use`.

Refusals: `needs_confirmation` (always), `gone` (removed), `stale` (the list has changed), `invalid` (not signed in, or no key where one is needed), `busy` (Claude Code can't be asked now), `machine_cannot` (managed, or set outside), `feature_off` (Claude Code isn't in use here).

#### `session.move_to`

Feature: `runs_on`. A session of Claude Code goes on with another entry, running or ended. The yes (`other_entry`) says it all at once: from what to what; that the whole conversation is read there, by whom, and who is paid for it (`warning`); whether it stays the same session or goes on as a new one while the old one stays as it was;
and what is lost, where only a text of what was said can go along (`handedOver`). The model is the one usual there; between two subscriptions it stays as it is. What runs under the session ends first, after `interrupt_work`, asked in the same answer's place, before it. Nothing is sent until the person writes.

- Between two entries of one folder it stays the session it is, with its id. Between two folders it goes on as a new session, and `session_gone` leads to it (`continuedAs.how`: `moved_account`, else `moved_provider`).
- An isolated session goes only to an entry whose `isolated.possible` is true, or back to `isolated`.

Refusals: `needs_confirmation` (always), `needs_trust` (as at a restart), `forbidden` (another subscription while it stands at a limit; an isolated session to what can't be used in one, or without internet; a settings file that would lead its key or sign-in elsewhere), `gone` (the session, or the entry with `field: "runsOn"`), `invalid` (it runs on this one already, or that one isn't signed in),
`moved`, `busy`, `folder_gone`, `machine_cannot` (a session of Codex), `not_controllable` (it runs in a terminal the server doesn't hold), `internet_off` (an isolated one, §11.19), `no_room` (§11.20), `not_shut` (§11.12), `feature_off` (Claude Code isn't in use here).
