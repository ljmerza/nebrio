# `way-in`: who gets in, over which address, and how a device is paired

The HTTPS listener on private addresses, the server's certificate and the devices', the judging of every request, pairing with its page and QR code, the list of
devices, the doors to speech and terminals, and the owner's command socket (`admin.sock`). `createWayIn` in `src/way-in.ts`; numbers in `src/values.ts`, sentences in `src/says.ts`.

A request goes through `listener.ts` (where from, how slow), `door.ts` (whose), then `visitors.ts` or `part-routes.ts`. The owner's commands are in `owner-commands.ts`.

## To know

- `start()` says `on`, `off` or `failed` and never throws for a port in use. `facts()` has no identity before it.
- `devices_changed` is made here and sent by the live core. The once-a-minute limit for who is connected is kept in this place only.
- The pass of a take is made by speech, and whose terminal is meant is found by `terminals`; here they are only asked.
- A route of another part (`addRoute`, `addSocketRoute`) is called only for a judged request, its body held to its limit.
- Turning off shuts first and writes afterwards, so that a disk that refuses doesn't keep it open. Removing a device writes first and closes then.
- Node reads certificates and `der.ts` writes them. What a device proves is its key, in the handshake: nothing else in the certificate it comes with is believed.
- TLS sessions aren't taken up again: each connection proves the key anew.
- What is done for one key is done one after the other (`#inTurn` in `certificates.ts`): a device asks again when an answer is late, and both answers have to agree.
- A device that was paired and never connected goes from the list after a day: its yes never arrived.
- The handshake has 12 seconds, a request's head and a body that stands still 10 each; an answer nobody takes is cut after 90.
- When every place is taken (`places.ts`), a newcomer still gets one: from the address with the most strangers, one that has asked for nothing has to go. Devices that have proved who they are keep theirs.
- Wrong codes are counted against the code on display and forgotten with it.
- That the addresses changed is told only from the second look on: the first one is no change.
- In a container the computer's own addresses are never told, only the one the owner names.
- The tests read the QR code back with a reader that shares nothing with `qr.ts`. The one that fills every place needs Linux's `127.0.0.2` and further.
