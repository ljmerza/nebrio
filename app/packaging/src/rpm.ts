/**
 * The RPM, made by `rpmbuild` on the build service. The spec only takes over the folder that stands for `/`, as the Debian package has it: nothing is
 * built, stripped or reckoned by it, so that both packages hold the same to the byte.
 */
import { existsSync, lstatSync, mkdirSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { building, type Given } from "./build.ts"
import { everything, run, write } from "./files.ts"
import { copyTree, HOME, layOut, says, wrapped } from "./linux.ts"
import { DESKTOP } from "./numbers.ts"
import { ABOUT, installed, removed, SHORT_ALONE, updated } from "./words.ts"

/** RPM's words for the processors. */
export const RPM = { x86_64: "x86_64", arm64: "aarch64" } as const

/** As for Debian, by the programs' paths: Fedora and openSUSE have them in packages of different names. */
const RECOMMENDS = ["/usr/bin/notify-send", "/usr/bin/secret-tool", "/usr/bin/xdg-mime"]

export interface SpecOf { version: string; try: boolean; processor: keyof typeof RPM; packager: string; licence: string; requires: string[]; files: string[] }

/** `%` begins a word of RPM's own; two of them are one sign. */
const plain = (s: string): string => s.replaceAll("%", "%%")

export const spec = (o: SpecOf): string => `# Taken over as it was laid out: no stripping, no list of debug parts, no links by build number (Java's own packages have the same).
%global debug_package %{nil}
%global __os_install_post %{nil}
%global _build_id_links none
# The same input gives the same package.
%global use_source_date_epoch_as_buildtime 1
%global clamp_mtime_to_source_date_epoch 1
%global _buildhost nebrio
# xz, which every rpm still in use can open.
%global _binary_payload w6.xzdio

Name: ${DESKTOP}
Version: ${o.version}
Release: ${o.try ? "0.try" : "1"}
Summary: ${SHORT_ALONE}
License: ${plain(o.licence)}
Packager: ${plain(o.packager)}
# Read from the files by src/needs.ts. rpmbuild would also name what the app brings itself, and offer it to others.
AutoReqProv: no
${o.requires.map((r) => `Requires: ${r}`).join("\n")}
${RECOMMENDS.map((r) => `Recommends: ${r}`).join("\n")}

%description
${plain(ABOUT.map((p) => wrapped(p).join("\n")).join("\n\n"))}

%install
mkdir -p "%{buildroot}"
cp -a "%{_sourcedir}/root/." "%{buildroot}/"

%files
%defattr(-,root,root,-)
${o.files.join("\n")}

# They only say things: nothing is started, and no person's folder is looked into. $1 is how many of it are there afterwards.
%post
if [ "$1" = 1 ]; then
    ${plain(says(installed(o.version)))}
else
    ${plain(says(updated(o.version)))}
fi

%postun
if [ "$1" = 0 ]; then
    ${plain(says(removed()))}
fi
`

/** Nebrio's own licence as the notices have it. One made to try, without the notices, says so; RPM takes no package without the line. */
export function licenceOf(notices: string | undefined): string {
  const file = notices === undefined ? "" : join(notices, "own-licence.json")
  const name = file !== "" && existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { name: string | null }).name : null
  return name ?? "Not named: made without its notices"
}

export function buildRpm(given: Given): string {
  return building(given, "linux", (b) => {
    const name = b.name("linux", "rpm")
    b.place(name)
    const packager = b.maintainer()
    const { root, needs, check } = layOut(b, "rpm", {
      page: "README", licences: "NOTICES",
      update: `sudo dnf install ./${DESKTOP}-<version>-linux-${b.processor}.rpm   (openSUSE: sudo zypper install …)`, remove: `sudo dnf remove ${DESKTOP}   (openSUSE: sudo zypper remove ${DESKTOP})`,
    })
    b.dated(root)
    const top = join(b.work, "rpm")
    copyTree(root, join(top, "SOURCES/root"))
    // The app's folder as a whole; outside it only files, since the folders there are the system's.
    const outside = everything(root).filter((f) => !f.startsWith(join(root, HOME)) && !lstatSync(f).isDirectory()).map((f) => f.slice(root.length))
    const file = write(join(top, "SPECS", `${DESKTOP}.spec`), spec({ version: b.version, try: given.try, processor: b.processor, packager, licence: licenceOf(given.notices), requires: needs.rpm, files: [`/${HOME}`, `%dir /usr/share/doc/${DESKTOP}`, ...outside] }))
    run("rpmbuild", ["-bb", "--target", `${RPM[b.processor]}-linux`, "--define", `_topdir ${resolve(top)}`, "--define", `_rpmdir ${resolve(top)}/RPMS`, "--define", "_rpmfilename made.rpm", file], { env: { SOURCE_DATE_EPOCH: String(given.date) } })
    const made = join(top, "RPMS/made.rpm")
    const again = join(b.work, "again")
    mkdirSync(again)
    // Its own unpacker, so that what is looked at is what a person gets.
    run("sh", ["-c", 'rpm2cpio "$1" | cpio --extract --make-directories --quiet --no-absolute-filenames', "sh", made], { cwd: again })
    check(again)
    return b.put(made, name)
  })
}
