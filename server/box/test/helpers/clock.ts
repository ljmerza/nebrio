/** A clock and timers moved by hand. */
export function handClock(start = 1_797_238_800_000) {
  let now = start
  let n = 0
  const jobs = new Map<number, { at: number; every?: number; fn: () => void }>()
  const add = (at: number, fn: () => void, every?: number) => {
    const id = ++n
    jobs.set(id, { at, fn, ...(every !== undefined ? { every } : {}) })
    return () => void jobs.delete(id)
  }
  return {
    clock: { now: () => now },
    timer: { after: (ms: number, fn: () => void) => add(now + ms, fn), every: (ms: number, fn: () => void) => add(now + ms, fn, ms) },
    get now() {
      return now
    },
    /** Moves the time on, running what falls due in its order. */
    move(ms: number) {
      const to = now + ms
      for (;;) {
        const due = [...jobs.entries()].filter(([, j]) => j.at <= to).sort((a, b) => a[1].at - b[1].at)[0]
        if (!due) break
        const [id, j] = due
        now = Math.max(now, j.at)
        if (j.every !== undefined) j.at = now + j.every
        else jobs.delete(id)
        j.fn()
      }
      now = to
    },
    /** Days gone by at once, as for a computer that slept: what falls due is done once, not as often as it would have been. */
    jump(ms: number) {
      now += ms
      for (const [id, j] of [...jobs.entries()].filter(([, j]) => j.at <= now).sort((a, b) => a[1].at - b[1].at)) {
        if (j.every !== undefined) j.at = now + j.every
        else jobs.delete(id)
        j.fn()
      }
    },
  }
}
