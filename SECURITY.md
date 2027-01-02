# What protects you, and what doesn't

Whoever can use Nebrio as you can make an agent run commands on your computer. So this page says plainly who can get in, what holds them off, and where it ends.

## When somebody could get in

If you find a way for a stranger to get in, or for an agent to do what nobody approved, don't open an issue for it. Use [a private report](../../security/advisories/new) in this repository, and say what you did, what happened, and which version (`nebrio status` names it). Leave out keys, tokens and conversations. Only the newest release is mended: servers update themselves to it.

## What holds

- **Nobody in between.** The app talks to your computer directly, over TLS, in your own network or VPN. There is no server of ours, no account with us, and nothing that counts or reports what you do.
- **A device is let in by pairing alone.** The code on your computer's screen is good for one device and 12 minutes. It says which certificate is the right one, and the app takes no other.
- **Each device has a key of its own**, and the server keeps only its public half. On a phone the key is made in Android's key store and can't be read out.
- **Callers from outside your network are turned away**, even if a router should pass them on.
- **An approval counts for what you saw.** If the command changed meanwhile, the server refuses it. What costs money or can't be undone asks once more, on the device.
- **Your sign-ins stay the agents' own.** Claude Code and Codex sign in themselves, and Nebrio holds none of that. A key you enter for another service lies in a file on that computer that only you can read, and goes to that service alone.
- **On a locked phone** a notification says that something waits, and where. The words show only if you chose to show everything while the phone is locked.
- **An isolated session** is shut in a container: one folder to change, no internet unless you turn it on for it, a limit for disk and memory. Your keys, your other folders and Nebrio itself are out of its reach.
- **Updates** come from this project's releases only, over TLS. A file that isn't, to the byte, the one the release names is deleted. Every phone app is signed with the same key.

The installer changes nothing before you agree, and shows each command that needs administrator rights.

## What doesn't hold

- **Somebody with your unlocked phone** can approve what you could. Remove a lost device at once: `nebrio devices`, or in another paired app. It is shut out in the same moment.
- **On a desktop the app's key can be read** by whoever can read your files and memory. It lies in the system's keychain, or, where there is none, in a file only you can read. If that isn't enough, use the phone alone.
- **A program that runs as you** can do what you can: read the server's files, start an agent without Nebrio, or give yourself out for you. Nebrio raises the price and leaves a trace, but it is no wall there.
- **An agent outside a container** has all your rights. What you approve really runs, and "Always allow" goes on allowing it.
- **An isolated session still speaks with its agent's maker**, internet or not. Whatever is in its folder can reach them.
- **Whoever may use Docker on your computer** can look into every container on it.
- **Whoever can publish a release here** can run code on every server that updates itself. `nebrio self-update off` leaves that decision to you.
- **Before it is paired**, a device in your network gets from the server: the computer's name and kind, Nebrio's version, the app, and whether a pairing code is on display. The pairing page is there as long as that code.

Every rule the program keeps stands in [contract/SAFETY.md](contract/SAFETY.md), with where it is kept and the test for it, and all that stays open at its end.

## Shutting it

`nebrio way-in off` ends every connection and lets no phone in. `nebrio reset-pairing` unpairs all devices. `nebrio stop` stops the server; your sessions keep running.
