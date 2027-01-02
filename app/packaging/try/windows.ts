/** On a Windows that is thrown away, as its person and without administrator rights. */
import { existsSync } from "node:fs"
import { join } from "node:path"
import { DESKTOP, TITLE } from "../src/numbers.ts"
import type { Eyes } from "./eyes.ts"
import { well, type Hands, type Place } from "./flow.ts"

const KEY = "HKCU\\Software\\Classes\\nebrio"

/** `work`: a folder of the try's own. `local`: %LOCALAPPDATA%. */
export function onWindows(h: Hands, eyes: Eyes, work: string, local: string): Place {
  const app = join(local, "Programs", TITLE)
  const exe = join(app, `${TITLE}.exe`)
  const opened = join(work, "older-opened")
  const env = { JAVA_TOOL_OPTIONS: eyes.options }
  let last = ""
  /** Without a window, and with everything the installer did in a file beside, for whoever has to look. */
  const installer = (what: string, file: string): void => void well(h, "msiexec.exe", [what, file, "/qn", "/norestart", "/l*v", join(work, "installer.log")])
  return {
    data: join(local, DESKTOP),
    installTakesLinks: true,
    keychain: () => {
      // It never says what is in it, only that it is there.
      const asked = (): string => (h.run("cmdkey.exe", [`/list:${DESKTOP}/made-up`]).out.match(/made-up/) ? "there" : "")
      if (asked() === "") well(h, "cmdkey.exe", [`/generic:${DESKTOP}/made-up`, "/user:made-up", "/pass:made-up"])
      return asked()
    },
    older: () => {
      // The system's own program does what is needed of an app: write down that it was opened.
      const command = `"C:\\Windows\\System32\\cmd.exe" /c echo opened> "${opened}"`
      well(h, "reg.exe", ["add", KEY, "/ve", "/d", "URL:older", "/f"])
      well(h, "reg.exe", ["add", KEY, "/v", "URL Protocol", "/d", "", "/f"])
      well(h, "reg.exe", ["add", `${KEY}\\shell\\open\\command`, "/ve", "/d", command, "/f"])
    },
    olderOpened: () => existsSync(opened),
    links: () => {
      const r = h.run("reg.exe", ["query", `${KEY}\\shell\\open\\command`, "/ve"])
      return r.code !== 0 ? "nobody" : r.out.includes(`${TITLE}\\${TITLE}.exe`) ? "ours" : r.out.includes("older-opened") ? "older" : "nobody"
    },
    install: (file) => {
      installer("/i", file)
      last = file
    },
    remove: () => installer("/x", last),
    start: () => h.start(exe, [], env),
    // As the shell does it for a browser; `start` of cmd.exe would take the link's & for its own.
    press: (link) => h.start("rundll32.exe", ["url.dll,FileProtocolHandler", link], env),
    end: async () => {
      h.run("taskkill.exe", ["/im", `${TITLE}.exe`, "/f"])
      await eyes.until("ended", () => !h.run("tasklist.exe", ["/fi", `imagename eq ${TITLE}.exe`]).out.includes(`${TITLE}.exe`), 30)
    },
    installed: () => [join(app, "app", `${TITLE}.cfg`)].find((f) => existsSync(f)),
  }
}
