/**
 * The Windows installer, made on Windows by the WiX Toolset 3.14: for the person alone, in %LOCALAPPDATA%\Programs\Nebrio, without administrator rights.
 *
 * Signed when both of these are set, and else unsigned, which it says as its last line and the release then says by name (`release.manifest`, `unsigned`):
 *   NEBRIO_WINDOWS_KEY    the fingerprint of a certificate for signing code in the person's store
 *   NEBRIO_WINDOWS_TIME   the address of the time stamp service of whoever gave the certificate
 */
import { createHash } from "node:crypto"
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { bothOf, building, type Given, type Made } from "./build.ts"
import { copyFolder, filesIn, run, write } from "./files.ts"
import { DESKTOP, TITLE, UPGRADE_CODE } from "./numbers.ts"
import { SHORT, WINDOWS_COMMENT, WINDOWS_NEWER } from "./words.ts"

const xml = (s: string): string => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;")

/** A name-based identifier (RFC 9562, version 5): the same folder has the same one in every version. */
export function guid(name: string): string {
  const h = createHash("sha1").update(Buffer.from(UPGRADE_CODE.replaceAll("-", ""), "hex")).update(name).digest().subarray(0, 16)
  h[6] = (h[6]! & 0x0f) | 0x50
  h[8] = (h[8]! & 0x3f) | 0x80
  return h.toString("hex").replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5").toUpperCase()
}

/** `folder`: where the files lie, as WiX is to find them; its own separator is taken from `slash`. */
export interface WxsOf { version: string; maker: string; folder: string; files: string[]; slash?: "/" | "\\" }

/**
 * The installer's source. A component for each folder: what is installed for one person is known by a value in their registry, and its folders are taken out by
 * name (rules ICE38 and ICE64 of Windows Installer).
 */
export function wxs(o: WxsOf): string {
  const slash = o.slash ?? "\\"
  // In a source of WiX `$(…)` is a word of its own, and `$$` is a dollar.
  const source = (path: string): string => xml(`${o.folder}/${path}`.replaceAll("/", slash).replaceAll("$", () => "$$"))
  const above = (path: string): string => path.split("/").slice(0, -1).join("/")
  const last = (path: string): string => path.split("/").at(-1)!
  const folders = new Map<string, string[]>([["", []]])
  for (const f of o.files) {
    for (let at = above(f); at !== "" && !folders.has(at); at = above(at)) folders.set(at, [])
    folders.get(above(f))!.push(f)
  }
  const names = [...folders.keys()].sort()
  const id = new Map(names.map((name, n) => [name, name === "" ? "APPFOLDER" : `d${n}`]))
  const fileId = new Map([...o.files].sort().map((f, n) => [f, f === `${TITLE}.exe` ? "Launcher" : `f${n}`]))
  if (!fileId.has(`${TITLE}.exe`)) throw new Error(`the app has no ${TITLE}.exe`)
  const component = (folder: string): string[] => {
    const dir = id.get(folder)!
    return [
      `<Component Id="c.${dir}" Guid="${guid(folder)}" Win64="yes">`,
      `  <RegistryValue Root="HKCU" Key="Software\\${DESKTOP}\\Installed" Name="${dir}" Type="integer" Value="1" KeyPath="yes" />`,
      `  <RemoveFolder Id="r.${dir}" On="uninstall" />`,
      // Only when nothing of another program is in it.
      ...(folder === "" ? [`  <RemoveFolder Id="r.programs" Directory="ProgramsOfPerson" On="uninstall" />`] : []),
      ...folders.get(folder)!.sort().map((f) => `  <File Id="${fileId.get(f)}" Name="${xml(last(f))}" Source="${source(f)}" />`),
      "</Component>",
    ]
  }
  const directory = (folder: string): string[] => [
    `<Directory Id="${id.get(folder)}" Name="${xml(folder === "" ? TITLE : last(folder))}">`,
    ...[...component(folder), ...names.filter((n) => n !== "" && above(n) === folder).flatMap(directory)].map((l) => `  ${l}`),
    "</Directory>",
  ]
  return `<?xml version="1.0" encoding="utf-8"?>
<Wix xmlns="http://schemas.microsoft.com/wix/2006/wi">
  <Product Id="*" Name="${TITLE}" Language="1033" Version="${o.version}" Manufacturer="${xml(o.maker)}" UpgradeCode="${UPGRADE_CODE.toUpperCase()}">
    <Package InstallerVersion="500" Compressed="yes" InstallScope="perUser" Platform="x64" Description="${xml(`${TITLE}, ${SHORT}`)}" />
    <!-- A newer one takes the place of the one here; an older one is refused. If it fails, Windows puts the one before back. -->
    <MajorUpgrade Schedule="afterInstallInitialize" DowngradeErrorMessage="${xml(WINDOWS_NEWER)}" />
    <MediaTemplate EmbedCab="yes" CompressionLevel="high" />
    <Icon Id="Nebrio.ico" SourceFile="${source(`${TITLE}.ico`)}" />
    <Property Id="ARPPRODUCTICON" Value="Nebrio.ico" />
    <Property Id="ARPNOMODIFY" Value="1" />
    <Property Id="ARPCOMMENTS" Value="${xml(WINDOWS_COMMENT)}" />

    <Directory Id="TARGETDIR" Name="SourceDir">
      <Directory Id="LocalAppDataFolder">
        <Directory Id="ProgramsOfPerson" Name="Programs">
${directory("").map((l) => `          ${l}`).join("\n")}
        </Directory>
      </Directory>
      <Directory Id="ProgramMenuFolder">
        <Component Id="Menu" Guid="${guid("the entry in the menu")}" Win64="yes">
          <RegistryValue Root="HKCU" Key="Software\\${DESKTOP}\\Installed" Name="Menu" Type="integer" Value="1" KeyPath="yes" />
          <Shortcut Id="MenuEntry" Name="${TITLE}" Target="[APPFOLDER]${TITLE}.exe" WorkingDirectory="APPFOLDER" Icon="Nebrio.ico" />
        </Component>
      </Directory>
    </Directory>

    <Feature Id="App" Level="1">
${names.map((n) => `      <ComponentRef Id="c.${id.get(n)}" />`).join("\n")}
      <ComponentRef Id="Menu" />
    </Feature>

    <!-- Whose the pairing links are is the app's own doing, since it also has to give them back (SystemPlaces.kt). It runs as the person, without a window.
         Neither stops the installer: the app takes the links at its first start too. -->
    <CustomAction Id="TakeLinks" FileKey="Launcher" ExeCommand="--take-links" Execute="deferred" Impersonate="yes" Return="ignore" />
    <CustomAction Id="Leave" FileKey="Launcher" ExeCommand="--leave" Execute="deferred" Impersonate="yes" Return="ignore" />
    <InstallExecuteSequence>
      <Custom Action="TakeLinks" After="InstallFiles">NOT REMOVE</Custom>
      <!-- Not when a newer version is taking its place. -->
      <Custom Action="Leave" Before="RemoveRegistryValues">REMOVE~="ALL" AND NOT UPGRADINGPRODUCTCODE</Custom>
    </InstallExecuteSequence>
  </Product>
</Wix>
`
}

export function buildMsi(given: Given, env: NodeJS.ProcessEnv = process.env): Made {
  const keys = bothOf("NEBRIO_WINDOWS_KEY", "NEBRIO_WINDOWS_TIME", env)
  return building(given, "windows", (b) => {
    if (b.processor !== "x86_64") throw new Error("the release has an installer for x86_64 alone (DESIGN §11.2)")
    const name = b.name("windows", "msi")
    b.place(name)
    const maker = b.maintainer().replace(/ <.*$/, "")
    const app = join(b.work, "app")
    copyFolder(b.image.folder, app)
    b.addNotices(`${DESKTOP}-windows-${b.processor}`, app, b.image.app)
    const sign = (file: string): void => {
      if (keys) run("signtool.exe", ["sign", "/sha1", keys[0], "/fd", "SHA256", "/tr", keys[1], "/td", "SHA256", "/d", TITLE, file])
    }
    sign(join(app, `${TITLE}.exe`))
    const at = write(join(b.work, "nebrio.wxs"), wxs({ version: b.version, maker, folder: app, files: filesIn(app), slash: process.platform === "win32" ? "\\" : "/" }))
    // WiX's own installer sets WIX to where it lies.
    const wix = (tool: string): string => (env.WIX ? join(env.WIX, "bin", tool) : tool)
    const object = join(b.work, "nebrio.wixobj")
    mkdirSync(join(b.work, "made"))
    const made = join(b.work, "made", "made.msi")
    run(wix("candle.exe"), ["-nologo", "-arch", "x64", "-out", object, at])
    // It also holds the package against Windows Installer's own rules, and fails where one is broken.
    run(wix("light.exe"), ["-nologo", "-spdb", "-out", made, object])
    sign(made)
    if (keys) run("signtool.exe", ["verify", "/pa", made])
    return { file: b.put(made, name), signed: keys !== undefined }
  })
}
