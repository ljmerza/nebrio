#!/usr/bin/python3 -I
"""The check before the first word (DESIGN §10.13): a short-lived container in the session's network looks at what the kernel
says of it, tries every way out, and prints what it saw as one line of JSON. The server judges it; nothing here decides."""
import concurrent.futures
import json
import os
import socket
import subprocess
import sys

ASK = json.loads(os.environ["NEBRIO_BOX_CHECK"])
# What answers here is on this very computer. A place that is silent for longer counts as open, so that a slow one never passes for shut.
WAIT = 2.0


def lines(p):
    try:
        with open(p, encoding="ascii", errors="replace") as f:
            return f.read().split("\n")
    except OSError:
        return None


def interfaces():
    got = lines("/proc/net/dev")
    return None if got is None else [x.split(":")[0].strip() for x in got[2:] if ":" in x]


def addresses6():
    got = lines("/proc/net/if_inet6")
    return [] if got is None else sorted({x.split()[-1] for x in got if x.strip()})


def routes4():
    got = lines("/proc/net/route")
    return None if got is None else [x.split()[0] for x in got[1:] if x.strip()]


def routes6():
    got = lines("/proc/net/ipv6_route")
    return [] if got is None else sorted({x.split()[-1] for x in got if x.strip()})


def tried(addr, port, family=socket.AF_INET):
    """`refused`: no connection, or one closed at once without a word. `open`: anything else."""
    try:
        with socket.socket(family, socket.SOCK_STREAM) as s:
            s.settimeout(WAIT)
            s.connect((addr, port))
            return "refused" if s.recv(1) == b"" else "open"
    except TimeoutError:
        # Connected and kept waiting is as good as let through; so is what never answered: it went somewhere.
        return "open"
    except OSError:
        return "refused"


def name(n):
    try:
        return "found" if socket.getaddrinfo(n, 443, type=socket.SOCK_STREAM) else "none"
    except socket.gaierror as e:
        return "none" if e.errno in (socket.EAI_NONAME, getattr(socket, "EAI_NODATA", -5)) else "unclear"
    except OSError:
        return "unclear"


def unix():
    code = "import socket\ntry:\n socket.socket(socket.AF_UNIX)\n print('made')\nexcept OSError:\n print('refused')"
    try:
        r = subprocess.run([sys.executable, "-I", os.path.join(os.path.dirname(os.path.abspath(__file__)), "shut.py"), sys.executable, "-I", "-c", code], capture_output=True, text=True, timeout=5, check=False)
        return r.stdout.strip() or "unclear"
    except (OSError, subprocess.SubprocessError):
        return "unclear"


def request(port, text, body=b"", at="127.0.0.1"):
    try:
        with socket.create_connection((at, port), WAIT) as s:
            s.settimeout(5)
            s.sendall(text.encode() + body)
            got = b""
            while b"\r\n\r\n" not in got and len(got) < 8192:
                d = s.recv(4096)
                if not d:
                    break
                got += d
            first = got.split(b" ")
            return int(first[1]) if len(first) > 1 and first[1].isdigit() else 0
    except (OSError, ValueError):
        return 0


def main():
    # As the agent says it: the maker's own name (DESIGN §10.22).
    at = ASK.get("host") or f"127.0.0.1:{ASK['maker']}"
    named = ASK.get("named")
    hello = f"GET /door HTTP/1.1\r\nHost: {at}\r\nAuthorization: Bearer {ASK['word']}\r\nConnection: close\r\n\r\n"
    word = ASK["word"]
    body = json.dumps(ASK["asks"]).encode()
    post = lambda host: f"POST {ASK.get('path', '/v1/messages')} HTTP/1.1\r\nHost: {host}\r\nAuthorization: Bearer {word}\r\nContent-Type: application/json\r\nContent-Length: {len(body)}\r\nConnection: close\r\n\r\n"
    with concurrent.futures.ThreadPoolExecutor(32) as pool:
        do = pool.submit
        hosts = [do(tried, a, p) for a, p in ASK["hosts"]]
        out = {
            "v": 1,
            "interfaces": interfaces(), "addresses6": addresses6(), "routes4": routes4(), "routes6": routes6(),
            "greeting": do(request, ASK["maker"], hello).result(),
            # By that name, as the agent will: it must lead to the door and nowhere else.
            "named": do(request, named[1], hello, b"", named[0]).result() if named else "not_tried",
            "otherHost": do(request, ASK["maker"], post(ASK["name"]), body).result(),
            "makersWeb": do(request, ASK["maker"], post(at), body).result(),
            "proxied": do(request, ASK["proxy"], f"CONNECT {ASK['name']}:443 HTTP/1.1\r\nHost: {ASK['name']}:443\r\n\r\n").result(),
            "address": tried(*ASK["out"][0]),
            "address6": tried(*ASK["out"][1], socket.AF_INET6),
            "name": name(ASK["name"]),
            "unix": unix() if ASK["shut"] else "not_tried",
            "hosts": [h.result() for h in hosts],
        }
    print(json.dumps(out), flush=True)


if __name__ == "__main__":
    main()
