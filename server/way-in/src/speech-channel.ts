/**
 * `/v1/take`: lets in and hands over, no more (PROTOCOL §11.6; SAFETY TS-24). Whoever answers `speech.pass` makes, keeps and uses up the passes,
 * reads the frames and holds a take to its limits. Sound and words are looked at by nobody here, kept nowhere and mentioned nowhere (TS-21).
 */
import type { UseSpeechPass } from "./ports.ts"
import type { SocketRoute } from "./routes.ts"
import { REFUSED } from "./says.ts"
import { SPEECH_SOUND_MAX_BYTES } from "./values.ts"

export const SPEECH_PATH = "/v1/take"

/** The channel's route: opened for a pass that `use` finds good. */
export function routeForSound(use: UseSpeechPass): SocketRoute {
  return {
    path: SPEECH_PATH,
    credential: "device",
    maxFrame: SPEECH_SOUND_MAX_BYTES,
    accept({ query, device: { deviceId, certificateFingerprint } }) {
      const [pass, ...more] = query.getAll("pass")
      if (pass === undefined || more.length > 0) return { refused: REFUSED.speechPass() }
      const open = use(pass, { deviceId, certificateFingerprint })
      return open ? { open } : { refused: REFUSED.speechPass() }
    },
  }
}
