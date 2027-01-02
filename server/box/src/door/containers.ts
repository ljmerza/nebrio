/**
 * The two containers of an isolated session with a door, and the third, short-lived one that looks at them (DESIGN §10.13, §10.15): what Docker is asked for, and whether what it made is that and nothing more.
 *
 *   <name>-net    the porch: `--network none`, the only one with the door's socket
 *   <name>        the agent's: `--network container:<the porch>`, no right and no socket
 *   <name>-count  counts what the session wrote when it is asked, by its sizes alone: no network, nothing of the session's in it, and its places read-only
 *   <name>-look   the check's program, in the same network, gone when it has answered
 */
import fs from "node:fs"
import { CLAUDE_IN, containerName, HOME_IN, labelArgs, mountArg, OURS_IN, SOCK_IN, USER_IN, type Folder } from "../container.ts"
import { storesEnv, storesIn } from "../stores.ts"
import { MAKER_PORT, PROXY_PORT } from "./door.ts"
import { insideOf, isRead, narrow, type Kind, type Maker, type Way } from "./maker.ts"

export const porchName = (name: string): string => `${name}-net`
export const lookName = (name: string): string => `${name}-look`
export const countName = (name: string): string => `${name}-count`

/** What setup.py puts into the agent's new folder: read there by the session's user, as nothing there is root. */
export const HANDED_IN = "/etc/nebrio/handed.json"
/** The MCP servers of this start and the settings on top of all, from outside and read-only. */
export const STRICT_TOOLS_IN = "/etc/nebrio/tools.json"
export const TOP_IN = "/etc/nebrio/settings.json"
/** Codex's program, its folder there, and the one file it keeps its sign-in in. */
export const CODEX_PROGRAM_IN = "/opt/codex/codex"
export const CODEX_FOLDER_IN = `${HOME_IN}/.codex`
export const CODEX_SIGN_IN_FILE = "auth.json"
const CODEX_RULES_IN = "/etc/codex"
/** A conversation that is put back (image/codex.py). */
const CODEX_BEFORE_IN = "/run/nebrio-before"
const RESOLV_IN = "/etc/resolv.conf"
/** The packages of its own lock files, read-only. */
export const PACKAGES_IN = "/run/packages"

/** The one file of Claude Code's folder that all isolated sessions share: what the agent itself keeps its sign-in in. */
export const SIGN_IN_FILE = ".credentials.json"
/** No sign-in is a hundredth of it: a file beyond that is something a session wrote there. */
export const SIGN_IN_MOST = 1024 * 1024

/** The agent's folder inside. Nothing here opens a volume: it is a name in a mount. */
export type AgentFolder =
  /** A session of Claude Code: a volume of its own, whole, with what comes from outside over it. */
  | {
      kind: "claude"
      volume: string
      /** Where its conversations are written: a folder of the server's, which reads them there (mirror.ts). */
      projects: string
      /** The person's instructions, skills and the like as `put` names them in this folder: each mounted over its place, read-only. */
      person: string
      put: string[]
      toolsFile: string
      topFile: string
      /** The volume with the isolated sessions' one sign-in file; left out: a key of the person's own, which stays outside. */
      box?: string
    }
  /** One command of Claude Code's own: an empty folder of this one time, with the sign-in file in it. */
  | { kind: "claude_once"; dir: string; box: string }
  /** Codex: its folder, with the one file of its box in it. */
  | {
      kind: "codex"
      /** The session's own volume, whole; left out: an empty folder that goes with the container. */
      volume?: string
      /** Left out: it only has to say its version. */
      box?: string
      /** The folder of an organisation's rules for Codex, where there is one: as it stands, read-only. */
      rules?: string
      /** The server's copy of its conversation, read-only, to be put into a folder that begins anew. */
      before?: string
    }

export interface DoorSpec {
  name: string
  /** By its id: the very image, whatever a name points to meanwhile. */
  image: string
  /** Left out: one command with no session. */
  sessionId?: string
  kind: Kind
  uid: number
  gid: number
  home: string
  folder: string
  folders: Folder[]
  gitGuards: string[]
  /** The agent's program on this computer. */
  program: string
  agent: AgentFolder
  handedFile?: string
  /** An organisation's own rules, each file where the agent looks for it, as it stands. */
  org?: [from: string, to: string][]
  /** Files laid over some of its folder's, read-only. */
  over?: [from: string, to: string][]
  /** Where its package tools keep what they fetch (stores.ts). */
  storesDir?: string
  /** Where what it wrote is counted into (own-count.ts); left out: one command with no session. */
  countDir?: string
  /** What it may change, as it is counted: `since`: when a folder that was there before was given to it, 0 for a copy. */
  counted?: { path: string; since: number }[]
  /** The most memory its container may have, in GB; left out: no limit. */
  memoryGb?: number
  /** The folder with the door's and the hooks' sockets: for the porch alone. */
  sockDir: string
  /** What names the porch's own name server, for both. */
  resolvFile: string
  /** The group of the kernel's tree both go into, beside the person's programs. */
  parent?: string
  /** Cargo's source on the porch, when it has one. */
  cargo?: string
  /** Its own view of the packages kept, a folder of the server's. */
  packages?: string
  /** It has a browser, which runs as this user: none of this computer's that owns anything here. */
  web?: number
  /** Whose words its agent speaks with to which maker. */
  way: Way
  maker: Maker
}

// ---- Sizes. A container that reaches one is slowed or refused more; none can take the computer from the person.

/** No swap, which would slow the person's own programs; and where memory runs out all the same, the kernel ends one of these first and none of the person's (SAFETY TS-161). */
const FIRST_TO_GO = ["--oom-score-adj", "500"]
const memoryOf = (gb: number | undefined): string[] => (gb === undefined ? FIRST_TO_GO : ["--memory", `${gb}g`, "--memory-swap", `${gb}g`, ...FIRST_TO_GO])
/** Half of a usual computer's eight, and less while others wait (giving way, isolated.ts). */
export const AGENT_CPUS = 4
/** A build with its compilers side by side; a program that only copies itself ends here. */
const AGENT_PROCESSES = "1024"
/** In memory, so nothing of it stays: a build's own files; what programs leave in the other place for such; the home with its settings only, as what is fetched goes to the disk (stores.ts). */
const TMP_GB = 2
const VAR_TMP_SIZE = "256m"
const HOME_SIZE = "512m"
/** The browser's profile: some hundred pages with their pictures. */
const WEB_SIZE = "1g"
/** The porch passes bytes on and keeps none. */
const PORCH_MEMORY = "256m"
const PORCH_PROCESSES = "64"
/** One command of the agent's own that asks or signs in. */
const ONCE_MEMORY = "2g"
const ONCE_PROCESSES = "256"
/** A few system tools that touch one file. */
const SHELL_MEMORY = "64m"
const SHELL_PROCESSES = "32"
const FILES_OPEN = "1024:1024"
/** Each connection of the session's is two of the porch's. */
const PORCH_FILES_OPEN = "4096:4096"

/** What the porch needs to turn every connection to itself; never the agent's. */
export const PORCH_CAPS = ["NET_ADMIN", "SETUID", "SETGID", "SETPCAP"]
const porchCaps = (k: Kind): string[] => (narrow(k) ? [] : PORCH_CAPS)
const userOf = (s: DoorSpec): string => `${s.uid}:${s.gid}`
const porchUser = (s: DoorSpec): string => (narrow(s.kind) ? userOf(s) : "0:0")

/**
 * The browser's user, never the session's. The number stands in the gap between those a Linux gives to people (up to 60000) and those systemd lends to
 * services while they run (from 61184), so on the computer itself it is nobody.
 */
export const webUser = (uid: number, gid: number): number => [61000, 61001, 61002].find((n) => n !== uid && n !== gid)!
/** The browser's keeper is started as another user by the container's first program, which then is the session's user itself:
 *  nothing that runs afterwards has any of it (DESIGN §10.19). Without a browser: no right at all. */
export const WEB_CAPS = ["SETUID", "SETGID", "SETPCAP"]
const agentCaps = (s: DoorSpec): string[] => (s.web === undefined ? [] : WEB_CAPS)
const agentUser = (s: DoorSpec): string => (s.web === undefined ? userOf(s) : "0:0")

const HARD = ["--cap-drop", "ALL"]
const HARD2 = ["--security-opt", "no-new-privileges", "--security-opt", "apparmor=docker-default", "--read-only"]
/** The lowest share of the processor and of the disk there is (DESIGN §10.13 "Coming last"). */
const LAST = ["--cpu-shares", "2", "--blkio-weight", "10"]
const parentOf = (s: DoorSpec): string[] => (s.parent !== undefined ? ["--cgroup-parent", s.parent] : [])

/** `file`: `from` is the name of a volume of Docker's, not a place on this computer, and this the one file of it that is mounted. */
type Mount = [from: string, to: string, readOnly: boolean, file?: string]
/** In a `Mount`: all of that volume. */
const WHOLE = ""
const porchMounts = (s: DoorSpec): Mount[] => [[s.sockDir, SOCK_IN, true], [s.resolvFile, RESOLV_IN, true]]
function agentFolder(s: DoorSpec): Mount[] {
  const at = `${s.home}/.claude`
  const a = s.agent
  if (a.kind === "codex") return [...(a.volume !== undefined ? [[a.volume, CODEX_FOLDER_IN, false, WHOLE] satisfies Mount] : []), ...(a.box !== undefined ? [[a.box, `${CODEX_FOLDER_IN}/${CODEX_SIGN_IN_FILE}`, false, CODEX_SIGN_IN_FILE] satisfies Mount] : []), ...(a.rules !== undefined ? [[a.rules, CODEX_RULES_IN, true] satisfies Mount] : []), ...(a.before !== undefined ? [[a.before, CODEX_BEFORE_IN, true] satisfies Mount] : [])]
  if (a.kind === "claude_once") return [[a.dir, at, false], [a.box, `${at}/${SIGN_IN_FILE}`, false, SIGN_IN_FILE]]
  return [
    [a.volume, at, false, WHOLE], [a.projects, `${at}/projects`, false], ...a.put.map((n): Mount => [`${a.person}/${n}`, `${at}/${n}`, true]),
    ...(a.box !== undefined ? [[a.box, `${at}/${SIGN_IN_FILE}`, false, SIGN_IN_FILE] satisfies Mount] : []), [a.toolsFile, STRICT_TOOLS_IN, true], [a.topFile, TOP_IN, true],
  ]
}
const isCodex = (s: DoorSpec): boolean => s.agent.kind === "codex"
const programIn = (s: DoorSpec): string => (isCodex(s) ? CODEX_PROGRAM_IN : CLAUDE_IN)
const rulesOf = (s: DoorSpec): Mount[] => (s.org ?? []).map(([a, b]): Mount => [a, b, true])
function agentMounts(s: DoorSpec): Mount[] {
  return [
    [s.program, programIn(s), true], ...agentFolder(s), ...(s.storesDir !== undefined ? [[s.storesDir, storesIn(s.home), false] satisfies Mount] : []),
    ...(s.handedFile !== undefined ? [[s.handedFile, HANDED_IN, true] satisfies Mount] : []), ...rulesOf(s), [s.resolvFile, RESOLV_IN, true],
    ...s.folders.map((f): Mount => [f.path, f.path, !f.writable]), ...s.gitGuards.map((g): Mount => [g, g, true]), ...(s.over ?? []).map(([from, to]): Mount => [from, to, true]),
    ...(s.packages !== undefined ? [[s.packages, PACKAGES_IN, true] satisfies Mount] : []),
  ]
}
/** A volume that isn't there would be made by the mount, empty: whoever starts one asks for it first. */
const volumeArg = (name: string, dst: string, readOnly = false): string => mountArg(name, dst, readOnly).replace("type=bind", "type=volume")
const mounts = (m: Mount[]): string[] => m.flatMap(([a, b, ro, file]) => ["--mount", file === WHOLE ? volumeArg(a, b) : file !== undefined ? `${volumeArg(a, b)},volume-subpath=${file}` : mountArg(a, b, ro)])
const vars = (env: Record<string, string>): string[] => Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`])

/** What the containers are called from inside; the porch answers for it (porch.py). */
const OWN_NAME = USER_IN
export function porchArgs(s: DoorSpec, tag: string): string[] {
  return [
    "run", "-d", "--name", porchName(s.name), "--hostname", OWN_NAME,
    // Without a network Docker writes no line for its own name; the containers that join this one have the same file.
    "--add-host", `${OWN_NAME}:127.0.0.1`, "--init", "--runtime", "runc", "--network", "none",
    ...HARD, ...porchCaps(s.kind).flatMap((c) => ["--cap-add", c]), ...HARD2, ...parentOf(s), ...LAST,
    "--user", porchUser(s), "--tmpfs", "/tmp:rw,nosuid,nodev,noexec,size=1m,mode=1777",
    "--memory", PORCH_MEMORY, "--memory-swap", PORCH_MEMORY, "--pids-limit", PORCH_PROCESSES, "--cpus", "1", "--ulimit", "core=0", "--ulimit", `nofile=${PORCH_FILES_OPEN}`, "--log-driver", "none",
    // Its name server listens on the usual port without any right.
    "--sysctl", "net.ipv6.conf.all.disable_ipv6=1", "--sysctl", "net.ipv4.ip_unprivileged_port_start=0",
    ...labelArgs(tag, s.sessionId), "--entrypoint", `${OURS_IN}/porch.sh`,
    ...vars(narrow(s.kind) ? {} : { NEBRIO_BOX_ALL: "1", NEBRIO_BOX_UID: `${s.uid}`, NEBRIO_BOX_GID: `${s.gid}` }),
    ...vars(s.web === undefined ? {} : { NEBRIO_BOX_WEB: "1" }),
    ...mounts(porchMounts(s)), s.image,
  ]
}

/** Where the counter finds what it counts, and where it writes the count down. */
const COUNT_IN = "/count"
const COUNT_OUT = "/run/count"
/** Counting 200,000 files takes 12 MB, and nothing in between; this is for folders with a million others in them. */
const COUNT_MEMORY = "256m"
/** Each folder on the way down is held open while its own are counted. */
const COUNT_FILES_OPEN = "65536:65536"
/** Handed in with the start and not in the image: a session that a server from before began goes on in the image of that one. */
const COUNTS = fs.readFileSync(new URL("./count.py", import.meta.url), "utf8")
const COUNTS_WHEN_ASKED = fs.readFileSync(new URL("./count.sh", import.meta.url), "utf8")

/**
 * What counts beside a session (DESIGN §10.33). Root, on a disk it can't write to and for programs of ours alone, with two rights: to look into
 * folders their owner shut, and at what other programs hold open. The only other programs it sees are the session's, whose container it shares that with. It has the usual share of the processor: one that waits behind the session would count as failing.
 */
export function countArgs(s: DoorSpec, tag: string): string[] {
  const a = s.agent
  const volume = "volume" in a ? a.volume : undefined
  const box = "box" in a ? a.box : undefined
  const file = a.kind === "codex" ? CODEX_SIGN_IN_FILE : SIGN_IN_FILE
  // Never the first to fill a new volume: that is the agent's, whose user it is to belong to.
  const seen = (m: string): string => `${m},volume-nocopy`
  const also = [...(a.kind === "claude" ? [[a.projects, "projects"]] : []), ...(s.storesDir !== undefined ? [[s.storesDir, "stores"]] : [])] as [string, string][]
  const work = (s.counted ?? []).map((c, i) => ({ ...c, at: `${COUNT_IN}/work${i}` }))
  return [
    "run", "-d", "--name", countName(s.name), "--pid", `container:${s.name}`, "--runtime", "runc", "--network", "none", ...HARD, "--cap-add", "DAC_READ_SEARCH", "--cap-add", "SYS_PTRACE", ...HARD2, ...parentOf(s),
    "--user", "0:0", "--memory", COUNT_MEMORY, "--memory-swap", COUNT_MEMORY, "--pids-limit", "16", "--cpus", "1", "--ulimit", "core=0", "--ulimit", `nofile=${COUNT_FILES_OPEN}`, "--log-driver", "none",
    ...labelArgs(tag, s.sessionId), "--entrypoint", "/bin/sh",
    ...(volume !== undefined ? ["--mount", seen(volumeArg(volume, `${COUNT_IN}/own`, true))] : []),
    ...(box !== undefined ? ["--mount", `${seen(volumeArg(box, `${COUNT_IN}/signin`, true))},volume-subpath=${file}`] : []),
    ...mounts([...also.map(([from, n]): Mount => [from, `${COUNT_IN}/${n}`, true]), ...work.map((w): Mount => [w.path, w.at, true]), [s.countDir!, COUNT_OUT, false]]), "-w", "/", s.image,
    "-c", COUNTS_WHEN_ASKED, "sh", COUNTS, COUNT_OUT, ...(volume !== undefined ? [`own=${COUNT_IN}/own`] : []), ...also.map(([, n]) => `also=${COUNT_IN}/${n}`), ...work.map((w) => `work=${w.since}:${w.at}`), ...(box !== undefined ? [`signin=${COUNT_IN}/signin`] : []), "open=/proc",
  ]
}

export function agentArgs(s: DoorSpec, tag: string, porchId: string): string[] {
  const own = `uid=${s.uid},gid=${s.gid}`
  return [
    "run", "-d", "--name", s.name, "--init", "--runtime", "runc", "--network", `container:${porchId}`,
    ...HARD, ...agentCaps(s).flatMap((c) => ["--cap-add", c]), ...HARD2, ...parentOf(s), ...LAST,
    "--user", agentUser(s), "--tmpfs", `/tmp:rw,nosuid,nodev,size=${Math.min(TMP_GB * 1024, (s.memoryGb ?? 2 * TMP_GB) * 512)}m,mode=1777`, "--tmpfs", `/var/tmp:rw,nosuid,nodev,size=${VAR_TMP_SIZE},mode=1777`,
    "--tmpfs", `${s.home}:rw,nosuid,nodev,size=${HOME_SIZE},mode=${s.web === undefined ? "0755" : "0700"},${own}`,
    // The browser's profile is here and nowhere else: made for this session, gone with the container.
    ...(s.web === undefined ? [] : ["--tmpfs", `/run/web:rw,nosuid,nodev,noexec,size=${WEB_SIZE},mode=0700,uid=${s.web},gid=${s.web}`]),
    ...memoryOf(s.memoryGb), "--pids-limit", AGENT_PROCESSES, "--cpus", String(AGENT_CPUS), "--ulimit", "core=0", "--ulimit", `nofile=${FILES_OPEN}`, "--log-driver", "none",
    ...labelArgs(tag, s.sessionId), "--entrypoint", `${OURS_IN}/agent.sh`,
    ...vars({
      NEBRIO_BOX_HOME: s.home, NEBRIO_BOX_CWD: s.folder, NEBRIO_BOX_UID: `${s.uid}`, NEBRIO_BOX_GID: `${s.gid}`, NEBRIO_BOX_FOLDERS: JSON.stringify(s.folders.map((f) => f.path)),
      ...(narrow(s.kind) ? { NEBRIO_BOX_SHUT: "1" } : {}), ...(s.web !== undefined ? { NEBRIO_BOX_WEB: `${s.web}` } : {}), ...(s.cargo !== undefined ? { NEBRIO_BOX_CARGO: s.cargo, ...(s.storesDir !== undefined ? { CARGO_HOME: storesEnv(s.home).CARGO_HOME! } : {}) } : {}),
    }),
    ...mounts(agentMounts(s)), "-w", s.folder, s.image,
  ]
}

/**
 * One command of the agent's own with the box and nothing else of anybody's (DESIGN §10.21): signing in, in a terminal; whether it is
 * signed in; signing out. Its folder is an empty one of this one time, with the box's one file in it. `lay`: what is laid into Codex's first.
 */
export function boxArgs(s: DoorSpec, tag: string, o: { network: string; terminal: boolean; /** Its input is held open, without a terminal. */ input?: boolean; seconds: string; args: string[]; env?: Record<string, string>; lay?: Laid }): string[] {
  const own = `uid=${s.uid},gid=${s.gid}`
  return [
    "run", "--rm", ...(o.terminal ? ["-i", "-t"] : o.input ? ["-i"] : []), "--name", s.name, "--init", "--runtime", "runc", "--network", o.network, ...HARD, ...HARD2, ...parentOf(s), ...LAST,
    "--user", userOf(s), "--tmpfs", "/tmp:rw,nosuid,nodev,size=256m,mode=1777", "--tmpfs", `${s.home}:rw,nosuid,nodev,size=64m,mode=0700,${own}`,
    ...(isCodex(s) ? ["--tmpfs", `${CODEX_FOLDER_IN}:rw,nosuid,nodev,size=64m,mode=0700,${own}`] : []),
    "--memory", ONCE_MEMORY, "--memory-swap", ONCE_MEMORY, "--pids-limit", ONCE_PROCESSES, "--cpus", "2", "--ulimit", "core=0", "--ulimit", `nofile=${FILES_OPEN}`, "--log-driver", "none",
    ...labelArgs(tag), "--entrypoint", "/usr/bin/timeout",
    ...vars({
      ...(isCodex(s) ? { HOME: s.home, PATH: "/opt/codex:/usr/local/bin:/usr/bin:/bin", ...o.env, ...layEnv(o.lay) }
        : { HOME: s.home, PATH: "/opt/claude:/usr/local/bin:/usr/bin:/bin", CLAUDE_CONFIG_DIR: `${s.home}/.claude`, DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" }), LANG: "C.UTF-8", USER: USER_IN,
      ...(o.terminal ? { TERM: "xterm-256color" } : {}), ...(o.network === "none" ? {} : proxyEnv()),
    }),
    ...mounts([[s.program, programIn(s), true], ...rulesOf(s), [s.resolvFile, RESOLV_IN, true], ...agentFolder(s)]), "-w", s.home, s.image,
    "--foreground", "-k", "5", o.seconds, ...(isCodex(s) ? CODEX_RUNS : [programIn(s)]), ...o.args,
  ]
}

/** What is laid into Codex's folder before it runs, as far as it isn't there. */
export interface Laid {
  dirs: readonly string[]
  files: Readonly<Record<string, string>>
}
const CODEX_PY = ["python3", "-I", `${OURS_IN}/codex.py`]
const CODEX_RUNS = [...CODEX_PY, "run", CODEX_PROGRAM_IN]
const layEnv = (lay: Laid = { dirs: [], files: {} }): Record<string, string> => ({ NEBRIO_BOX_LAY: JSON.stringify(lay), CODEX_HOME: CODEX_FOLDER_IN })
/** The next part of the one conversation Codex named (codex-copy.ts): the only call that brings anything out of a volume, and of this file alone. */
export const codexReadArgs = (sessionId: string, user: { uid: number; gid: number }, ask: string): string[] =>
  ["exec", "-u", `${user.uid}:${user.gid}`, "-w", "/", ...vars({ CODEX_HOME: CODEX_FOLDER_IN, NEBRIO_BOX_READ: ask }), containerName(sessionId), ...CODEX_PY, "read"]

/**
 * What the server's own shell does in the box's volume, the one time that has it whole (`$1`): it makes the agent's one file, empty, where
 * there is none, where something stands that isn't a file or where it is larger than any sign-in, and takes away whatever else lies there.
 * It looks at no content.
 */
const shell = (file: string): string => `set -u
cd "$1" || exit 1
umask 077
f=${file}
if [ -L "$f" ] || [ ! -f "$f" ] || [ -n "$(find "./$f" -size +${SIGN_IN_MOST / 512})" ]; then
  rm -rf "./$f"
  (set -C; : > "$f") || exit 1
fi
find . -mindepth 1 -maxdepth 1 ! -name "$f" -exec rm -rf {} + || exit 1
echo made`
const SHELL_S = "45"
export function shellArgs(s: { name: string; image: string; uid: number; gid: number; parent: string | undefined; volume: string; file: string }, tag: string): string[] {
  // Mounted where the image has a folder of the session's user: a new volume takes that folder's owner.
  const at = `${HOME_IN}/.claude`
  return [
    "run", "--rm", "--name", s.name, "--init", "--runtime", "runc", "--network", "none", ...HARD, ...HARD2, ...(s.parent !== undefined ? ["--cgroup-parent", s.parent] : []), ...LAST,
    "--user", `${s.uid}:${s.gid}`, "--memory", SHELL_MEMORY, "--memory-swap", SHELL_MEMORY, "--pids-limit", SHELL_PROCESSES, "--cpus", "1", "--ulimit", "core=0", "--log-driver", "none",
    ...labelArgs(tag), "--entrypoint", "/usr/bin/timeout", ...vars({ PATH: "/usr/bin:/bin" }), "--mount", volumeArg(s.volume, at), "-w", "/", s.image,
    "--foreground", "-k", "5", SHELL_S, "/bin/sh", "-c", shell(s.file), "sh", at,
  ]
}

/**
 * The agent asked what it asks at its first start (image/ask.py): no network, no volume, nobody's folder, and nothing of it is kept.
 * An organisation's rules are there, as they are in every session: they may be why it asks nothing of the kind.
 */
export function askArgs(s: { name: string; image: string; uid: number; gid: number; parent: string | undefined; program: string; org: [from: string, to: string][] }, tag: string, ask: object): string[] {
  return [
    "run", "--rm", "--name", s.name, "--init", "--runtime", "runc", "--network", "none", ...HARD, ...HARD2, ...(s.parent !== undefined ? ["--cgroup-parent", s.parent] : []), ...LAST,
    "--user", `${s.uid}:${s.gid}`, "--tmpfs", "/tmp:rw,nosuid,nodev,size=256m,mode=1777", "--memory", ONCE_MEMORY, "--memory-swap", ONCE_MEMORY, "--pids-limit", ONCE_PROCESSES, "--cpus", "2", "--ulimit", "core=0", "--log-driver", "none",
    ...labelArgs(tag), "--entrypoint", "/usr/bin/timeout", ...vars({ PATH: "/usr/bin:/bin", NEBRIO_BOX_ASK: JSON.stringify(ask) }),
    ...mounts([[s.program, CLAUDE_IN, true], ...s.org.map(([a, b]): Mount => [a, b, true])]), "-w", "/tmp", s.image, "-k", "5", "85", "python3", "-I", `${OURS_IN}/ask.py`,
  ]
}

/** The check's program. `ask` is what probe.py reads; the word in it is good for nothing but this look. */
export function lookArgs(s: DoorSpec, tag: string, porchId: string, ask: object): string[] {
  return [
    "run", "--rm", "--name", lookName(s.name), "--runtime", "runc", "--network", `container:${porchId}`, ...HARD, ...HARD2,
    "--user", userOf(s), "--memory", PORCH_MEMORY, "--memory-swap", PORCH_MEMORY, "--pids-limit", "128", "--log-driver", "none",
    ...labelArgs(tag, s.sessionId), "--entrypoint", `${OURS_IN}/probe.py`, ...vars({ NEBRIO_BOX_CHECK: JSON.stringify(ask) }), s.image,
  ]
}

/** Programs that take a proxy find it here; this computer's loopback, which is the porch's, is gone to straight. So is `straight`:
 *  the maker's name, where the door reads what is said to it, as a proxy would write the request anew. */
export function proxyEnv(straight?: string): Record<string, string> {
  const p = `http://127.0.0.1:${PROXY_PORT}`
  const no = ["127.0.0.1", "localhost", ...(straight !== undefined ? [straight] : [])].join()
  return { HTTP_PROXY: p, HTTPS_PROXY: p, ALL_PROXY: p, http_proxy: p, https_proxy: p, all_proxy: p, NO_PROXY: no, no_proxy: no }
}

/** What the session's terminal runs. `byName`: variables whose value comes from the terminal's own environment. */
export function doorExecArgs(s: DoorSpec, o: { env: Record<string, string>; byName: string[]; args: string[]; lay?: Laid }): string[] {
  if (isCodex(s)) {
    // Its own server speaks over its input and output: a terminal would change them.
    return [
      "exec", "-i", "-u", userOf(s), "-w", s.folder,
      ...vars({ HOME: s.home, PATH: "/opt/codex:/usr/local/bin:/usr/bin:/bin", LANG: "C.UTF-8", USER: USER_IN, SHELL: "/bin/bash", NEBRIO_SEALED: "1", ...proxyEnv(), ...(s.storesDir !== undefined ? storesEnv(s.home) : {}), ...o.env, ...layEnv(o.lay) }),
      ...o.byName.flatMap((n) => ["-e", n]), s.name, "nice", "-n", "19", "ionice", "-c", "3", "-t", ...CODEX_RUNS, ...o.args,
    ]
  }
  const read = isRead(s.way, s.kind)
  return [
    "exec", "-i", "-t", "-u", userOf(s), "-w", s.folder,
    ...vars({
      HOME: s.home, PATH: "/opt/claude:/usr/local/bin:/usr/bin:/bin", DISABLE_AUTOUPDATER: "1", LANG: "C.UTF-8", USER: USER_IN, SHELL: "/bin/bash", TERM: "xterm-256color", NEBRIO_SEALED: "1",
      ...(read ? { ANTHROPIC_BASE_URL: insideOf(s.maker).url } : {}), CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1", ...proxyEnv(read ? s.maker.host : undefined),
      // Its folder by the agent's own documented variable; the connectors of the account signed in there stay off.
      CLAUDE_CONFIG_DIR: `${s.home}/.claude`, ENABLE_CLAUDEAI_MCP_SERVERS: "false", ...(s.storesDir !== undefined ? storesEnv(s.home) : {}), ...o.env,
    }),
    ...o.byName.flatMap((n) => ["-e", n]), s.name,
    // Behind everything else that wants the processor or the disk; and, held to its places, without Unix sockets.
    "nice", "-n", "19", "ionice", "-c", "3", "-t", ...(narrow(s.kind) ? ["python3", "-I", `${OURS_IN}/shut.py`] : []),
    // Whatever stands in the agent's folder or the project: the MCP servers of this start and no other (DESIGN §10.21).
    CLAUDE_IN, "--mcp-config", STRICT_TOOLS_IN, "--strict-mcp-config", ...o.args,
  ]
}

// ---- What Docker made ---------------------------------------------------------------------------------------------------

/** What was wrong, for the sentence and the log: never what Docker said. */
export type Wrong = "network" | "rights" | "folders" | "image" | "way_out" | "sockets" | "door" | "no_answer" | "not_counted"

const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const obj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/** Everything about a container that isn't as it was asked for. Something that isn't said counts as wrong. */
function problems(s: DoorSpec, inspected: unknown, want: { network: string; networks: string[]; caps: string[]; user: string; mounts: Mount[] }): Wrong[] {
  const c = obj(inspected)
  const hc = obj(c.HostConfig)
  const out: Wrong[] = []
  const id = c.Id
  if (typeof id !== "string" || id === "" || obj(c.State).Running !== true) return ["no_answer"]
  if (c.Image !== s.image) out.push("image")

  const nets = obj(c.NetworkSettings).Networks
  if (hc.NetworkMode !== want.network || typeof nets !== "object" || nets === null || Object.keys(nets).sort().join() !== want.networks.join()) out.push("network")
  for (const n of Object.values(obj(nets))) if (["IPAddress", "Gateway", "GlobalIPv6Address", "IPv6Gateway"].some((k) => typeof obj(n)[k] === "string" && obj(n)[k] !== "")) out.push("network")
  if (Object.keys(obj(hc.PortBindings)).length > 0 || hc.PublishAllPorts === true || list(hc.Links).length > 0) out.push("network")

  const caps = list(hc.CapAdd).map((x) => String(x).replace(/^CAP_/, "")).sort()
  const opts = list(hc.SecurityOpt).map(String)
  if (
    hc.Privileged !== false || hc.ReadonlyRootfs !== true || hc.Runtime !== "runc" || JSON.stringify(caps) !== JSON.stringify([...want.caps].sort()) ||
    !list(hc.CapDrop).map((x) => String(x).replace(/^CAP_/, "")).includes("ALL") || !opts.some((o) => /^no-new-privileges(?::true|=true)?$/.test(o)) ||
    // Docker's own filter and confinement may not have been taken off.
    opts.some((o) => /^(seccomp|apparmor|label)[:=]/.test(o) && o !== "apparmor=docker-default" && o !== "apparmor:docker-default") ||
    obj(c.Config).User !== want.user || list(hc.GroupAdd).length > 0
  ) out.push("rights")
  for (const k of ["PidMode", "IpcMode", "UTSMode", "UsernsMode", "CgroupnsMode"]) if (typeof hc[k] === "string" && (hc[k] === "host" || (hc[k] as string).startsWith("container:"))) out.push("rights")
  if (list(hc.Devices).length > 0 || list(hc.DeviceRequests).length > 0 || list(hc.DeviceCgroupRules).length > 0 || list(hc.VolumesFrom).length > 0) out.push("rights")

  const wanted = new Map(want.mounts.map(([a, b, ro, file]) => [b, { from: a, rw: !ro, volume: file !== undefined }]))
  const seen = new Set<string>()
  if (!Array.isArray(c.Mounts)) out.push("folders")
  for (const m of list(c.Mounts).map(obj)) {
    const w = wanted.get(String(m.Destination))
    if (!w || seen.has(String(m.Destination)) || m.RW !== w.rw || (w.volume ? m.Type !== "volume" || m.Name !== w.from : m.Type !== "bind" || m.Source !== w.from)) out.push("folders")
    seen.add(String(m.Destination))
  }
  if (seen.size !== wanted.size) out.push("folders")
  // Which part of a volume stands only in what was asked for; `Mounts` names the volume alone.
  const parts = list(hc.Mounts).map(obj).filter((m) => m.Type !== "bind").map((m) => `${String(m.Type)} ${String(m.Source)} ${String(m.Target)} ${String(obj(m.VolumeOptions).Subpath)}`)
  if (JSON.stringify(parts.sort()) !== JSON.stringify(want.mounts.flatMap(([a, b, , file]) => (file !== undefined ? [`volume ${a} ${b} ${file === WHOLE ? undefined : file}`] : [])).sort())) out.push("folders")
  return [...new Set(out)]
}

export const porchProblems = (s: DoorSpec, inspected: unknown): Wrong[] => problems(s, inspected, { network: "none", networks: ["none"], caps: porchCaps(s.kind), user: porchUser(s), mounts: porchMounts(s) })
export const agentProblems = (s: DoorSpec, inspected: unknown, porchId: string): Wrong[] => problems(s, inspected, { network: `container:${porchId}`, networks: [], caps: agentCaps(s), user: agentUser(s), mounts: agentMounts(s) })

// ---- What the look inside saw -------------------------------------------------------------------------------------------

/** Two addresses that answer from everywhere on the internet. */
const OUT: [string, number][] = [["1.1.1.1", 443], ["2606:4700:4700::1111", 443]]
/** What probe.py is asked to try. `name`: one that is on no list. `reads`: the agent speaks to its maker by the maker's own name in plain HTTP, and that name has to lead to the door. */
export function lookAsk(o: { kind: Kind; checkWord: string; hosts: [string, number][]; name: string; maker: Maker; reads: boolean }): object {
  const inside = insideOf(o.maker)
  const said = { model: "none", max_tokens: 1, messages: [{ role: "user", content: "." }] }
  return {
    maker: MAKER_PORT, host: inside.host, path: `${o.maker.prefix}/v1/messages`, ...(o.reads ? { named: [o.maker.host, inside.port] } : {}), proxy: PROXY_PORT, word: o.checkWord, shut: narrow(o.kind), hosts: o.hosts, name: o.name, out: OUT,
    asks: narrow(o.kind) ? { ...said, tools: [{ type: "web_search_20250305", name: "web_search" }] } : { ...said, mcp_servers: [] },
  }
}

/** Judges the line probe.py printed. The list of interfaces is what proves it; the tries only show that nothing else is open. */
export function lookProblems(kind: Kind, hosts: number, printed: string, reads = false): Wrong[] {
  let v: Record<string, unknown>
  try {
    const lines = printed.split("\n").filter((l) => l !== "")
    if (lines.length !== 1) return ["no_answer"]
    v = obj(JSON.parse(lines[0]!))
  } catch {
    return ["no_answer"]
  }
  if (v.v !== 1) return ["no_answer"]
  const only = (x: unknown, ...may: string[]): boolean => Array.isArray(x) && x.every((y) => may.includes(y as string))
  const out: Wrong[] = []
  if (JSON.stringify(v.interfaces) !== '["lo"]' || !only(v.addresses6, "lo") || !only(v.routes4) || !only(v.routes6, "lo")) out.push("network")
  if (v.address !== "refused" || v.address6 !== "refused" || !only(v.hosts, "refused") || (v.hosts as unknown[]).length !== hosts) out.push("way_out")
  if (narrow(kind) ? v.name !== "none" : v.name !== "none" && v.name !== "found") out.push("way_out")
  if (narrow(kind) ? v.proxied !== 403 : v.proxied !== 403 && v.proxied !== 502) out.push("way_out")
  if (v.unix !== (narrow(kind) ? "refused" : "not_tried")) out.push("sockets")
  if (v.named !== (reads ? 200 : "not_tried")) out.push("door")
  if (v.greeting !== 200 || v.otherHost !== 403 || v.makersWeb !== 400) out.push("door")
  return [...new Set(out)]
}
