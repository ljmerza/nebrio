/** The contract's samples, to hold this part's sentences against letter by letter: the sample's own names of folders and computers are put in. */
import { loadSample } from "../../../codec/src/testing/index.ts"

export const sample = (name: string): any => loadSample(name).value
export const refused = (name: string): any => sample(name).refused
