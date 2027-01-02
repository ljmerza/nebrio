/**
 * What kind of computer this is (`MachineKind`), whether it has a public address, and from that whether the way in
 * starts on at a fresh install (CS-20). Everything it looks at is handed in, so tests can play any machine.
 */
import { isIPv4 } from "node:net"
import { Addresses } from "../../box/src/door/addresses.ts"
import { isUnderWindows, type MachineKind } from "../../codec/src/index.ts"

export interface MachineLook {
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  /** Whether a file exists (`/.dockerenv`, `/run/.containerenv`). */
  exists(p: string): boolean
  /** A small system file's text, or null (`/proc/1/cgroup`, `/proc/version`, `/run/cloud-init/cloud-id`, `/sys/class/dmi/id/sys_vendor`). */
  read(p: string): string | null
  /** The network interfaces (`os.networkInterfaces()`). */
  interfaces(): NodeJS.Dict<{ address: string; family: string | number; internal: boolean }[]>
  /** Names under a folder, or [] (`/sys/class/power_supply`). */
  list(p: string): string[]
}

export interface Machine {
  kind: MachineKind
  /** Finds an IPv4 address the whole world can reach on this computer itself, as a rented one has. */
  publicAddress: boolean
  /** A battery the system reports (a laptop). */
  battery: boolean
}

type Field = "chassis_asset_tag" | "product_name" | "sys_vendor"

/**
 * How the computers of those who rent them out name themselves in their firmware (SMBIOS, under `/sys/class/dmi/id`). The rule: every place cloud-init
 * can set a computer up at, if its page under docs.cloud-init.io/en/latest/reference/datasources/ or the program that chooses among them
 * (`tools/ds-identify`) goes by one of three fields, with that field and how it begins; none besides. The first word of a row is that page's name,
 * and the rows stand by it. What a page has that such a field can't tell (IBM's, a disk with a file on it) the note of `/run/cloud-init` tells.
 */
const SET_UP_ELSEWHERE: readonly (readonly [page: string, field: Field, begins: string])[] = [
  ["akamai", "sys_vendor", "Akamai"],
  ["akamai", "sys_vendor", "Linode"], // the name it had before
  ["aliyun", "product_name", "Alibaba Cloud ECS"],
  ["azure", "chassis_asset_tag", "7783-7084-3265-9085-8269-3286-77"], // the vendor's name alone stands in computers at home as well
  ["cloudstack", "product_name", "CloudStack"],
  ["digitalocean", "sys_vendor", "DigitalOcean"],
  ["ec2", "sys_vendor", "Amazon EC2"],
  ["exoscale", "product_name", "Exoscale"],
  ["gce", "product_name", "Google Compute Engine"],
  ["hetzner", "sys_vendor", "Hetzner"],
  ["nwcs", "sys_vendor", "NWCS"],
  ["openstack", "chassis_asset_tag", "HUAWEICLOUD"],
  ["openstack", "chassis_asset_tag", "OpenTelekomCloud"],
  ["openstack", "chassis_asset_tag", "SAP CCloud VM"],
  ["openstack", "product_name", "OpenStack"],
  ["oracle", "chassis_asset_tag", "OracleCloud.com"],
  ["scaleway", "sys_vendor", "Scaleway"],
  ["smartos", "product_name", "SmartDC"],
  ["upcloud", "sys_vendor", "UpCloud"],
  ["vultr", "sys_vendor", "Vultr"],
]

/** What cloud-init calls the places that aren't somebody else's computer: a machine set up at home from an image, a container, Windows' own Linux. */
const NOT_RENTED_IDS: ReadonlySet<string> = new Set(["", "lxd", "nocloud", "none", "vmware", "wsl"])

/** A computer that is rented. First by what set it up: nearly every image of such a computer has cloud-init, which writes down whose it is. */
function rented(m: Pick<MachineLook, "read">): boolean {
  const id = m.read("/run/cloud-init/cloud-id")?.trim().toLowerCase()
  if (id !== undefined && !NOT_RENTED_IDS.has(id)) return true
  return SET_UP_ELSEWHERE.some(([, field, begins]) => (m.read(`/sys/class/dmi/id/${field}`) ?? "").startsWith(begins))
}

export function runsInsideContainer(m: Pick<MachineLook, "env" | "exists" | "read">): boolean {
  if (m.exists("/.dockerenv") || m.exists("/run/.containerenv") || m.env.container) return true
  const cg = m.read("/proc/1/cgroup") ?? ""
  return /\b(containerd|docker|kubepods|lxc)\b/.test(cg)
}

export function detectMachine(m: MachineLook): Machine {
  const battery = m.platform === "darwin" || m.list("/sys/class/power_supply").some((n) => /^BAT/i.test(n))
  return { kind: whatMachine(m, battery), publicAddress: atPublicAddress(m.interfaces()), battery }
}

function whatMachine(m: MachineLook, battery: boolean): MachineKind {
  if (m.platform === "darwin") return "mac"
  if (m.platform !== "linux") return "other"
  if (runsInsideContainer(m)) return "container"
  if (isUnderWindows(m)) return "linux_under_windows"
  // Nobody rents out a laptop.
  return !battery && rented(m) ? "cloud_machine" : "linux"
}

/** Judges by IANA's registry of special addresses, as the isolated sessions' door does: what isn't known to be public isn't. */
const EVERYWHERE = new Addresses({ own: [], homePublic: [] })

/**
 * Whether the whole internet can ask for this computer. Only IPv4 tells: a home network commonly gives every computer a global IPv6 address behind the
 * router's firewall, which doesn't make the machine public.
 */
export function atPublicAddress(ifs: ReturnType<MachineLook["interfaces"]>): boolean {
  return Object.values(ifs).some((list) => list?.some((i) => !i.internal && isIPv4(i.address) && EVERYWHERE.points(i.address) === "public"))
}

export type WayInStart = { on: true } | { on: false; because: "cloud_machine" | "container" | "linux_under_windows" | "public_address" }

/**
 * CS-20: the way in starts off where no phone could share the network with the machine (a container, Linux under
 * Windows behind its own network, a cloud machine) or the machine is public. Otherwise on.
 */
export function wayInAtFirstStart(m: Machine): WayInStart {
  if (m.kind === "container") return { on: false, because: "container" }
  if (m.kind === "linux_under_windows") return { on: false, because: "linux_under_windows" }
  if (m.kind === "cloud_machine") return { on: false, because: "cloud_machine" }
  if (m.publicAddress) return { on: false, because: "public_address" }
  return { on: true }
}
