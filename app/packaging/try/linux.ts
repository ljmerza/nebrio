/** On Linux, as root in a container that is thrown away (container.sh). The person is `priya`. */
import { chmodSync, cpSync, existsSync, rmSync } from "node:fs"
import { join } from "node:path"
import { write } from "../src/files.ts"
import { DESKTOP } from "../src/numbers.ts"
import type { Eyes } from "./eyes.ts"
import { well, type Hands, type Place } from "./flow.ts"

const PERSON = "priya"
const HANDLER = "x-scheme-handler/nebrio"
const OLDER = "nebrio-client-Nebrio_Client.desktop"

/** `root` and `home`: where the system's folders begin and the person's lies; a test has its own. */
export function onLinux(h: Hands, eyes: Eyes, display: string, root = "/", home = `/home/${PERSON}`): Place {
  const env = { HOME: home, DISPLAY: display, LANG: "C.UTF-8", JAVA_TOOL_OPTIONS: eyes.options, APPIMAGE_EXTRACT_AND_RUN: "1" }
  const words = Object.entries(env).map(([k, v]) => `${k}=${v}`)
  /** As the person, with nothing of root's surroundings. */
  const as = (program: string, ...args: string[]): string[] => ["-u", PERSON, "--", "env", "-i", "PATH=/usr/local/bin:/usr/bin:/bin", ...words, program, ...args]
  const opened = join(home, "older-opened")
  const file = join(home, "Applications/Nebrio.AppImage")
  const app = join(root, "opt", DESKTOP)
  let last = ""
  const has = (program: string): boolean => h.run("sh", ["-c", 'command -v "$1"', "sh", program]).code === 0
  return {
    data: join(home, ".local/share", DESKTOP),
    installTakesLinks: false,
    // A keychain in a container has nobody to unlock it: the key lies in the person's folder.
    keychain: () => "",
    older: () => {
      write(join(root, "opt/nebrio-client/older"), `#!/bin/sh\ntouch '${opened}'\n`, true)
      write(join(root, "usr/share/applications", OLDER), `[Desktop Entry]\nType=Application\nName=Nebrio Client\nExec=${join(root, "opt/nebrio-client/older")} %u\nMimeType=${HANDLER};\n`)
      well(h, "update-desktop-database", [join(root, "usr/share/applications")])
      well(h, "chown", ["-R", `${PERSON}:`, home])
      well(h, "runuser", as("xdg-mime", "default", OLDER, HANDLER))
    },
    olderOpened: () => existsSync(opened),
    links: () => {
      const entry = well(h, "runuser", as("xdg-mime", "query", "default", HANDLER)).trim()
      return entry === OLDER ? "older" : entry.startsWith(DESKTOP) ? "ours" : "nobody"
    },
    install: (path) => {
      well(h, "chown", ["-R", `${PERSON}:`, home])
      last = path
      if (path.endsWith(".deb")) well(h, "apt-get", ["install", "-y", path])
      else if (path.endsWith(".rpm")) (has("zypper") ? well(h, "zypper", ["--non-interactive", "--no-gpg-checks", "install", "--allow-unsigned-rpm", path]) : well(h, "dnf", ["install", "-y", "--nogpgcheck", path]))
      else {
        rmSync(file, { force: true })
        write(file, "")
        cpSync(path, file)
        chmodSync(file, 0o755)
        well(h, "chown", ["-R", `${PERSON}:`, home])
        // Only to look into: where the app's files are isn't seen from outside the one file.
        rmSync(join(home, "looked-at"), { recursive: true, force: true })
        well(h, "sh", ["-c", 'mkdir "$1" && cd "$1" && "$2" --appimage-extract >/dev/null', "sh", join(home, "looked-at"), file])
      }
    },
    remove: () => {
      if (last.endsWith(".deb")) well(h, "apt-get", ["remove", "-y", DESKTOP])
      else if (last.endsWith(".rpm")) (has("zypper") ? well(h, "zypper", ["--non-interactive", "remove", DESKTOP]) : well(h, "dnf", ["remove", "-y", DESKTOP]))
      else for (const f of [file, join(home, "looked-at")]) rmSync(f, { recursive: true, force: true })
    },
    start: () => h.start("runuser", as(last.endsWith(".AppImage") ? file : join(app, "bin", DESKTOP))),
    press: (link) => h.start("runuser", as("xdg-open", link)),
    end: async () => {
      h.run("pkill", ["-TERM", "-u", PERSON, "-x", DESKTOP])
      await eyes.until("ended", () => h.run("pgrep", ["-u", PERSON, "-x", DESKTOP]).code !== 0, 30)
    },
    installed: () => [join(app, "lib/app"), join(home, "looked-at/squashfs-root/usr/lib/app")].map((d) => join(d, `${DESKTOP}.cfg`)).find((f) => existsSync(f)),
  }
}
