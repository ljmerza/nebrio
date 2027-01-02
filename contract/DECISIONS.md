# Decisions

What the needs leave open, how it is settled, and other choices the owner should look at. The rule used: keep a person safe first, least surprised
second. Most important first.

## A. Safety and trust

1. **Trust is always asked of the person.** A session started from a phone, in a terminal or as a background job,
   gets the folder's trust question as `needs_trust` with the exact words and a digest; nothing accepts it on the person's
   behalf.
2. **A device has one key and nothing beside it.** Phone: made in AndroidKeyStore, in the secure chip where there is one, and never readable. Desktop: kept in the
   system's keychain, or in a file only the owner can read where there is none, with a warning; Java reaches no protected hardware there, so the program holds it in memory while it runs.
   The key signs each handshake (PROTOCOL §1.3), so nothing that could be copied from a request, a file of the server or a record of the network opens a connection. What it costs: whoever gets hold of a
   desktop's key is that desktop until it is removed.
3. **A server's certificate has a successor before it ends.** It lasts 15 years. Ahead of its end
   the server makes a successor and announces its fingerprint (`WhoServes.successor`) over authenticated connections;
   apps add it to their pins; the server switches to it: made 2 years before the end, announced from then on, and switched to 30 days before the end. A device that was away for all of that
   time pairs again.
4. **The fingerprint is required in a pairing link.** A link without `proof=` isn't a pairing link. Without it nothing would
   tell the real server from another machine on the first contact.
5. **Rules in force are covered in both places.** `session.rules` covers secrets like the rules page does; covering
   is the safe side, and the rule's shape stays readable.
6. **A restarted background job always starts at "ask"** unless it is a sealed session; the same for picking up and
   restarting any session. The refuse-without-asking mode *is* restored on pick-up because it can't do harm by
   acting; the session card says so ("refuses anything not already allowed").
7. **Desktop allowing (CS-32).** The desktop never allows from a card unless the action is whole and uncleaned; its
   card offers refuse and open. Opened, the desktop shows the whole action, uncut and with invisible characters made
   visible, and offers allowing there, which satisfies the rule (the whole has been seen). Long commands, commands
   holding a secret and file changes can therefore be allowed at a large screen.
8. **Scratch folders: pictures only.** Plain text there is not shown; `files.view_private` judges by opening bytes.
9. **A folder outside the projects** opens by a yes of its own (`allow_folder`), asked for when somebody first wants to see
   something in it, never for home as a whole; the new-session chooser lists folder names under home without one.
10. **The history of a pager** is closed like shells' histories. Which history files are among the closed names:
    (LISTS.md 2).
11. **Trust inside a larger repository** stays at the terminal: refused `forbidden` with `howAtTerminal`. Deliberate.
12. **Device being paired is told to the other devices.** `devices_changed` with a new device shows a notice on the
    owner's other devices: "A new device, <name>, was paired with <server>". A safety notice, not a request.
13. **Removing devices** happens on the server (admin command) or by a device for itself (`server.forget_me`); one phone
    can't remove another. A lost phone is removed at the computer, which also prints the checklist of things that outlive
    a pairing (AS-17).
14. **No in-app lock** and no fingerprint for any action (AS-18, CS-38).

## B. Never losing words or work

15. **Repeats across a server restart.** Remembered answers are written to disk before answering
    (`remembered.json`,
    8 days), and messages also carry a `messageId` the server checks against kept messages and the
    conversation's last lines. A message can't run twice.
16. **A waiting message for a moved conversation.** `message.send` is answered `moved` with the new session id; the
    app offers sending it there (the words stay in the outbox until the person chooses).
17. **"Can't tell" background commands** stay listed for a day and then drop off; they never count as running.
18. **Going back at the terminal.** The server watches the conversation file for the rewind and sends `chat_update`
    with `removed` and a new `epoch` at once, not at the next message.
19. **Side questions to background sessions:** an answer that can't be read is reported as
    `side_answer` with `state: failed` and the question can be asked again, never as answered with nothing.
20. **Coming back after Android closed the app:** the app returns to the screen the person was on (`LastScreen` saved
    for an hour), with sheets, search words and folder positions; after an hour, Home.
21. **Resuming downloads:** the partial file and its ETag are kept for 7 days and resume from anywhere.

## C. Many servers, the desktop

22. **Desktop parity.** The desktop offers everything the phone does: forgetting a
    server in its ordinary settings, signing in, providers, usage panel, going on, agent updates, moving a session
    to the other agent. Its unpaired notice names the server it is about and forgets only that one.
23. **Sharing with several servers** asks which server and session (`Arrival.Share` has no server); the server on
    screen is the first offered.
24. **Notices inside the app in the combined view** show for every connected server, each naming its server.
25. **App offer of a forgotten server** is withdrawn; another server's own offer may take its place.
26. **Forgetting an unreachable server:** the app keeps the pin and address for 30 days and sends
    `server.forget_me` if it reappears then; after that nothing is kept.
27. **Connection log** can be cleared by the person.
28. **Versions too far apart:** retries slow from the ordinary gap (3 seconds after the drop, then each time it has lasted twice as long, at last every 5 minutes) to 30 minutes and stop when the phone is on battery saver; the
    page says which side needs updating.
29. **After 8 wrong codes** a source waits until another code is shown, at most the 12 minutes one is shown. The server's page shows the number of blocked sources so
    an owner who mistyped understands.

## D. Accounts and usage

30. **Limits alert a put-away phone.** The first occurrence of a subscription limit sends one quiet notification
    (no sound) naming the server and when it lifts; later corrections don't alert.
31. **A limit is over and nothing goes on by itself:** for each session that then waits for the person's press, one
    quiet notification per occurrence.
32. **A provider's trouble that is long begun** (1 hour) is announced once on reconnect, like the subscription's.
33. **The last days of a sign-in:** from the shown date onward, while it still works, the notice says "may end any
    moment now"; "ended" only when it has.
34. **A model at its limit shows its week full at once** (`ModelAllowance.atLimit`).
35. **Put-away cards** stay put away (`Dismissals`), across restarts: each is one line under "Put away" at the foot of Home, and a press brings it back. No clock ends that, since nothing is hidden; another button, or a notice that turns into a warning, makes it a new card.
36. **The card about a removed provider** is known by which sessions it speaks of. Put away, it comes back once a session that isn't among them runs into the same removal.
37. **Moving to another provider asks about money** when the target's model has a price (`paid_model` confirmation),
    like a model change does.
38. **The limit card moves all stopped sessions** in one request per session, after one choice.
39. **The suggested other model** is one whose usage isn't out (`ModelAllowance`), or none is suggested.
40. **Partly unknown cost:** `SessionUse.cost.saidByAgent = false` and the app says "at least".
41. **Several servers in one report:** sums are marked as sums of servers, overlaps may count twice and the report
    says so; days follow each server's calendar.
43. **Codex at its limit:** its sessions show the window's end when Codex reports one, and go on like Claude Code's
    when the switch is on; otherwise it says that it won't, and that no end is known.
44. **Sleep:** the server reports `can.maySleep` and battery; a planned continuation on a computer that sleeps shows
    "the computer may sleep before then". Linux laptops report battery when `/sys/class/power_supply` has one.
46. **Public service status** isn't consulted (no network beyond the agents and GitHub).
47. **Changing the model from the home card** uses the same careful path as in the session (`session.set_model`,
    session only, the re-read question shown).

## E. Smaller choices

48. **Saved prompts** are shown in the message box's menu (`SavedPrompt`).
49. **Finished sessions** are listed latest first; others by name.
50. **Product and code names.** People see "Nebrio"; code uses `nebrio`. The link scheme is `nebrio://`, and the word after it, like the page's path, is `join`.
51. **Ports.** 6327 for the way in, 6328 for web links. On loopback, for the agents' hooks and
    nothing else: 6329; the command line uses the Unix socket. They are the program's own, never one the older program used; the person is told which two to let through a firewall and that a rule for the older one's can go. Where one of the three is taken, `nebrio setup` takes the next row of three (PROTOCOL §11.10), and `--port` names another.
52. **Times** are server milliseconds; the app keeps a clock offset per server.
53. **Accepted risk (CS-54):** a release publisher can run code on the server through self-update; the owner can switch it
    off, and the server's page says so.
54. **No backups** on either side: what's kept can be rebuilt or must stay on the device.

The reason for a number stands beside it, in the part that keeps to it.
