/** Names of Nebrio's own that this program puts on a computer or reads from its environment (DESIGN §10.1, §11.1). */
export const HOST = "nebrio-host"
/** The command and its short name. */
export const COMMAND = "nebrio"
export const SHORT_COMMAND = "nb"
export const SYSTEMD_UNIT = `${HOST}.service`
export const LABEL_ON_MAC = "io.github.ljmerza.nebrio.host"

/**
 * The server that `nebrio setup --beside` makes, next to a Nebrio that stays for now. All it has is its own and is called by the same word more, so that
 * whoever comes upon a folder, a service or the command knows which of the two it is.
 */
export const BESIDE_OPTION = "--beside"
export const HOST_BESIDE = `${HOST}-beside`
export const COMMAND_BESIDE = `${COMMAND}-beside`
export const SYSTEMD_UNIT_BESIDE = `${HOST_BESIDE}.service`
export const LABEL_ON_MAC_BESIDE = `${LABEL_ON_MAC}.beside`
export const hostName = (beside: boolean | undefined): string => (beside ? HOST_BESIDE : HOST)
export const commandName = (beside: boolean | undefined): string => (beside ? COMMAND_BESIDE : COMMAND)
export const VERSION_FILE = "version.json"
/** In the state folder. */
export const SERVER_LOG = `log/${HOST}.log`
export const INSTALLED_FILE = "installed.json"
export const SETUP_NOTES_FILE = "setup-notes.json"
export const OLDER_FILE = "older-program.json"

/** Names the state folder: chosen by the person, or handed to a session by the server that holds it. */
export { STATE_VARIABLE } from "../../terminals/src/names.ts"
/** An agent's program by its whole path, or `none`. */
export const CLAUDE_VARIABLE = "NEBRIO_CLAUDE"
export const CODEX_VARIABLE = "NEBRIO_CODEX"
/** The address phones shall use, where the computer can't know it: a container (DESIGN §11.6). */
export const PHONE_ADDRESS_VARIABLE = "NEBRIO_PHONE_ADDRESS"
/** What others made that is in this program: the release brings it in the program's folder. */
export const NOTICES_FILE = "NOTICES"
