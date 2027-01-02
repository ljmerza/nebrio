/** Paths of a person's own, as they write them themselves: `~` stands for the folder they are at home in. */

/** Letters a shell takes as they are; anything else goes between quotes. */
export const shellWord = (text: string): string => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`)

export interface FromHome {
  /** For a sentence. */
  read(path: string): string
  /** For a command to be typed: `~` stays outside the quotes, or the shell takes it for a name. */
  typed(path: string): string
}

export function fromHome(home: string): FromHome {
  const below = (path: string): string | undefined => (path === home ? "" : path.startsWith(`${home}/`) ? path.slice(home.length) : undefined)
  return {
    read: (path) => (below(path) === undefined ? path : `~${below(path)}`),
    typed: (path) => {
      const rest = below(path)
      return rest === undefined ? shellWord(path) : rest.length > 1 ? `~/${shellWord(rest.slice(1))}` : "~"
    },
  }
}
