/**
 * What of a repository could be lost for good, and where it sends its work (PROTOCOL §4.4, "Before an agent stops asking"). Each of the three is
 * found out for itself: one that takes too long, or can't be read, is left out and the others are told.
 */
import type { Access } from "./access.ts"
import { NotPlain, Stop } from "./disk.ts"
import { apart } from "./history.ts"
import type { Repository } from "./repo.ts"
import type { Sides } from "./sides.ts"
import { status } from "./status.ts"
import { readAddress } from "../work/address.ts"
import { REPO } from "../values.ts"

export interface Stake {
  /** Changed and new files that no commit has. */
  uncommitted?: number
  /** Commits of its branches that no other place is known to have. */
  unpushed?: number
  /** Host and path of each place it pushes to. */
  pushesTo?: string[]
}

export function stakeOf(repo: Repository, access: Access, sides: Sides): Stake {
  const attempt = <T>(share: number, fn: () => T | undefined): T | undefined => {
    try {
      return repo.budget.within(share, fn)
    } catch (e) {
      if (e instanceof Stop || e instanceof NotPlain) return undefined
      throw e
    }
  }
  const pushesTo = attempt(1, () => placesOf(repo))
  const unpushed = attempt(0.5, () => onlyHere(repo))
  const uncommitted = attempt(1, () => {
    const s = status(repo, access, sides, "", repo.head().id)
    return s.stopped === undefined ? s.files?.length : undefined
  })
  return { ...(uncommitted !== undefined ? { uncommitted } : {}), ...(unpushed !== undefined ? { unpushed } : {}), ...(pushesTo ? { pushesTo } : {}) }
}

/** What stands on a branch here, or where `HEAD` is, and on none that was seen at another place. */
function onlyHere(repo: Repository): number {
  const ids = (dir: string): string[] => [...repo.refsBelow(dir).values()].filter((id) => id !== undefined)
  const here = new Set(ids("refs/heads"))
  const { id } = repo.head()
  if (id !== undefined) here.add(id)
  return here.size === 0 ? 0 : apart(repo, [...here], ids("refs/remotes"), REPO.apart).left.size
}

/** By the repository's own settings. One with a name or password in it, or that is a folder here, is told as what it is, without either. */
function placesOf(repo: Repository): string[] {
  const out = new Set<string>()
  for (const remote of repo.remotes()) {
    const said = repo.config.get(`remote.${remote}.pushurl`) ?? repo.config.get(`remote.${remote}.url`)
    if (said === undefined) continue
    const a = readAddress(said)
    if (!("r" in a)) out.add(`${a.host}/${a.path}`)
    else {
      const host = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/(?:[^/]*@)?([A-Za-z0-9.:-]+)\//.exec(said)?.[1]
      out.add(host ?? "another folder")
    }
  }
  return [...out].sort()
}
