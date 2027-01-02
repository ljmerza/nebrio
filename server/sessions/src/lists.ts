/**
 * Command lines of the agents that are no session: `contract/LISTS.md` §3, looked at on 2026-12-24. By the alphabet, options first; beside
 * each where it was seen. A first word that isn't here is taken for a prompt, as the agents themselves do, so it is a session.
 *
 * What a new version adds is looked for before every release.
 */

/** `reference`: its own reference on the web, read 2026-12-24 (it names no version). `2.1.357`: its `--help`. */
export const CLAUDE_NO_SESSION = {
  options: [
    "--background", // reference
    "--bg", // reference
    "--desktop", // reference
    "--help", // 2.1.357
    "-h", // 2.1.357
    "--init-only", // reference
    "--print", // reference
    "-p", // reference
    "--version", // reference; also recorded on 2.1.345
    "-v", // reference
  ],
  words: [
    "accept-program", // 2.1.357
    "agents", // 2.1.357
    "attach", // 2.1.357: shows a job the server knows already
    "auth", // 2.1.357
    "auto-mode", // 2.1.357
    "daemon", // reference
    "doctor", // 2.1.357
    "gateway", // 2.1.357
    "import", // 2.1.357
    "install", // 2.1.357
    "kill", // 2.1.357
    "logs", // 2.1.357
    "mcp", // 2.1.357
    "plugin", // 2.1.357
    "plugins", // 2.1.357
    "purge", // 2.1.357
    "rc", // reference: the short form of `remote-control`, which lets another place type
    "remote-control", // reference
    "respawn", // 2.1.357
    "rm", // 2.1.357
    "self-hosted-agent-proxy", // reference
    "self-hosted-runner", // reference
    "setup-token", // 2.1.357
    "stop", // 2.1.357
    "ultrareview", // 2.1.357
    "update", // 2.1.357
    "upgrade", // 2.1.357
  ],
} as const

/** `source`: that of 0.164.0 (`rust-v0.164.0`). */
export const CODEX_NO_SESSION = {
  options: [
    "--help", // clap, the parser its source builds on, gives every command both this and `-h`
    "-h", // clap, as `--help`
    "--remote", // 0.164.0
    "--version", // 0.163.0, 0.164.0
    "-V", // clap's short form of `--version`
  ],
  words: [
    "a", // source: the short form of `apply`
    "agents", // source
    "app", // source
    "app-server", // source
    "apply", // source
    "archive", // source
    "cloud", // source
    "cloud-tasks", // source: the other name of `cloud`
    "completion", // source
    "debug", // source
    "delete", // source
    "doctor", // source
    "e", // source: the short form of `exec`
    "exec", // source
    "exec-server", // source
    "execpolicy", // source, hidden from its help
    "features", // source
    "help", // source
    "login", // source
    "logout", // source
    "mcp", // source
    "migrate-nfs-db", // source; not in 0.163.0
    "migrate-rollouts", // source
    "plugin", // source
    "queue", // source
    "remote-control", // source
    "responses-api-proxy", // source, hidden from its help
    "review", // source
    "sandbox", // source
    "stdio-to-uds", // source, hidden from its help
    "tcp-tunnel", // source, hidden from its help
    "unarchive", // source
    "update", // source
  ],
} as const

/** Copilot's: LISTS §3 has none, so these are only the usual ones, not looked up on any version. What is not here is taken for a run. */
export const COPILOT_NO_SESSION: { options: readonly string[]; words: readonly string[] } = {
  options: ["--help", "-h", "--version", "-v"],
  words: ["help", "init", "login", "logout", "mcp", "plugin", "update", "version"],
}

/** Of those above, the ones with which another program has the agent work: a conversation is written that isn't a person's. */
export const RUNS_FOR_A_PROGRAM: { claude_code: readonly string[]; codex: readonly string[] } = {
  claude_code: ["--print", "-p"],
  codex: ["e", "exec", "review"],
}

/** Codex's words that pick up or copy a conversation: a session, whose id stands behind the word (LISTS §3). */
export const CODEX_PICKS_UP = ["fork", "resume"] as const
