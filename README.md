# Nebrio

Leave the desk while your coding agents work. When one of them wants to run a command or asks you something, your phone says so, or the app at another desk, and you answer there. You also see what each session is doing and what it changed, write the next message, and start a new one.

<p>
<img src="app/demo/pictures/home.png" width="270" alt="The first page on a phone: two sessions need input, with Deny and Approve side by side, and two are working.">
&nbsp;
<img src="app/demo/pictures/answer.png" width="270" alt="A session on a phone: the agent has made a search faster, with a table of the times before and now, a drawing of how it works, and all tests passed.">
</p>

*Two pages of the app on a phone, with made-up projects.*

It works with **Claude Code** and **Codex**, which you install and sign in to yourself. Nebrio isn't made by, or connected with, Anthropic or OpenAI. Claude Code and Codex are their programs, and your account with them is yours.

## What there is

- **A server** on each computer your agents work on, for Linux and Mac. Nothing goes through a computer of ours: your phone talks to yours directly, over your own network or VPN.
- **An app** for Android phones (10 or newer) and for desktops: Linux, Mac and Windows. One app shows all your computers together.

A question waits for you as long as it takes: nothing an agent asks is denied or answered because time went by. What a session started stands under it in the list, so you see at once who works for whom.

For each session you can choose what Claude Code runs on: one of several subscriptions, an Anthropic API key, or a service such as OpenRouter. Nothing changes over by itself.

You can also plan sessions for later, see your usage and when the limits reset, open a session's terminal, look at the web page an agent is building, and give a task to an *isolated* session: an agent shut in a container that reaches one folder, and the internet only if you say so (on Linux).

## Begin

1. On the computer with the agents, put in the server. The [install guide](docs/INSTALL.md) says how; it asks before it does anything, and ends with a code.
2. Scan the code with the phone. Its page leads you to the app and pairs it.

If you have the older Nebrio, read [what to do first](docs/INSTALL.md#if-you-have-the-older-nebrio): its phone app has to be taken off before this one goes on.

## What it doesn't do

- There is no app for iPhones, and no server for Windows itself. On Windows it can run [in a container](container/README.md).
- It doesn't open a way in from the internet. Away from home you need a VPN into your network.
- It isn't an agent and brings no account. What the agents cost, their makers charge you.
- An agent has your rights on your computer, with Nebrio as without. Before you approve something, read what it is.

## What isn't tried yet

This is the first release. Every part has its tests, but they run against stand-ins, on Linux. Nobody has tried yet:

- a real Mac: neither the server nor the app;
- a real Windows, and a real phone: the app ran in tests of its pages and parts only;
- a whole computer over days: the service was installed, killed, started again with the computer and removed in a small Ubuntu inside a container;
- Codex itself: the tests have a stand-in for it. With a real Claude Code (2.1.358, on Linux) a whole session was gone through;
- other makers' services by key: Claude Code can be led to one from the app, and none was tried with a real key.

So expect to find things, and tell us: [CONTRIBUTING.md](CONTRIBUTING.md) says how.

## More

- [Installing, updating, taking it off](docs/INSTALL.md)
- [What protects you and what doesn't](SECURITY.md)
- [Building it and changing it](CONTRIBUTING.md)

Nebrio is under the [MIT licence](LICENSE). What others made that is in it keeps its own; `nebrio licences` lists it, and so do the app's settings.
