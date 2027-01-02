/**
 * The file the shell line sources, for bash and zsh (DESIGN §9.2, SAFETY NS-7): two functions, `claude` and `codex`. The host writes it into the
 * program's install folder when the owner turns the line on; `block.ts` puts what sources it into the shell's own files.
 *
 * Everything it runs is named by an absolute path fixed when it was made: Node, the client, the server's socket and each agent. Nothing is looked
 * up in the current folder or taken from a variable a folder could set. Whatever is wrong, the agent starts as without it.
 */
import path from "node:path"
import { fileURLToPath } from "node:url"
import { resetSequence } from "../berth/sequences.ts"
import { AGENTS_COMMAND, COMMAND_SAYS, BERTH_VARIABLE, SEALED_VARIABLE } from "../names.ts"
import { CLAUDE_NOT_HELD, CODEX_NOT_HELD, casesOf, quoted } from "./words.ts"

export interface ShellFileOptions {
  /** Each agent as it was found (absolute, a link left as it is, so that an update of it is followed). Without one, no function for it. */
  agents: { claude?: string; codex?: string }
  /** The server's socket for this (`openShellDoor`). */
  door: string
  /** The Node that runs the server; this one by default. */
  node?: string
}

const HOLD_MAIN = fileURLToPath(new URL("./hold-main.ts", import.meta.url))

/** What puts a terminal back when the client couldn't, for `printf %b`. */
const RESET = resetSequence(true).replaceAll("\x1b", "\\033")

export function shellFile(o: ShellFileOptions): string {
  const node = o.node ?? process.execPath
  for (const p of [node, o.door, o.agents.claude, o.agents.codex]) {
    if (p !== undefined && (!path.isAbsolute(p) || /[\0\r\n]/.test(p))) throw new Error("shell file: every path must be absolute and on one line")
  }
  const fn = (name: "claude" | "codex", program: string): string => `
case "$(typeset -f ${name} 2>/dev/null)" in
  '' | *__nebrio_agent*)
    function ${name} {
      __nebrio_agent ${name} ${quoted(program)} "$@"
    } ;;
esac`
  return `# claude and codex typed here can be used from your phone too. Made by \`nebrio shell on\`; \`nebrio shell off\` takes it out.
# If anything is wrong, or the server is off, they start as they always did. \`command claude\` goes round this.

# Whether these arguments only ask something, or are a command that holds no conversation here.
function __nebrio_not_held {
  local name="$1" word value="" first=yes
  shift
  for word in "$@"; do
    # An option's value is no first word; one that may be left out has been, where another option stands in its place.
    if [ -n "$value" ]; then
      case "$word" in
        -*) value="" ;;
        *) if [ "$value" = yes ]; then value=""; fi; continue ;;
      esac
    fi
    case "$name" in
      claude)
        case "$word" in
          ${casesOf(CLAUDE_NOT_HELD)}
        esac ;;
      codex)
        case "$word" in
          ${casesOf(CODEX_NOT_HELD)}
        esac ;;
    esac
  done
  return 1
}

# The agent as without Nebrio: where it was when this was made, else where PATH said when this shell began, else where it says now; never
# in a folder PATH names by a relative name, such as the one you happen to be in.
__nebrio_path="\${PATH-}"
function __nebrio_plainly {
  local name="$1" program="$2" rest="\${__nebrio_path-}:\${PATH-}:" folder
  shift 2
  if [ -f "$program" ] && [ -x "$program" ]; then
    "$program" "$@"
    return
  fi
  while [ -n "$rest" ]; do
    folder="\${rest%%:*}"
    rest="\${rest#*:}"
    case "$folder" in
      /*) if [ -f "$folder/$name" ] && [ -x "$folder/$name" ]; then
        "$folder/$name" "$@"
        return
      fi ;;
    esac
  done
  printf '%s\\n' "$name: not found" >&2
  return 127
}

function __nebrio_agent {
  local name="$1" program="$2" held="" code=0 tty
  shift 2
  case "$-" in
    *i*) ;;
    *) __nebrio_plainly "$name" "$program" "$@"; return ;;
  esac
  if [ -n "\${${BERTH_VARIABLE}-}\${${SEALED_VARIABLE}+sealed}\${TMUX-}\${STY-}" ] || [ "\${TERM:-dumb}" = dumb ] ||
    ! [ -t 0 ] || ! [ -t 1 ] || ! [ -t 2 ] || ! [ -S ${quoted(o.door)} ] || ! [ -O ${quoted(o.door)} ] ||
    ! [ -x ${quoted(node)} ] || ! [ -f "$program" ] || ! [ -x "$program" ] || __nebrio_not_held "$name" "$@"; then
    __nebrio_plainly "$name" "$program" "$@"
    return
  fi
  # The client says "held" on descriptor 3 once the agent runs, until when nothing has been started, and "over" when it has put the terminal back.
  tty="$(/bin/stty -g 2>/dev/null)"
  {
    held="$(NEBRIO_NODE_OPTIONS="\${NODE_OPTIONS+=$NODE_OPTIONS}" NODE_OPTIONS= ${quoted(node)} --no-warnings ${quoted(HOLD_MAIN)} ${quoted(o.door)} "$name" "$program" -- "$@" 3>&1 1>&4 4>&-)" || code=$?
  } 4>&1
  case "$held" in
    heldover) return "$code" ;;
    held)
      # The client was killed: the agent goes on, and only the terminal must be put back.
      printf '%b\\n' '${RESET}' >&2
      [ -z "$tty" ] || /bin/stty "$tty" 2>/dev/null
      printf '%s\\n' ${quoted(`${COMMAND_SAYS}this view was ended from outside, the agent wasn't. \`${AGENTS_COMMAND}\` shows it.`)} >&2
      return "$code" ;;
  esac
  __nebrio_plainly "$name" "$program" "$@"
}
${o.agents.claude !== undefined ? fn("claude", o.agents.claude) + "\n" : ""}${o.agents.codex !== undefined ? fn("codex", o.agents.codex) + "\n" : ""}`
}
