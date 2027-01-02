/**
 * What the isolated sessions sign in from: volumes of the container program's, one for each agent of each server (DESIGN §10.21, STORAGE §2.9), so that
 * two servers with one container program never share it. The box makes them; the accounts open nothing of such a name, whichever server's it is.
 */
export const BOX_VOLUME_STEMS: Readonly<Record<"claude_code" | "codex", string>> = { claude_code: "nebrio-box-signin-claude", codex: "nebrio-box-signin-codex" }
/** `serverId`: this server's own, as the label `nebrio.server` has it. */
export const boxVolume = (agent: "claude_code" | "codex", serverId: string): string => `${BOX_VOLUME_STEMS[agent]}-${serverId}`
