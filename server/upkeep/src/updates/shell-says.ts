/**
 * Run by the person's login shell (`shell.ts`): writes the variables it was asked for, and nothing else of the environment, between two marks.
 * `node shell-says.ts <mark> <name>…`. A shell's own greetings may stand around it.
 */
const [mark, ...names] = process.argv.slice(2)
const said: Record<string, string> = {}
for (const n of names) if (process.env[n] !== undefined) said[n] = process.env[n]
process.stdout.write(`\n${mark}${JSON.stringify(said)}${mark}\n`)
