#!/usr/bin/env python3
"""A made-up agent program that asks at its first start what the real one was seen to ask, by the same marks. What it asks
otherwise stands in `<this file's folder>/how.json`: `more` (words at the end of its warning), `other` (one more question at the end),
`looks`, `elsewhere` (it keeps its answers in another file), `marks` (how it draws its choices: `now` before the one it stands on, `in_force`
before the one that counts now, `plain` before the others, `title` before the question about the folder, `after` behind the one that counts), `third` (a third choice
below a yes and a no), `above` (one above them), `prompt` (what its own prompt begins with). It is no agent, and reaches nothing but what its variables name."""
import json
import os
import select
import socket
import ssl
import sys
import termios
import tty

HERE = os.path.dirname(os.path.realpath(__file__))


def load(p):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


how = load(os.path.join(HERE, "how.json"))
if sys.argv[1:] == ["--version"]:
    print(f"{how.get('version', '2.1.361')} (Made up)")
    sys.exit(0)

config = os.environ["CLAUDE_CONFIG_DIR"]
mine = load(os.path.join(config, "elsewhere.json" if how.get("elsewhere") else ".claude.json"))
settings = load(os.path.join(config, "settings.json"))
RULE = "─" * 100


def reached():
    host, port = os.environ["HTTPS_PROXY"].removeprefix("http://").split(":")
    try:
        s = socket.create_connection((host, int(port)), timeout=5)
        s.sendall(b"CONNECT maker.example:443 HTTP/1.1\r\nHost: maker.example:443\r\n\r\n")
        if b" 200 " not in s.recv(4096):
            return False
        x = ssl.create_default_context(cafile=os.environ["NODE_EXTRA_CA_CERTS"]).wrap_socket(s, server_hostname="maker.example")
        x.sendall(b"GET /hello HTTP/1.1\r\nHost: maker.example\r\n\r\n")
        return b" 200 " in x.recv(4096)
    except (OSError, ssl.SSLError):
        return False


def page(*rows):
    sys.stdout.write("\x1b[2J\x1b[H" + "\r\n".join(rows))
    sys.stdout.flush()


def choices(labels, now, in_force=None, numbered=True, col=1):
    """One row for each choice, as this version draws them."""
    m = how.get("marks")
    out = []
    for i, x in enumerate(labels):
        n = f"{i + 1}. " if numbered else ""
        if m is None:
            out.append(f"{' ' * col}{'❯' if i == now else ' '} {n}{x}{' ✔' if i == in_force else ''}")
        elif i == now or i == in_force:
            out.append(f"{' ' * col}{m['now'] if i == now else ''}{m['in_force'] if i == in_force or in_force is None else ''}{x}{m.get('after', '') if i == in_force else ''}")
        else:
            out.append(f"{' ' * col}{m['plain']}{x}")
    return out


def key():
    while not select.select([sys.stdin], [], [], 30)[0]:
        sys.exit(1)
    return os.read(0, 16)


tty.setraw(0, termios.TCSANOW)
if not reached():
    page("Unable to connect to the maker's services")
    sys.exit(1)
if not mine.get("hasCompletedOnboarding"):
    looks = how.get("looks", ["Dark mode", "Light mode", "Dark mode (colorblind-friendly)"])
    page(
        "Welcome to Claude Code v2.1.361", "…………………………", "", "     *       █████▓▓░", "", " Let's get started.", "", " Choose the text style that looks best with your terminal", " To change this later, run /theme", "",
        *choices(looks, 0, 0), "", " 1  function greet() {", ' 2 +  console.log("Hello, Claude!");',
    )
    key()
    if not mine.get("customApiKeyResponses", {}).get("approved", [""])[0] == os.environ.get("ANTHROPIC_API_KEY", "")[-20:]:
        page(" Detected a custom API key in your environment", "", " Do you want to use this API key?", "   1. Yes", " ❯ 2. No (recommended) ✔")
        key()
    page(
        "Welcome to Claude Code v2.1.361", "…………………………", "", " Security notes:", "", " 1. Claude can make mistakes", "    You should always review Claude's responses, especially when", "    running code.", "",
        " 2. Due to prompt injection risks, only use it with code you trust", "", " Press Enter to continue…",
    )
    key()
gap = [""] if "apart" in how else []
if not mine.get("projects", {}).get(os.getcwd(), {}).get("hasTrustDialogAccepted"):
    page(RULE, f" {how.get('marks', {}).get('title', '')}Trust this folder?", *gap, f" {os.getcwd()}", *gap, " Files here can run code without asking. Learn more: https://code.claude.com/docs/en/permissions", *gap, *choices([*how.get("above", []), "No, exit", "Yes, I trust this folder", *how.get("third", [])], 0, numbered=False), " enter to confirm · esc to cancel")
    key()
if "--dangerously-skip-permissions" in sys.argv and not settings.get("skipDangerousModePermissionPrompt"):
    page(
        RULE, "  WARNING: Claude Code running in Bypass Permissions mode", "", "  In Bypass Permissions mode, Claude Code will not ask for your approval before running potentially dangerous commands.",
        "  This mode should only be used in a sandboxed container/VM that has restricted internet access and can easily be restored if damaged.", "",
        "  By proceeding, you accept all responsibility for actions taken while running in Bypass Permissions mode.", *(["", f"  {how['more']}"] if "more" in how else []), "",
        *choices([*how.get("above", []), "No, exit", "Yes, I accept", *how.get("third", [])], 0, col=2), "", "  Enter to confirm · Esc to cancel",
    )
    key()
if how.get("other"):
    page(RULE, "  Shall it send a postcard?", "", "  ❯ 1. Yes", "    2. No", "", "  Enter to confirm · Esc to cancel")
    key()
page("─" * 160, how.get("prompt", "❯ "), "─" * 160, "  ⏵⏵ bypass permissions on (shift+tab to cycle)")
key()
