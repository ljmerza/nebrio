/** Setup and upkeep: what the host and the other parts use. NOTES.md says how. */
export { createUpkeep, type Upkeep, type UpkeepOptions } from "./upkeep.ts"
export { detectInstall, type Installation } from "./upkeep/self-update.ts"
export { upkeepWords, type UpkeepNotice } from "./notices.ts"
export { lookAtProcesses } from "./processes.ts"
export type { SpeechOptions } from "./speech/service.ts"
export type { AccountFolder, AccountFolders, AccountPaths, FolderJudge, Log, RunningSession, SessionToolServers, Switched, ToolServerReading, Where } from "./ports.ts"
