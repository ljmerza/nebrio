#!/usr/bin/env python3
"""Reads the agent's own first questions off its screen (DESIGN §10.24), when the server asks: in a container of its own with no
network, no sign-in, no folder of anybody's and nothing kept.

NEBRIO_BOX_ASK is one line of JSON: the agent's program, the size of the terminal, and `runs`. For each run the agent begins in a new empty
folder with the files named there, in a terminal that is always the same (the words depend on it), and what it wrote so far is kept each
time it falls quiet; then the next key is pressed. Which words are a question, the server decides (src/first-questions.ts): nothing
here is an answer to anything, as all of it is gone with the container.

The agent asks nothing before it has reached its maker. So a made-up one stands on this container's own loopback, by the variables the
maker documents for a proxy and for a company's certificate: it says {} to everything and is told nothing but a made-up key.

Prints one line: {"v":1,"version":…,"runs":{name:[base64,…]}}."""
import base64
import fcntl
import json
import os
import pty
import select
import signal
import socket
import ssl
import struct
import subprocess
import sys
import tempfile
import termios
import threading
import time

# So long without a word: what is on the screen is the whole question. A made-up agent needs less (`quiet` of what it is told).
QUIET = 0.8
# For the first page the program has to start, on a small computer too; for each further one it only answers a key. Too short, and a question is
# missed that then stops a session at its beginning; too long costs whoever waits for the image some seconds, once.
FIRST = 12.0
NEXT = 6.0
# A screen drawn anew a hundred times is less.
MOST = 1024 * 1024


def openssl(*args, **more):
    subprocess.run(["openssl", *args], check=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **more)


class MadeUpMaker:
    """Answers whoever comes as a proxy asks for them, each name with a certificate made for it here."""

    def __init__(self, at):
        self.at = at
        self.ca = os.path.join(at, "ca.pem")
        self.key = os.path.join(at, "key.pem")
        openssl("req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", self.key, "-out", self.ca, "-days", "2", "-subj", "/CN=made up here",
                "-addext", "keyUsage=critical,keyCertSign")
        self.lock = threading.Lock()
        self.made = {}
        self.s = socket.create_server(("127.0.0.1", 0))
        self.port = self.s.getsockname()[1]
        threading.Thread(target=self.serve, daemon=True).start()

    def serve(self):
        while True:
            c, _ = self.s.accept()
            threading.Thread(target=self.one, args=(c,), daemon=True).start()

    def context(self, host):
        with self.lock:
            if host not in self.made:
                n = os.path.join(self.at, str(len(self.made)))
                with open(n + ".ext", "w", encoding="ascii") as f:
                    f.write(f"subjectAltName=DNS:{host}\nbasicConstraints=critical,CA:false\nsubjectKeyIdentifier=hash\nauthorityKeyIdentifier=keyid\n")
                openssl("req", "-new", "-key", self.key, "-subj", "/CN=made up here too", "-out", n + ".csr")
                openssl("x509", "-req", "-in", n + ".csr", "-CA", self.ca, "-CAkey", self.key, "-set_serial", str(len(self.made) + 2), "-days", "2", "-extfile", n + ".ext", "-out", n + ".pem")
                x = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
                x.load_cert_chain(n + ".pem", self.key)
                self.made[host] = x
            return self.made[host]

    def head(self, c):
        b = b""
        while b"\r\n\r\n" not in b:
            got = c.recv(65536)
            if not got or len(b) > 65536:
                return None, b""
            b += got
        top, _, rest = b.partition(b"\r\n\r\n")
        return top.decode("latin-1"), rest

    def one(self, c):
        try:
            # Whatever was opened and says nothing is let go: these are made-up answers to one program that asks at once.
            c.settimeout(30)
            top, _ = self.head(c)
            if top is None:
                return
            method, target = top.split(" ")[:2]
            if method == "CONNECT":
                host = target.rsplit(":", 1)[0]
                if not all(x.isalnum() or x in ".-" for x in host):
                    return
                c.sendall(b"HTTP/1.1 200 OK\r\n\r\n")
                c = self.context(host).wrap_socket(c, server_side=True)
                top, rest = self.head(c)
                if top is None:
                    return
            c.sendall(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}")
        except (OSError, ValueError, subprocess.SubprocessError):
            pass
        finally:
            c.close()


def run(ask, what, maker, key):
    home = tempfile.mkdtemp(prefix="ask-")
    config = os.path.join(home, ".claude")
    os.mkdir(config, 0o700)
    folder = ask["folder"]
    os.makedirs(folder, exist_ok=True)
    for name, v in what.get("files", {}).items():
        if "/" in name:
            raise ValueError("name")
        with open(os.path.join(config, name), "w", encoding="utf-8") as f:
            json.dump(v, f)
    env = {
        "HOME": home, "PATH": "/usr/local/bin:/usr/bin:/bin", "TERM": "xterm-256color", "LANG": "C.UTF-8", "USER": "sealed", "SHELL": "/bin/bash", "CLAUDE_CONFIG_DIR": config,
        "DISABLE_AUTOUPDATER": "1", "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1", "HTTPS_PROXY": f"http://127.0.0.1:{maker.port}", "HTTP_PROXY": f"http://127.0.0.1:{maker.port}",
        "NO_PROXY": "", "NODE_EXTRA_CA_CERTS": maker.ca, "ANTHROPIC_API_KEY": key,
    }
    pid, fd = pty.fork()
    if pid == 0:
        try:
            os.chdir(folder)
            os.execve(ask["program"], [ask["program"], *what.get("args", [])], env)
        finally:
            os._exit(127)
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", ask["rows"], ask["cols"], 0, 0))
    seen = []
    got = b""
    over = False
    try:
        for i, press in enumerate([None, *what.get("keys", [])]):
            if press is not None:
                os.write(fd, press.encode())
            end = time.monotonic() + (FIRST if i == 0 else NEXT)
            began = len(got)
            last = None
            while not over and len(got) < MOST and time.monotonic() < end:
                if last is not None and time.monotonic() - last >= ask.get("quiet", QUIET):
                    break
                if not select.select([fd], [], [], 0.05)[0]:
                    continue
                try:
                    b = os.read(fd, 65536)
                except OSError:
                    b = b""
                if not b:
                    over = True
                    break
                got += b
                last = time.monotonic()
            if i > 0 and len(got) == began:
                break
            seen.append(base64.b64encode(got).decode())
            if over:
                break
    finally:
        for f in (lambda: os.killpg(pid, signal.SIGKILL), lambda: os.kill(pid, signal.SIGKILL), lambda: os.waitpid(pid, 0), lambda: os.close(fd)):
            try:
                f()
            except OSError:
                pass
    return {"seen": seen, "ended": over}


def main():
    ask = json.loads(os.environ.pop("NEBRIO_BOX_ASK"))
    try:
        # Its first start, on a small computer.
        said = subprocess.run([ask["program"], "--version"], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=20, check=False).stdout
    except OSError:
        said = b""
    version = said.decode("utf-8", "replace")[:200].strip()
    if version == "":
        # It doesn't run here at all: there is nothing to ask it.
        print(json.dumps({"v": 1, "version": "", "runs": {}}), flush=True)
        return
    at = tempfile.mkdtemp(prefix="maker-")
    maker = MadeUpMaker(at)
    out = {"v": 1, "version": version, "runs": {w["name"]: run(ask, w, maker, ask["key"]) for w in ask["runs"]}}
    print(json.dumps(out), flush=True)
    # The threads of the made-up maker are nobody's to wait for.
    os._exit(0)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, subprocess.SubprocessError) as e:
        print(f"ask: {type(e).__name__}", file=sys.stderr)
        sys.exit(1)
