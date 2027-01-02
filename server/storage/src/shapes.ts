/**
 * Shape checks for the server's files (`contract/storage.ts`), built from the contract's own readers. A file that doesn't pass is
 * damaged (STORAGE §1). Unknown fields, unknown words in open sets and unknown variants of unions pass (they are kept and
 * written back), as the contract's tolerance rules say.
 */
import { obj, str, int, num, bool, lit, arr, open, nullable, json, type Reader, ReadError } from "../../../contract/ts/read.ts"
import { readAt, readAgent, readRefusal, readSessionMove, readShortText } from "../../../contract/ts/common.ts"
import { awaitedKinds } from "../../../contract/ts/awaited.ts"
import { readAddress, readAllowedFolder, readAppOffer } from "../../../contract/ts/connection.ts"
import { readAsk, readAttachmentRef, readQueuedMessage, readWhatNext, readWall, readToolAction } from "../../../contract/ts/sessions.ts"
import { readSealedLimit, readSealedWaiting, isolatedNotes } from "../../../contract/ts/sealed-work.ts"
import { readIsolatedChoices } from "../../../contract/ts/isolated.ts"
import { ownQuestions } from "../../../contract/ts/isolated-answers.ts"
import { readShared } from "../../../contract/ts/agent-accounts.ts"
import { readStartedBy } from "../../../contract/ts/sealed.ts"
import { isolatedWorkflows, turnedOutcomes } from "../../../contract/ts/turned.ts"
import { readSchedule } from "../../../contract/ts/schedules.ts"
import { readAccountHindrance, readProviderPicks, readProviderHindrance, readTokenSplit } from "../../../contract/ts/accounts.ts"

const format = lit(1)

/** The `kind` of a variant as it stands in a file, also one this version doesn't know. */
export function inWordsWhat(v: unknown): string {
  const k = typeof v === "object" && v !== null ? (v as { kind?: unknown }).kind : undefined
  return typeof k === "string" ? k : ""
}

/** SHA-256 as 64 lower-case hex characters. */
export const digestText: Reader<string> = (v, p) => {
  if (typeof v !== "string" || !/^[0-9a-f]{64}$/.test(v)) throw new ReadError(p, "expected a SHA-256 in hex")
  return v
}

/** Ids: non-empty. No upper limit here: the contract sets none for files, and a stricter check would call a good file damaged. */
const id = str({ min: 1 })

export const devicesShape = obj({
  format,
  devices: arr(
    obj(
      {
        deviceId: id,
        certificate: obj({ fingerprint: str(), serial: str(), notAfter: readAt }),
        keySha256: digestText,
        appMark: id,
        platform: open(["android", "desktop"] as const),
        name: str(),
        model: str(),
        pairedAt: readAt,
      },
      {
        lastConnectedAt: readAt,
      },
    ),
  ),
  generation: int({ min: 0 }),
})

const chosen = { byDevice: id, at: readAt }
const onOff = obj({ on: bool() }, chosen)

/** The guarded switches may be missing: then they are off. The seal is looked at apart (`seal.ts`): a shape can't tell who wrote it. */
export const settingsShape = obj(
  {
    format,
    projectsFolder: str(),
    selfUpdate: bool(),
    phoneWayIn: bool(),
    continueAfterSignIn: bool(),
    withCodex: bool(),
  },
  {
    allowedFolders: arr(readAllowedFolder),
    phoneWayInOffBecause: str(),
    statedAddress: readAddress,
    debugLogEndsAt: readAt,
    sealed: onOff,
    sealedHomeNetwork: onOff,
    sealedCommand: onOff,
    sealedLimit: obj({ limit: readSealedLimit }, chosen),
    isolatedNote: obj({ note: open(isolatedNotes) }, { workflows: open(isolatedWorkflows), ...chosen }),
    newestModel: onOff,
    upkeep: arr(obj({ program: str({ min: 1 }), on: bool() }, chosen)),
    agentsNoInternet: onOff,
    isolatedInternet: onOff,
    // Each size is read for itself (`SettingsStore.isolatedRoom`): one that isn't understood is the first one, and costs nothing else.
    isolatedRoom: json(),
    seal: str(),
  },
)

export const isolatedChoicesShape = obj(
  { format, choices: readIsolatedChoices },
  { by: arr(obj({ what: open(["agents_most_minutes", "old_copies"] as const), deviceId: id, at: readAt })), seal: str() },
)

export const isolatedAnswersShape = obj(
  {
    format,
    answers: arr(obj({ agent: readAgent, question: open(ownQuestions), digest: str({ min: 1 }), by: readStartedBy, at: readAt }, { choice: str() })),
    folders: arr(obj({ agent: readAgent, folder: str({ min: 1 }), digest: str({ min: 1 }), by: readStartedBy, at: readAt })),
  },
  { seal: str() },
)

export const agentFoldersShape = obj(
  {
    format,
    agents: arr(
      obj(
        {
          agent: readAgent,
          mainId: id,
          inUseId: id,
          usual: obj({ accountId: id, name: str() }),
          added: arr(obj({ accountId: id, name: str(), shares: arr(readShared), addedAt: readAt }, { latestUseAt: readAt, removedAt: readAt, runsOn: id })),
        },
        { box: obj({ volume: str({ min: 1 }), madeAt: readAt, saidYesAt: readAt }), newOn: id },
      ),
    ),
  },
  { seal: str() },
)

export const keptMessagesShape = obj({
  format,
  messages: arr(obj({ sessionId: id, deviceId: id, ordinal: int({ min: 0 }), queued: readQueuedMessage }, { returnAt: readAt, onItsWay: obj(
    { at: readAt, step: open(["enter", "keys"] as const), before: nullable(int({ min: 0 })) },
    { files: arr(str()), in: id, unsure: lit(true) },
  ) })),
  pendingNames: arr(obj({ sessionId: id, name: str(), askedAt: readAt })),
  laterSent: arr(obj({ sessionId: id, messageId: id, sentAt: readAt, heldBecause: str() })),
})

export const rememberedShape = obj({
  format,
  answers: arr(
    obj(
      { deviceId: id, requestId: id, type: str({ min: 1 }), requestSha256: digestText, answeredAt: readAt },
      { ok: json(), refused: readRefusal },
    ),
  ),
})

export const sentMessagesShape = obj({
  format,
  sent: arr(obj({ digest: str({ min: 1 }), length: int({ min: 0 }), at: readAt, messageId: id }, { from: open(["desktop", "phone"] as const), dictated: bool(), attachments: arr(readAttachmentRef) })),
})

export const redirectsShape = obj({
  format,
  redirects: arr(obj({ from: id, move: readSessionMove }, { followUntil: readAt })),
})

export const sessionsStateShape = obj({
  format,
  takenOff: arr(obj({ sessionId: id, at: readAt })),
  open: arr(obj({ sessionId: id, agent: readAgent, folder: str(), latestUseAt: readAt, bootId: str() })),
  computerWentDown: arr(obj({ sessionId: id, at: readAt })),
  reported: arr(obj({ sessionId: id, outcome: str(), at: readAt })),
  goOnSwitch: arr(obj({ sessionId: id, on: bool() })),
  startedBy: arr(obj({ sessionId: id, by: readStartedBy, at: readAt }, { leftAt: readAt })),
})

export const refusedCallsShape = obj({
  format,
  calls: arr(
    obj(
      { sessionId: id, id, at: readAt, tool: str(), action: readToolAction, reason: str(), by: str() },
      { dismissed: readAt, letThrough: readAt },
    ),
  ),
})

export const waitingShape = obj({
  format,
  since: arr(obj({ sessionId: id, at: readAt })),
  asks: arr(
    obj(
      { ask: readAsk, agent: readAgent, from: open(["codex", "gate", "hook"] as const) },
      { callId: str(), match: obj({ tool: str(), inputKey: str() }, { helperId: id, words: str() }) },
    ),
  ),
})

export const continuationsShape = obj({
  format,
  arrangements: arr(obj({ sessionId: id, stopId: id, wall: readWall, whatNext: readWhatNext, continuedAt: arr(readAt), keepUntil: readAt }, { agentDoes: lit(true), claimedAt: readAt })),
  signInRounds: arr(obj({ occurrence: id, continued: arr(id), at: readAt })),
})

export const accountsShape = obj({
  format,
  agents: arr(
    obj(
      { agent: readAgent },
      {
        trouble: obj({ trouble: readAccountHindrance, since: readAt, occurrence: str() }, { says: str() }),
        lastAutoVersionCheckDay: str(),
      },
    ),
  ),
})

export const providersShape = obj({
  format,
  providers: arr(
    obj(
      {
        address: str(),
        models: readProviderPicks,
        name: str(),
        kind: open(["anthropic_compatible", "anthropic_key", "openrouter"] as const),
        id,
        revision: str(),
      },
      { key: str(), serviceId: str(), removedAt: readAt, trouble: readProviderHindrance },
    ),
  ),
})

export const sessionUseShape = obj({
  format,
  sessions: arr(
    obj(
      { sessionId: id, lastSeenAt: readAt, tokens: readTokenSplit, saidByAgent: bool() },
      { costMicroUsd: int({ min: 0 }), memoryPercent: num() },
    ),
  ),
})

export const selfUpdateShape = obj(
  { format },
  {
    last: obj({ from: str(), to: str(), at: readAt }),
    inFlight: obj({ from: str(), to: str(), startedAt: readAt, previousInstall: str() }),
    failure: obj({ why: str(), says: str(), at: readAt, attempts: int({ min: 0 }), nextTryAt: nullable(readAt) }, { release: str() }),
    lastLookedAt: readAt,
    etag: str(),
  },
)

export const appOfferShape = obj({ format, offer: nullable(readAppOffer) }, { file: str() })

export const setupHistoryShape = obj({
  format,
  changes: arr(obj({ at: readAt, deviceId: id, path: str(), before: str(), afterSha256: digestText, summary: str() })),
})

/** What STORAGE §2.6 says of it: the newest version known, an update that waits or runs, what was updated, what was given up on. */
export const upkeepShape = obj({
  format,
  programs: arr(
    obj(
      {
        program: str({ min: 1 }),
        history: arr(obj({ from: str(), to: str(), at: readAt, how: str(), result: str() }, { says: str() })),
      },
      {
        newest: str(),
        checkedAt: readAt,
        waiting: obj({ since: readAt }, { toldAt: readAt }),
        running: obj({ from: str(), startedAt: readAt, outputPath: str(), how: open(["switch", "tap"] as const) }, { pid: int({ min: 0 }) }),
        gaveUpOn: str(),
        seen: str(),
      },
    ),
  ),
})

export const schedulesShape = obj({
  format,
  schedules: arr(
    obj(
      { schedule: readSchedule, agreed: arr(obj({ kind: str(), deviceId: id, at: readAt })) },
      { pendingMessageId: id, doneUntil: readAt, run: obj({ moment: readAt, begunAt: readAt }, { messageId: id, sessionId: id }), facts: arr(str()) },
    ),
  ),
  lastTickAt: readAt,
})

export const sealedLineShape = obj({
  format,
  waiting: arr(obj({ waiting: readSealedWaiting, task: str(), readFolders: arr(str()) }, { sessionId: id, more: json(), mayReach: arr(str()), request: obj({ type: open(["session.pick_up", "session.start"] as const), deviceId: id, fields: json() }) })),
})

export const turnedCallsShape = obj({
  format,
  calls: arr(
    obj(
      { ticket: id, toolUseId: id, askedIn: id, askedAs: str(), task: str(), madeAt: readAt, sentBack: obj({ inARow: int({ min: 0 }), inAll: int({ min: 0 }) }) },
      {
        askedBy: id,
        helperType: str(),
        model: str(),
        goBetween: id,
        usedAt: readAt,
        waitId: id,
        sessionId: id,
        followedAt: readAt,
        record: obj({ outcome: open(turnedOutcomes), says: str(), at: readAt }),
        given: obj({ how: open(["beside", "in_place"] as const), at: readAt }),
        endedAt: readAt,
      },
    ),
  ),
  outside: arr(obj({ askedIn: id, helper: id, at: readAt }, { name: str() })),
})

/** A process: its number and when it began, as the system says it. */
const processMark = obj({ pid: int({ min: 0 }), began: str({ min: 1 }) })

export const awaitedShape = obj({
  format,
  announced: arr(
    obj(
      { workId: id, sessionId: id, name: readShortText, process: processMark, beganAt: readAt, saidAt: readAt },
      {
        last: readShortText,
        progress: obj({ done: int({ min: 0 }), of: int({ min: 1 }) }),
        ended: obj({ how: open(["ended_unknown", "failed", "stopped", "succeeded"] as const), at: readAt }),
      },
    ),
  ),
  programs: arr(obj({ sessionId: id, process: processMark, firstSeenAt: readAt })),
  said: arr(obj({ folder: str(), kind: open(awaitedKinds), like: str(), counts: bool(), deviceId: id, at: readAt, metAt: readAt })),
})

export const sessionProvidersShape = obj({ format, sessions: arr(obj({ sessionId: id, providerId: id, at: readAt })) })

export const activityYearShape = obj({ format, year: int({ min: 1970 }), days: arr(obj({ day: str({ min: 1 }) })) }, { partial: lit(true) })

export const attachmentShape = obj({
  format,
  uploadId: id,
  deviceId: id,
  name: str(),
  size: int({ min: 0 }),
  picture: bool(),
  receivedAt: readAt,
  keepUntil: readAt,
  received: int({ min: 0 }),
})

export const appLogsShape = obj({ format, logs: arr(obj({ file: str({ min: 1 }), size: int({ min: 0 }), receivedAt: readAt })), recent: arr(readAt) })

export const installedShape = obj({
  format,
  items: arr(obj({ kind: open(["file", "folder", "hook", "path_link", "service", "shell_line"] as const), path: str({ min: 1 }), at: readAt }, { line: str(), hookCommand: str() })),
})

export const releaseNotesShape = obj({
  format,
  of: open(["app", "server"] as const),
  notes: arr(obj({ version: str({ min: 1 }), markdown: str() }, { at: readAt })),
  fetchedAt: readAt,
})

export const changeStoreShape = obj({
  format,
  sessionId: id,
  startHeads: arr(obj({ folder: str(), head: str() })),
  files: arr(obj({ folder: str(), path: str(), size: int({ min: 0 }), closed: bool(), firstAt: readAt }, { blob: int({ min: 0 }) })),
  bytes: int({ min: 0 }),
})

export const berthsShape = obj({
  format,
  berths: arr(obj({ id, pid: int({ min: 0 }), agent: readAgent, folder: str(), startedAt: readAt, fromOwnerShell: bool() }, { sessionId: id })),
})

/** Only what a record is nothing without; each other part is read by itself (`stores/isolated-sessions.ts`), so that one bad part costs only itself. */
export const isolatedSessionShape = obj({
  format,
  sessionId: id,
  network: open(["home_network", "internet_only", "less"] as const),
  writeFolder: str(),
  readFolders: arr(str()),
  setAside: arr(obj({ id, originalPath: str(), storedAs: str({ min: 1 }), why: str(), at: readAt }, { putBackAt: readAt })),
})

export const pushingShape = obj({
  format,
  host: str({ min: 1 }),
  path: str(),
  branch: str({ min: 1 }),
  commit: str({ min: 1 }),
  step: open(["opening_pull_request", "pushed", "pushing"] as const),
  startedAt: readAt,
})

export const packagesShape = obj({
  format,
  kept: arr(obj({ algorithm: open(["sha256", "sha512"] as const), sum: str({ min: 1 }), bytes: int({ min: 0 }), latestUseAt: readAt }, { file: str() })),
})

export const ownSpeechShape = obj({ format, version: str({ min: 1 }), files: arr(obj({ path: str({ min: 1 }), bytes: int({ min: 0 }), sha256: digestText })), fetchedAt: readAt })

export const olderProgramShape = obj(
  {
    format,
    at: readAt,
    tookOut: arr(obj({ kind: open(["command", "hook", "service", "shell_line"] as const), path: str({ min: 1 }), text: str() })),
    leftBehind: arr(obj({ name: str(), folder: str() })),
  },
  { version: str(), dataFolder: str() },
)

// ---------------------------------------------------------------------------------------------------------------------
// The small files of STORAGE §2.9.

export const setupNotesShape = obj({
  format,
  leftBehind: arr(obj({ path: str({ min: 1 }), why: str(), at: readAt })),
  olderLinks: arr(obj({ path: str({ min: 1 }), to: str() })),
})

export const sealedCommandsShape = obj({
  format,
  sessions: arr(obj({ sessionId: id, by: readStartedBy, startedAt: readAt }, { endsAt: readAt, ended: obj({ how: str(), exitCode: int(), at: readAt }) })),
})

export const sealedImageShape = obj({ format, imageId: id, recipeSha256: digestText, builtAt: readAt })

export const copiesLookedShape = obj({ format, lookedAt: readAt })

export const copyAboutShape = obj({ format, sessionId: id }, { endedAt: readAt })

export const bringingShape = obj(
  {
    format,
    folder: str({ min: 1 }),
    digest: str({ min: 1 }),
    begunAt: readAt,
    steps: arr(obj({ path: str({ min: 1 }) }, { before: int({ min: 0 }), mode: str(), link: str(), afterSha256: digestText })),
    dirs: arr(str({ min: 1 })),
  },
  { files: int({ min: 0 }), overAt: readAt, tells: str() },
)

export const broughtShape = obj({
  format,
  times: arr(obj({ how: open(["branch", "on_top"] as const), digest: str({ min: 1 }), files: int({ min: 0 }), at: readAt }, { branch: str() })),
})

export const pullAskedShape = obj({ format, url: str({ min: 1 }), requestSha256: digestText, with: open(["gh", "glab", "none"] as const), at: readAt })
