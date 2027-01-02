/** A few at a time: `f` of each, at most `atOnce` of them under way, the answers in the order asked. */
export async function eachOf<T, R>(all: Iterable<T>, atOnce: number, f: (one: T) => Promise<R>): Promise<R[]> {
  const answers: R[] = []
  // One line for all: whoever is free takes the next.
  const line = [...all].entries()
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (const [place, one] of line) answers[place] = await f(one)
  }))
  return answers
}
