/** Tools for other parts' tests: samples by name and by message, and comparing JSON by meaning. */
export { fixturesDir, describeSample, listSamples, loadSample, type Sample, type SampleInfo, type SampleOptions } from "./samples.ts"
export { sameMeaning, meaningDifference, assertSameMeaning } from "./meaning.ts"
export { readByName, messageInfo, messageNames, type ReadByName, type ReadNotes } from "../messages.ts"

/**
 * How long this thread itself has worked, in ms. For a test that says "it takes no time" about pure work: what the rest of a busy computer takes from
 * it isn't counted, so the limit can stay close.
 */
export const workedMs = (): number => {
  const { user, system } = process.threadCpuUsage()
  return (user + system) / 1000
}
