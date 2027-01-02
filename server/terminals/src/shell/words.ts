/**
 * LISTS §3: what never becomes a held session. A call of an agent's own program that, by its documented command line, holds no conversation in this
 * terminal starts plainly; everything else is held, an unknown first word too, which the agents themselves take for a prompt. Options first, then
 * first words, by the alphabet; beside each what it was seen on. A source on the network couldn't be opened again from here, so its date is the
 * list's. What a new version adds is looked for before every release.
 */
export interface NotHeld {
  /** Anywhere before a `--`. */
  options: readonly string[]
  /** Only as the first word that isn't an option. */
  firstWords: readonly string[]
  /** Options whose next word is their value, and so not a first word (recorded). */
  takeValue: readonly string[]
  /** Those that take every word up to the next option: none of them is a first word. */
  takeWords: readonly string[]
}

export const CLAUDE_NOT_HELD: NotHeld = {
  options: [
    "--background", // public CLI reference (code.claude.com/docs/en/cli-reference), read 2026-12-24
    "--bg", // the same
    "--desktop", // the same
    "--help", // Claude Code 2.1.357, its --help
    "--init-only", // public CLI reference (code.claude.com/docs/en/cli-reference), read 2026-12-24
    "--print", // the same
    "--version", // public CLI reference (code.claude.com/docs/en/cli-reference), read 2026-12-24; also recorded on 2.1.345
    "-h", // Claude Code 2.1.357, its --help
    "-p", // public CLI reference (code.claude.com/docs/en/cli-reference), read 2026-12-24
    "-v", // the same
  ],
  firstWords: [
    "accept-program", // Claude Code 2.1.357, its --help
    "agents", // the same
    "attach", // the same
    "auth", // the same
    "auto-mode", // the same
    "daemon", // public CLI reference (code.claude.com/docs/en/cli-reference), read 2026-12-24
    "doctor", // Claude Code 2.1.357, its --help
    "gateway", // the same
    "import", // the same
    "install", // the same
    "kill", // the same
    "logs", // the same
    "mcp", // the same
    "plugin", // the same
    "plugins", // the same
    "purge", // the same
    "rc", // public CLI reference (code.claude.com/docs/en/cli-reference), read 2026-12-24
    "remote-control", // the same
    "respawn", // Claude Code 2.1.357, its --help
    "rm", // the same
    "self-hosted-agent-proxy", // public CLI reference (code.claude.com/docs/en/cli-reference), read 2026-12-24
    "self-hosted-runner", // the same
    "setup-token", // Claude Code 2.1.357, its --help
    "stop", // the same
    "ultrareview", // the same
    "update", // the same
    "upgrade", // the same
  ],
  takeValue: [
    "--effort", "--input-format", "--model", "--name", "--output-format", "--permission-mode", "--resume", "--session-id", "--settings", "-r",
  ],
  takeWords: ["--add-dir", "--allowed-tools", "--allowedTools", "--disallowed-tools", "--disallowedTools", "--mcp-config"],
}

export const CODEX_NOT_HELD: NotHeld = {
  options: [
    "--help", // clap, the parser its source builds on, gives every command both this and `-h`
    "--remote", // Codex 0.164.0
    "--version", // Codex 0.163.0 and 0.164.0
    "-V", // clap's short form of `--version`
    "-h", // clap, as `--help`
  ],
  firstWords: [
    "a", // Codex 0.164.0, its source (rust-v0.164.0)
    "agents", // the same
    "app", // the same
    "app-server", // the same
    "apply", // the same
    "archive", // the same
    "cloud", // the same
    "cloud-tasks", // the same
    "completion", // the same
    "debug", // the same
    "delete", // the same
    "doctor", // the same
    "e", // the same
    "exec", // the same
    "exec-server", // the same
    "execpolicy", // Codex 0.164.0, its source (rust-v0.164.0), hidden from its help
    "features", // Codex 0.164.0, its source (rust-v0.164.0)
    "help", // the same
    "login", // the same
    "logout", // the same
    "mcp", // the same
    "migrate-nfs-db", // Codex 0.164.0, its source (rust-v0.164.0); not in 0.163.0
    "migrate-rollouts", // Codex 0.164.0, its source (rust-v0.164.0)
    "plugin", // the same
    "queue", // the same
    "remote-control", // the same
    "responses-api-proxy", // Codex 0.164.0, its source (rust-v0.164.0), hidden from its help
    "review", // Codex 0.164.0, its source (rust-v0.164.0)
    "sandbox", // the same
    "stdio-to-uds", // Codex 0.164.0, its source (rust-v0.164.0), hidden from its help
    "tcp-tunnel", // the same
    "unarchive", // Codex 0.164.0, its source (rust-v0.164.0)
    "update", // the same
  ],
  takeValue: [
    "--add-dir", "--ask-for-approval", "--cd", "--config", "--disable", "--enable", "--local-provider", "--model", "--profile",
    "--remote-auth-token-env", "--sandbox", "-C", "-a", "-c", "-m", "-p", "-s",
  ],
  takeWords: ["--image", "-i"], // one or more files
}

/** Any text as one word of the shell, never read as anything else. */
export function quoted(s: string): string {
  return `'${s.replaceAll("'", `'\\''`)}'`
}

/**
 * The part of a shell's `case "$word" in` that knows one agent's list. The shell has `first` set until a first word was seen, and `value` after an
 * option that takes one: `more` where it takes every word up to the next option.
 */
export function casesOf(n: NotHeld): string {
  return `--) return 1 ;;
          ${n.options.flatMap((o) => (o.startsWith("--") ? [o, `${o}=*`] : [o])).join(" | ")}) return 0 ;;
          ${n.takeValue.join(" | ")}) value=yes ;;
          ${n.takeWords.join(" | ")}) value=more ;;
          -*) ;;
          ${n.firstWords.join(" | ")}) if [ -n "$first" ]; then return 0; fi ;;
          *) first="" ;;`
}
