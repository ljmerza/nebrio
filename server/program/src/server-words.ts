/** What `nebrio status` and the log's notices say of a part that is off or failed. */

/** Neither `program.json` nor anything else that `setup` wrote says where this server listens: it never takes a row by itself (STORAGE §2.8). */
export const NO_PORTS = "Which ports this server has isn't written down any more, so it listens on none: no phone reaches it and no hooks are heard. `nebrio setup` mends that."

export function wayInOffWords(because: string | undefined): string {
  const on = "`nebrio way-in on`"
  switch (because) {
    case "container":
      return `The way in is off: this server runs in a container, and a phone can't reach it there by itself. Publish the port, name the address phones shall use, then turn it on with ${on}.`
    case "cloud_machine":
      return `The way in is off: this looks like a rented computer on the internet. Turn it on with ${on} only behind a private network.`
    case "public_address":
      return `The way in is off: this computer has an address the whole internet can reach. Turn it on with ${on} only behind a private network.`
    case "linux_under_windows":
      return `The way in is off: Linux under Windows has a network of its own that phones can't reach. Turn it on with ${on} if yours can.`
    case "settings_damaged":
      return `The way in is off: the settings file was damaged and set aside. Turn it on with ${on}.`
    default:
      return `The way in is off. Turn it on with ${on}.`
  }
}
