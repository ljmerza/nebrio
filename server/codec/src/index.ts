/**
 * The server's side of the messages: reading what apps send, writing what the server sends, and handing requests to
 * their handlers. `program/src/server.ts` shows how other parts use it.
 */

// Reading
export {
  readAppFrame, readTerminalFrame, readSpeechFrame, readSpeechSound, readPairBody, requestDigest, canonicalJson,
  type Inbound, type TerminalInbound, type SpeechInbound, type SpeechSound, type HttpInbound, type DropWhy, type AppNotes, type ReadOptions,
} from "./inbound.ts"
export { parseUntrusted, utf8Length, type ParseResult, type ParseFailure, type SoftProblem } from "./json.ts"

// Writing
export {
  writeEvent, writeAnswer, writeRefusedAnswer, writeHttp, writeTerminal, writeSpeech, writeTick, writeCli, WriteError,
  type AnswerOut, type WriteOptions,
} from "./write.ts"
export { wholeText, writeWhole } from "./halves.ts"
export { isPile, withoutPiles } from "./marks.ts"
export { blockedDigest, ownQuestionDigest, trustDigest } from "./guards.ts"

// Handing out
export {
  createDispatcher, defineHandlers, emptyHandlers, writeReply,
  type Handler, type HandlerTable, type Dispatcher, type DispatcherOptions, type DispatchProblem, type Handled, type CheckedReply,
} from "./dispatch.ts"

export { ISOLATED_SIGN_IN } from "../../../contract/ts/runs-on.ts"

// Requests, results and refusals
export {
  REQUEST_TYPES, REQUEST_CAUSES, REQUEST_CONFIRMATION, CHANGE_CONFIRMATION, SIGNIN_CONFIRMATION, MAY_ASK_PLACES, MAY_ASK_OTHER_ACCOUNT, MAY_BE_NOT_SHUT, mayAskFor, requestMayAskFor, GENERAL_CAUSES, causeAllowed, isRequestType,
  type Requests, type RequestType, type RequestOf, type AnyRequest, type ResultOf, type CauseOf, type RefusalOf, type Reply,
  type GeneralCause, type LookupResult, type SendResult, type KeptCurrent, type MenuPress, type TurnUnderway, type WebTarget, type KeyInput, type StartReach, type StartMore, type SealedReach, type TrustGiven,
} from "./requests.ts"
export { ok, refuse, invalid, forbidden, overTheMost as tooLarge, serverTooOld, serverBroke, noAnswer, versionMismatch, httpStatusOf, fieldOf, SAYS } from "./refusals.ts"
export { checkRequestRules, type RuleBroken } from "./rules.ts"
export { fromHome, shellWord, type FromHome } from "./home-path.ts"
export { isUnderWindows, liesOnDriveOfWindows, thisIsUnderWindows } from "./windows.ts"
export { hasHiddenCharacters, isAccountName, isHalfCovered, isOneLine, isPlaceName, isPushBranch, isSignInPage } from "./names.ts"

// Features: what each request, word and event needs, and which may be announced
export { REQUEST_FEATURE, EVENT_FEATURE, SNAPSHOT_PARTS, FEATURE_SETTING, STANDS_ON, featuresNeeded, featuresServed, type Feature } from "./features.ts"

// The same request sent twice, the person's yes, and what of a message may stand in a log
export { createOnce, LOOKS, MESSAGE_TAKEN, type Once, type OnceOptions, type Answered } from "./once.ts"
export { createYeses, type Yeses, type Question } from "./yeses.ts"
export { lengthOf, lineOfAnswer, lineOfInbound, lineOfProblem } from "./log.ts"

// What this part is handed
export type { Clock, NewSecretId, Timer, RememberedEntry, RememberedStore } from "./ports.ts"

// Messages by name, and the frame types the contract declares only as readers
export {
  EVENT_TYPES, messageInfo, messageNames, readByName,
  type ServerEvent, type EventType, type HttpOut, type HttpIn, type TerminalServerFrame, type TerminalAppFrame,
  type TerminalScreenFrame, type TerminalOutputFrame, type TerminalSessionFrame, type TerminalEndedFrame,
  type TerminalInputFrame, type TerminalResizeFrame, type HelloFrame, type TickFrame, type MessageInfo, type Sender, type ReadNotes,
  type CliOut, type CliName,
  type SpeechAppFrame, type SpeechServerFrame, type SpeechStartFrame, type SpeechStopFrame, type SpeechReadyFrame, type SpeechWordsFrame,
  type SpeechDoneFrame, type SpeechFailedFrame,
} from "./messages.ts"
export * as limits from "./limits.ts"

// The contract's own types, for handlers' results
export type * from "../../../contract/ts/common.ts"
export type * from "../../../contract/ts/connection.ts"
export type * from "../../../contract/ts/sessions.ts"
export type * from "../../../contract/ts/chat.ts"
export type * from "../../../contract/ts/files.ts"
export type * from "../../../contract/ts/accounts.ts"
export type * from "../../../contract/ts/setup.ts"
export type * from "../../../contract/ts/changes.ts"
export type * from "../../../contract/ts/schedules.ts"
export type * from "../../../contract/ts/sealed.ts"
export type * from "../../../contract/ts/cli.ts"
export type * from "../../../contract/ts/sealed-work.ts"
export type * from "../../../contract/ts/agent-accounts.ts"
export type * from "../../../contract/ts/speech.ts"
export type * from "../../../contract/ts/board.ts"
export type * from "../../../contract/ts/reach.ts"
export type * from "../../../contract/ts/tool-calls.ts"
export type * from "../../../contract/ts/awaited.ts"
export type * from "../../../contract/ts/isolated-answers.ts"
export type * from "../../../contract/ts/room.ts"
export type * from "../../../contract/ts/runs-on.ts"
// Named one by one: `Place` is taken by a session's place in `sessions.ts`; a place on a list is `ListedPlace` here.
export type {
  Place as ListedPlace, PlaceList, PresetWhat, IsolatedPreset, IsolatedChoices, ChoicesChange, MoreTime, PushPlace, PushProposal, PullRequest, Pushed,
  CopyWork, KeptCopy, KeptRoom, KeptDiscard, KeptDiscarded,
} from "../../../contract/ts/isolated.ts"
export type { Unlisted, Unrecognised } from "../../../contract/ts/read.ts"
