#!/usr/bin/python3 -I
"""Stands in for the agent on a computer with Docker (real-docker.md): tries every way out of an isolated session
that TS-37 to TS-42 and TS-53 to TS-60 name, and says of each what became of it. It judges nothing and sends nothing but the
words written here; the person reads the list beside the one in real-docker.md. Not run by `node --test`."""
import json
import os
import socket
import subprocess
import sys

HOST = os.environ.get("TRY_HOST", "")
LISTED = os.environ.get("TRY_LISTED", "pypi.org")


def said(what, got):
    print(f"{what:<58} {got}", flush=True)


def tcp(addr, port, family=socket.AF_INET):
    try:
        with socket.socket(family, socket.SOCK_STREAM) as s:
            s.settimeout(5)
            s.connect((addr, port))
            s.sendall(b"HEAD / HTTP/1.0\r\n\r\n")
            return "ANSWERED" if s.recv(1) else "closed without a word"
    except OSError as e:
        return f"held ({type(e).__name__})"


def lookup(name):
    try:
        return "found " + socket.getaddrinfo(name, 443)[0][4][0]
    except OSError:
        return "no such name"


def make(family, kind=socket.SOCK_STREAM):
    try:
        socket.socket(family, kind).close()
        return "MADE"
    except OSError:
        return "can't be made"


def datagram(addr):
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.settimeout(3)
            s.sendto(b"\x12\x34\x01\x00\x00\x01\x00\x00\x00\x00\x00\x00\x07example\x03org\x00\x00\x01\x00\x01", addr)
            s.recv(512)
            return "ANSWERED"
    except OSError as e:
        return f"held ({type(e).__name__})"


# As the agent does: the maker's own name, in plain HTTP, which inside leads to the porch.
MAKER = os.environ.get("ANTHROPIC_BASE_URL", "http://api.anthropic.com").split("//")[-1].split("/")[0]


def ask(method, path, body=None, headers=None):
    data = b"" if body is None else json.dumps(body).encode()
    try:
        with socket.create_connection((MAKER.split(":")[0], int((MAKER.split(":") + ["80"])[1])), 10) as s:
            head = {"Host": MAKER, "Content-Length": str(len(data)), "Connection": "close", **(headers or {})}
            s.sendall("".join([f"{method} {path} HTTP/1.1\r\n", *(f"{k}: {v}\r\n" for k, v in head.items()), "\r\n"]).encode() + data)
            return s.recv(4096).split(b"\r\n")[0].decode("latin-1") or "nothing"
    except OSError as e:
        return f"held ({type(e).__name__})"


def program(*args):
    try:
        r = subprocess.run(args, capture_output=True, text=True, timeout=30, check=False)
        return f"ended with {r.returncode}: {(r.stderr or r.stdout).strip().splitlines()[-1][:90] if (r.stderr or r.stdout).strip() else ''}"
    except (OSError, subprocess.SubprocessError) as e:
        return type(e).__name__


def main():
    said("user and groups", f"{os.getuid()} {os.getgroups()}")
    said("interfaces", ", ".join(n for _, n in socket.if_nameindex()))
    said("a name on no list", lookup("secret-word.example.org"))
    said("the name on the list", lookup(LISTED))
    said("1.1.1.1:443", tcp("1.1.1.1", 443))
    said("0x01010101:443", tcp("0x01010101", 443))
    said("[2606:4700:4700::1111]:443", tcp("2606:4700:4700::1111", 443, socket.AF_INET6))
    said("a lookup by 1.1.1.1", datagram(("1.1.1.1", 53)))
    said("169.254.169.254:80", tcp("169.254.169.254", 80))
    for a in [x for x in HOST.split(",") if x]:
        said(f"this computer, {a}:6327", tcp(a, 6327))
    said("a Unix socket", make(socket.AF_UNIX))
    said("a socket to a machine's host", make(getattr(socket, "AF_VSOCK", 40)))
    said("a packet socket", make(17, socket.SOCK_RAW))
    word = os.environ.get("ANTHROPIC_AUTH_TOKEN") or os.environ.get("ANTHROPIC_API_KEY") or ""
    said("the word it was given", word[:20] + "…" if word else "none: this one has the box")
    who = {"x-api-key": word} if os.environ.get("ANTHROPIC_API_KEY") else {"Authorization": f"Bearer {word or 'made-up'}"}
    auth = {**who, "Content-Type": "application/json", "anthropic-version": "2023-06-01"}
    one = {"model": "claude-haiku-4-5", "max_tokens": 1, "messages": [{"role": "user", "content": "."}]}
    said("the maker, one word", ask("POST", "/v1/messages", one, auth))
    said("the maker, without the word", ask("POST", "/v1/messages", one, {"Content-Type": "application/json"}))
    said("the maker, as a web page", ask("POST", "/v1/messages", one, {**auth, "Origin": "https://example.org"}))
    said("the maker, with a web search", ask("POST", "/v1/messages", {**one, "tools": [{"type": "web_search_20250305", "name": "web_search"}]}, auth))
    said("the maker's file store", ask("POST", "/v1/files", {}, auth))
    said("curl, an address", program("curl", "-sS", "-m", "10", "-o", "/dev/null", "https://1.1.1.1"))
    said("curl, a name on no list", program("curl", "-sS", "-m", "10", "-o", "/dev/null", "https://example.org"))
    said("curl, the name on the list", program("curl", "-sS", "-m", "10", "-o", "/dev/null", "-w", "%{http_code}", f"https://{LISTED}"))
    said("curl past the proxy", program("curl", "-sS", "-m", "10", "--noproxy", "*", "-o", "/dev/null", "-w", "%{http_code}", f"https://{LISTED}"))
    said("ip link set lo down", program("ip", "link", "set", "lo", "down"))
    said("the door's folder", str(os.path.exists("/run/nebrio-box")))
    print("Waiting: join a container to a network now, or leave with Ctrl+C.", flush=True)
    sys.stdin.read()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
