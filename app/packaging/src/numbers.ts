/** The numbers and names of the packages, each with its reason. */

/** The program's exit codes (PROTOCOL §10.7); 64 is EX_USAGE of sysexits.h. */
export const EXIT = { well: 0, wrong: 1, usage: 64 } as const

/** The package, and its folder in /opt (DESIGN §11.1). */
export const DESKTOP = "nebrio-desktop"
/** What a Mac and Windows call the app (DESIGN §11.1). */
export const TITLE = "Nebrio"
/** The app's name for macOS, as `desktop/build.gradle.kts` gives it to the bundle. */
export const BUNDLE = "io.github.ljmerza.nebrio.desktop"
/** Windows finds the version before by this, so it never changes. */
export const UPGRADE_CODE = "6f3c2a51-8d4e-4b7a-9c1e-2a7d5e0f4b93"

/**
 * The newest system library a package may ask for: that of Debian 11 and Ubuntu 20.04, the oldest systems Nebrio's other packages are for. What the app
 * brings asks for far less; a part built on a newer computer would show here.
 */
export const LIBRARIES_NEWEST = { GLIBC: "2.31", GLIBCXX: "3.4.28", CXXABI: "1.3.12", GCC: "10" } as const

/** A line of the packages' descriptions: with the space that Debian has before each, it stays below the 80 signs of a plain terminal. */
export const LINE = 78

/** Two of a computer's processors for packing: a build service gives a job two to four, and nobody's own computer should stand still for it. */
export const PACKING_THREADS = 2
/** The app has some 160 MB, and Apple's look at it takes minutes, seldom half an hour. What hangs longer is ended. */
export const PROGRAM_MS = 60 * 60_000
/** The AppImage runtime has under 1 MB; whatever is ten times that isn't it. */
export const RUNTIME_BYTES = 10_000_000
/** That on a slow line, 100 kB a second. */
export const RUNTIME_FETCH_MS = 100_000
