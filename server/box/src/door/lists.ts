/**
 * What the program knows of places by itself (LISTS 8, 9), each list with its rule, its source and the day it was taken over.
 * Alphabetical, so that a new name has one place to stand.
 */
import { BlockList, isIPv4 } from "node:net"

/**
 * Sites where anybody can put data (LISTS 8, taken over 2026-12-24): somebody with a free account, or none, can put a text or a file
 * there that they or others read again. From each site's own page on what a free account may do. It warns and shuts nothing, so in
 * doubt a site is on it. A name covers what ends in it; the private part of `endings.txt` counts besides.
 */
export const ANYBODY_CAN_PUT: ReadonlySet<string> = new Set([
  // Boxes for files, and storage rented by anybody.
  "amazonaws.com", "backblazeb2.com", "blob.core.windows.net", "box.com", "drive.google.com", "dropbox.com", "r2.cloudflarestorage.com", "storage.googleapis.com", "transfer.sh",
  // Code hosts.
  "bitbucket.org", "codeberg.org", "git.sr.ht", "github.com", "githubusercontent.com", "gitlab.com", "huggingface.co",
  // Messages and hooks.
  "api.telegram.org", "discord.com", "hooks.slack.com", "ntfy.sh", "webhook.site",
  // Notes and documents.
  "docs.google.com", "notion.so", "pastebin.com", "readthedocs.io",
  // Registries, for publishing: not marked where the door only fetches.
  "docker.io", "ghcr.io", "pypi.org", "quay.io", "registry.npmjs.org",
])

/** The ranges of a carrier that answers for many sites at one address. */
export interface Carrier {
  name: string
  /** The page of the carrier's own that names them. */
  from: string
  nets: readonly string[]
}
/**
 * Carriers that publish the ranges they serve their customers' sites from (LISTS 9). Whoever makes a release takes them from the page
 * named. Google Cloud (`www.gstatic.com/ipranges/cloud.json`) publishes them too, and stands here without any: its page couldn't be
 * read where this was written, and a range out of the head would be a guess.
 */
export const CARRIERS: readonly Carrier[] = [
  {
    name: "Amazon CloudFront",
    from: "ip-ranges.amazonaws.com, service CLOUDFRONT",
    nets: ["13.32.0.0/15", "13.35.0.0/16", "13.224.0.0/14", "13.249.0.0/16", "18.64.0.0/14", "18.154.0.0/15", "18.160.0.0/15", "18.164.0.0/15", "18.172.0.0/15", "18.238.0.0/15", "18.244.0.0/15", "52.84.0.0/15", "54.182.0.0/16", "54.192.0.0/16", "54.230.0.0/16", "54.239.128.0/18", "99.84.0.0/16", "99.86.0.0/16", "108.138.0.0/15", "108.156.0.0/14", "143.204.0.0/16", "204.246.164.0/22", "205.251.192.0/19", "2600:9000::/28"],
  },
  {
    name: "Cloudflare",
    from: "www.cloudflare.com/ips",
    nets: ["103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22", "104.16.0.0/13", "104.24.0.0/14", "108.162.192.0/18", "131.0.72.0/22", "141.101.64.0/18", "162.158.0.0/15", "172.64.0.0/13", "173.245.48.0/20", "188.114.96.0/20", "190.93.240.0/20", "197.234.240.0/22", "198.41.128.0/17", "2400:cb00::/32", "2405:8100::/32", "2405:b500::/32", "2606:4700::/32", "2803:f800::/32", "2a06:98c0::/29", "2c0f:f248::/32"],
  },
  {
    name: "Fastly",
    from: "api.fastly.com/public-ip-list",
    nets: ["23.235.32.0/20", "43.249.72.0/22", "103.244.50.0/24", "103.245.222.0/23", "103.245.224.0/24", "104.156.80.0/20", "140.248.64.0/18", "140.248.128.0/17", "146.75.0.0/17", "151.101.0.0/16", "157.52.64.0/18", "167.82.0.0/17", "167.82.128.0/20", "167.82.160.0/20", "167.82.224.0/20", "172.111.64.0/18", "185.31.16.0/22", "199.27.72.0/21", "199.232.0.0/16", "2a04:4e40::/32", "2a04:4e42::/32"],
  },
  { name: "Google Cloud", from: "www.gstatic.com/ipranges/cloud.json", nets: [] },
]
const served = new BlockList()
for (const n of CARRIERS.flatMap((c) => c.nets)) {
  const [a, bits] = n.split("/") as [string, string]
  served.addSubnet(a, Number(bits), isIPv4(a) ? "ipv4" : "ipv6")
}

/** Whether other sites answer at one of these addresses (TS-58). */
export const sharedAddress = (addresses: readonly string[]): boolean => addresses.some((a) => served.check(a, isIPv4(a) ? "ipv4" : "ipv6"))
