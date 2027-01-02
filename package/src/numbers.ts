/** The numbers and names of the packages, each with its reason. */

/** The program's exit codes (PROTOCOL §10.7); 64 is EX_USAGE of sysexits.h. */
export const EXIT = { well: 0, wrong: 1, usage: 64 } as const

/** The package, and the folder in /usr/lib that everything of it lies in (DESIGN §11.1). */
export const HOST = "nebrio-host"
/** The oldest Node this program is tried on (DESIGN §11.4). */
export const NODE_OLDEST = 24
/** The oldest macOS that Node 24 runs on; the one-line installer has the same. */
export const MACOS_OLDEST = "13.5"
/** The Mac package's name among a person's receipts, built on the launch agent's (DESIGN §11.1). */
export const MAC_PACKAGE = "io.github.ljmerza.nebrio.host.package"

/**
 * The newest system libraries a package may ask for: what Debian 11 and Ubuntu 20.04 have, the oldest systems the one-line installer is tried on. A part
 * built on a newer system would ask for more, and the package couldn't be installed on the others.
 */
export const LIBRARIES_NEWEST = { GLIBC: "2.31", GLIBCXX: "3.4.28", CXXABI: "1.3.12", GCC: "10" } as const

/** Two of a computer's processors for packing: a build service gives a job two to four, and nobody's own computer should stand still for it. */
export const PACKING_THREADS = 2

/** Node's archive, twice what it is now (about 60 MB), and its list of some 60 lines; whatever is larger isn't that. */
export const NODE_BYTES = 120_000_000
export const NODE_LIST_BYTES = 100_000
/** Node's archive on a slow line, 100 kB a second. */
export const NODE_FETCH_MS = 20 * 60_000
