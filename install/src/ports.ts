/** What the installers need of others, typed by them. In the tests, made-up ones stand for all of it. */

/** `server/upkeep/releases.json` in this tree: where the project's releases are. Empty and 0 until the owner has named it. */
export interface ReleasesPlace {
  /** `owner/name` at GitHub, for addresses a person reads. */
  repository: string
  /** GitHub's number of it: a rename or a move keeps it, and no other repository ever gets it. */
  number: number
}

/**
 * What `nebrio-host-<v>.tar.gz` holds: one folder, `nebrio-host-<v>`, with these in it, the same in every place it is
 * put (DESIGN §11.1). A checkout has the same, so an install from one copies just these. The first four have to be there.
 *
 * `nebrio` starts the program with the Node that `NEBRIO_NODE` names, a whole path; without it, with the copy in the
 * folder `node/` beside its own, or the system's.
 */
export const shipped = ["contract", "licences", "nb", "nebrio", "node_modules", "NOTICES", "package-lock.json", "package.json", "server", "version.json"] as const

/**
 * The calls of `nebrio`, by its path in the version's own folder, always with `NEBRIO_NODE` set. Standard input is the
 * terminal where there is one, and nothing otherwise.
 * - `look`: before anything is put in place, out of the staging folder. Changes nothing and prints `cli.setup.older`.
 * - `setup`: the program lies in its place and `current` leads to it. It takes the older program out, puts in the
 *   commands and the service, names the program's folder, `node/` and the installer's log in `installed.json` so that
 *   `nebrio uninstall` takes them out, and ends with 0, 1 or 64.
 *   With `--beside` it takes nothing out, and all of it has names of its own (`src/names.ts` of the program): the ones the script reckons for itself.
 * - `mend`: the version before, after a newer one's `setup` failed.
 */
export const calls = {
  look: ["setup", "--look", "--json"],
  setup: ["setup", "[--beside]", "[--yes]", "[--leave-older-sessions]"],
  mend: ["setup", "[--beside]", "--yes"],
} as const

/**
 * For which systems the packages bring their native parts ready to use, as `<system>-<processor>`. From node-pty 1.1.0:
 * its folder `prebuilds` has macOS on both processors (and Windows), and none for Linux. An archive that brings one for
 * Linux too says so here, and no compiler is asked for any more.
 */
export const readyBuilds: readonly string[] = ["mac-arm64", "mac-x86_64"]
