/**
 * Everything learnt by reading the files Claude Code and Codex write of their own conversations: the chat, helpers, MCP servers' calls,
 * what was done to files, use, history and search. NOTES.md says how to use it.
 */
export type * from "./said.ts"
export type * from "./ports.ts"
export * from "./limits.ts"

// Conversations kept up, and chats followed
export { ConversationFiles, Chats, type ConversationsOptions, type ChatsOptions } from "./conversations.ts"
export { ChatView, type ChatUpdate, type FollowAnswer, type Follower } from "./chat.ts"
export { WentBack, type WentBackMark } from "./went-back.ts"
export { ConversationReader, lineReaderFor, parseLine, type ReaderOptions } from "./reader.ts"
export { GO_ON_AFTER_LIMIT, GO_ON_AFTER_PROVIDER, GO_ON_AFTER_SIGN_IN, isGoingOn } from "./going-on.ts"
export { Deriver, outputTail, endingQuestion, type ChatOp, type DeriveOptions, type PersonFacts } from "./derive.ts"
export { FileTail, eachLine, folderWatches, type Line, type TailOptions, type ResetWhy } from "./tail.ts"

// What a session did to files, its commands' windows, how long its agent worked, and its calls to MCP servers without an end
export type { WorkCall, FileCall, CommandCall, FileTouch, WorkState, SessionTimes, SessionFolder } from "./work.ts"
export type { WorkNews } from "./session-work.ts"
export { movedToBackground, toolServerCall, type ToolCallsSaid, type OpenToolCall, type EndedToolCall, type ToolCallEnd } from "./tool-calls.ts"

// What a session set going and waits for: every background task, and what a helper or an agent program did last
export { type BackgroundTask, type TaskEnd, type TaskKind, type TasksSaid } from "./background-tasks.ts"
export { LastSteps, type LastStep } from "./last-steps.ts"

// What is fetched about a session
export { readUse, claudeWindow } from "./use.ts"
export { BoardHelpers, type HelperRow } from "./board.ts"
export { HelperTypes, type HelperType, type HelperTools, type HelperTypeList } from "./helper-types.ts"
export { modelFacts, costOf, modelFrom, type ModelFacts, type ReplyCounts, type StartChoice } from "./models.ts"
export { handover, type Handover, type HandoverOptions } from "./handover.ts"

// The requests answered
export { conversationHandlers, movedSays, type ServeOptions } from "./serve.ts"

// Finding conversations: of all accounts, and of the isolated sessions that reach less
export { searchConversations, extractAround, type SearchCandidate, type HitRow } from "./search.ts"
export { findConversation, findClaude, findCodex, findHelper, journalOf, codexHomeOf, listLessReach, type Homes, type LessReachPlace, type LessReachRecord, type KeptConversation, threadOf } from "./locate.ts"
export { accountOf, rowName, type AccountOfSession, type AccountHere } from "./accounts.ts"
export { findConversations, listConversations, cameFrom, type ListedConversation } from "./list.ts"

export { eachOf } from "./few.ts"
export { Finder, type FinderOptions, type HistoryDay, type Located } from "./finding.ts"

export { mask, clean, cleanName, cut, shortText, HIDDEN } from "./guard.ts"
