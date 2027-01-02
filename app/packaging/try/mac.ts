/** On a Mac that is thrown away. The app goes to /Applications, as the disk image says. */
import { existsSync, mkdirSync, rmSync } from "node:fs"
import { join } from "node:path"
import { BUNDLE, DESKTOP, TITLE } from "../src/numbers.ts"
import type { Eyes } from "./eyes.ts"
import { well, type Hands, type Place } from "./flow.ts"

const OLDER = "io.github.ljmerza.nebrio.older-stand-in"
/** The system's own list of who opens what; its program has no place on the PATH. */
const LSREGISTER = "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"

/** `work`: a folder of the try's own. `applications`: a test has its own. */
export function onMac(h: Hands, eyes: Eyes, work: string, home: string, applications = "/Applications"): Place {
  const app = join(applications, `${TITLE}.app`)
  const older = join(applications, "Nebrio Client.app")
  const opened = join(work, "older-opened")
  const script = (text: string): string => well(h, "osascript", ["-l", "JavaScript", "-e", text]).trim()
  return {
    data: join(home, "Library/Application Support", DESKTOP),
    installTakesLinks: false,
    keychain: () => {
      if (h.run("security", ["find-generic-password", "-s", DESKTOP, "-a", "made-up"]).code !== 0) well(h, "security", ["add-generic-password", "-s", DESKTOP, "-a", "made-up", "-w", "a key, made up"])
      return well(h, "security", ["find-generic-password", "-s", DESKTOP, "-a", "made-up", "-w"]).trim()
    },
    older: () => {
      // The apps started from here on get the eyes, also when the system starts them for a link.
      well(h, "launchctl", ["setenv", "JAVA_TOOL_OPTIONS", eyes.options])
      well(h, "osacompile", ["-o", older, "-e", `on open location it_\ndo shell script "touch " & quoted form of "${opened}"\nend open location`])
      const plist = join(older, "Contents/Info.plist")
      well(h, "plutil", ["-replace", "CFBundleIdentifier", "-string", OLDER, plist])
      well(h, "plutil", ["-replace", "CFBundleURLTypes", "-json", '[{"CFBundleURLName":"older","CFBundleURLSchemes":["nebrio"]}]', plist])
      well(h, "codesign", ["--force", "--deep", "--sign", "-", older])
      well(h, LSREGISTER, ["-f", older])
      script(`ObjC.import('CoreServices'); $.LSSetDefaultHandlerForURLScheme($('nebrio'), $('${OLDER}'))`)
    },
    olderOpened: () => existsSync(opened),
    links: () => {
      const at = script("ObjC.import('AppKit'); const at = $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenURL($.NSURL.URLWithString('nebrio://join')); at.isNil() ? '' : at.path.js")
      return at === app ? "ours" : at === older ? "older" : "nobody"
    },
    install: (file) => {
      const disk = join(work, "disk")
      mkdirSync(disk, { recursive: true })
      well(h, "hdiutil", ["attach", "-nobrowse", "-readonly", "-mountpoint", disk, file])
      try {
        // The Finder replaces the whole app and leaves nothing of the one before.
        rmSync(app, { recursive: true, force: true })
        well(h, "ditto", [join(disk, `${TITLE}.app`), app])
      } finally {
        well(h, "hdiutil", ["detach", "-force", disk])
      }
      well(h, "codesign", ["--verify", "--deep", "--strict", app])
      well(h, LSREGISTER, ["-f", app])
    },
    remove: () => {
      rmSync(app, { recursive: true, force: true })
      h.run(LSREGISTER, ["-u", app])
    },
    start: () => void well(h, "open", ["-b", BUNDLE]),
    press: (link) => void well(h, "open", [link]),
    end: async () => {
      h.run("pkill", ["-TERM", "-x", TITLE])
      await eyes.until("ended", () => h.run("pgrep", ["-x", TITLE]).code !== 0, 30)
    },
    installed: () => [join(app, "Contents/app", `${TITLE}.cfg`)].find((f) => existsSync(f)),
  }
}
