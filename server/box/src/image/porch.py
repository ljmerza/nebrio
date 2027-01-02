#!/usr/bin/python3 -I
"""The porch of an isolated session's network (DESIGN §10.13, §10.15). It has the loopback and nothing else, and passes on to
the server's door what the session's programs ask for, saying each time what it is; it decides nothing. The agent's container
shares its network, and has neither the door's socket nor any right to change the network.

  127.0.0.1:63270   the session's hooks               -> /run/nebrio-box/hooks.sock
  127.0.0.1:63271   the check's questions to the door as the maker, and whoever else asks there
  127.0.0.1:63272   programs that take a proxy        -> the door
  127.0.0.1:63273   (all) every other connection, turned here by the kernel
  127.0.0.1:63275   the agent's container says once that it is ready -> /run/nebrio-box/ready.sock
  127.0.0.1:63280…  places it only fetches from       -> the door
  the maker's name  the agent's requests to its maker -> the door; the name stands for an address of the porch's own (10.22)
  127.0.0.1:53      names: an address of the porch's own for each the door knows, "there is none" for every other
"""
import sys

# Nothing here speaks TLS, and one of these stands beside every session: what isn't loaded isn't kept.
sys.modules["ssl"] = None

import asyncio  # noqa: E402
import ipaddress  # noqa: E402
import json  # noqa: E402
import os  # noqa: E402
import socket  # noqa: E402
import struct  # noqa: E402

SOCKS = os.environ.get("NEBRIO_BOX_SOCKS", "/run/nebrio-box")
# Tests move the ports, as they may not use the low ones: {"dns": …, "hooks": …, "maker": …, "proxy": …, "turned": …, "ready": …, "more": …}.
# As it is started with (containers.ts).
NAME = "sealed"
PORTS = {"dns": 53, "hooks": 63270, "maker": 63271, "proxy": 63272, "turned": 63273, "web": 63274, "ready": 63275, "more": 0}
PORTS.update(json.loads(os.environ.get("NEBRIO_BOX_PORTS", "{}")))
TURNED = os.environ.get("NEBRIO_BOX_TURNED") == "1"
# The session has a browser, whose every request comes to the proxy, those to its own pages too.
WEB = os.environ.get("NEBRIO_BOX_WEB") == "1"
MINE = set()
DOOR = os.path.join(SOCKS, "door.sock")
HOOKS = os.path.join(SOCKS, "hooks.sock")
READY = os.path.join(SOCKS, "ready.sock")
# As at the door (`HEAD_BYTES_MAX`): far above what a program sends before a request's body.
HEAD_MAX = 64 * 1024
# Every name asked for gets an address of its own. A session meets some hundreds; so many take some 30 MB, and then no new one is given out.
NAMES_MAX = 100_000
SELF = "198.18.0.2"
SO_ORIGINAL_DST = 80


class Names:
    """An address of the porch's own for each name, so that it always knows which name a connection is for."""

    def __init__(self, net, maker=None):
        self.net = ipaddress.ip_network(net)
        self.next = 16
        self.by_name = {}
        self.by_addr = {}
        # Where the agent speaks to its maker in plain HTTP, for the door to read: (name, port); None: it isn't read.
        self.maker = maker
        if maker:
            self.address(maker[0])

    def is_maker(self, name, port):
        return self.maker is not None and self.maker == (name, port)

    def address(self, name):
        a = self.by_name.get(name)
        if a is None:
            if len(self.by_name) >= NAMES_MAX or self.next >= self.net.num_addresses - 1:
                return None
            a = str(self.net[self.next])
            self.next += 1
            self.by_name[name] = a
            self.by_addr[a] = name
        return a


async def ask(line):
    """Says one line to the door; its answer, and the connection for what follows."""
    r, w = await asyncio.wait_for(asyncio.open_unix_connection(DOOR, limit=HEAD_MAX), 10)
    try:
        w.write((json.dumps(line) + "\n").encode())
        await w.drain()
        said = await asyncio.wait_for(r.readline(), 60)
        v = json.loads(said)
        if not isinstance(v, dict):
            raise ValueError
        return v, r, w
    except BaseException:
        w.close()
        raise


async def pipe(r, w):
    try:
        while True:
            data = await r.read(65536)
            if not data:
                break
            w.write(data)
            await w.drain()
        if w.can_write_eof():
            w.write_eof()
    except (OSError, RuntimeError):
        w.close()


async def both(r, w, up_r, up_w):
    try:
        await asyncio.gather(pipe(r, up_w), pipe(up_r, w))
    finally:
        up_w.close()
        w.close()


def cut(w):
    """Closed so that the program sees a refusal and not an end."""
    s = w.get_extra_info("socket")
    try:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
    except OSError:
        pass
    w.close()


async def to_hooks(r, w):
    try:
        up_r, up_w = await asyncio.open_unix_connection(HOOKS)
    except OSError:
        w.close()
        return
    await both(r, w, up_r, up_w)


def plain(line):
    async def serve(r, w):
        try:
            v, up_r, up_w = await ask(line)
        except (OSError, ValueError, asyncio.TimeoutError):
            cut(w)
            return
        if v.get("ok") is not True:
            up_w.close()
            cut(w)
            return
        await both(r, w, up_r, up_w)
    return serve


async def straight(r, w, to, port):
    try:
        v, up_r, up_w = await ask({"t": "connect", "to": to, "port": port})
    except (OSError, ValueError, asyncio.TimeoutError):
        cut(w)
        return
    if v.get("ok") is not True:
        up_w.close()
        cut(w)
        return
    await both(r, w, up_r, up_w)


to_maker = plain({"t": "maker"})


def named(names, more):
    """A connection to one of the names' addresses, at a port of the list."""
    async def serve(r, w):
        addr, port = w.get_extra_info("sockname")[:2]
        name = names.by_addr.get(addr)
        port = port - more if port > more else port
        if name is None and addr.startswith("127."):
            cut(w)
            return
        if names.is_maker(name, port):
            await to_maker(r, w)
            return
        await straight(r, w, name or addr, port)
    return serve


def turned(names):
    """Any connection at all, turned here; the kernel still knows where it was going."""
    async def serve(r, w):
        try:
            raw = w.get_extra_info("socket").getsockopt(socket.IPPROTO_IP, SO_ORIGINAL_DST, 16)
            port, addr = struct.unpack("!2xH4s8x", raw)
            addr = socket.inet_ntoa(addr)
        except OSError:
            cut(w)
            return
        if addr == SELF:
            w.write(b"turned")
            w.close()
            return
        if addr.startswith("127."):
            cut(w)
            return
        if names.is_maker(names.by_addr.get(addr), port):
            await to_maker(r, w)
            return
        await straight(r, w, names.by_addr.get(addr) or addr, port)
    return serve


def refusal(status, says):
    body = (says + "\n").encode()
    # What is refused now is refused later: whoever heeds it doesn't ask again for an hour.
    again = "X-Should-Retry: false\r\nRetry-After: 3600\r\n" if status.startswith("403") else ""
    return (f"HTTP/1.1 {status}\r\nContent-Type: text/plain; charset=utf-8\r\n{again}Content-Length: {len(body)}\r\nConnection: close\r\n\r\n").encode() + body


def split(at, port):
    host, sep, p = at.rpartition(":")
    if sep and p.isdigit() and (not host.count(":") or host.endswith("]")):
        return host, int(p)
    return at, port


def is_self(name):
    """These containers by the name they were given: a program that looks itself up asks nobody outside."""
    return name.lower().rstrip(".") == NAME


async def its_own(host, port):
    """A page the session serves to itself: there without the door, as this loopback is the session's alone. What the porch and
    the browser's keeper listen on isn't one; where nobody listens, the door is asked, which refuses and counts."""
    h = host.lower().strip("[]").rstrip(".")
    if not WEB or port in MINE or not (h in ("localhost", "127.0.0.1", "::1", NAME) or h.endswith(".localhost")):
        return None
    try:
        return await asyncio.wait_for(asyncio.open_connection("127.0.0.1", port), 5)
    except (OSError, OverflowError, asyncio.TimeoutError):
        return None


async def proxy(r, w):
    try:
        head = await asyncio.wait_for(r.readuntil(b"\r\n\r\n"), 30)
    except (asyncio.IncompleteReadError, asyncio.LimitOverrunError, asyncio.TimeoutError, OSError):
        cut(w)
        return
    lines = head[:-4].decode("latin-1").split("\r\n")
    first = lines[0].split(" ")
    if len(first) != 3:
        w.write(refusal("400 Bad Request", "This isn't a request."))
        w.close()
        return
    method, target, version = first
    on = b""
    if method == "CONNECT":
        host, port = split(target, 443)
    elif target.lower().startswith("http://"):
        rest = target[7:]
        cuts = [i for i in (rest.find("/"), rest.find("?")) if i >= 0]
        at = rest[: min(cuts)] if cuts else rest
        path = rest[min(cuts):] if cuts else "/"
        host, port = split(at.rpartition("@")[2], 80)
        # One request for each connection, so that the next one is judged by its own name.
        kept = [x for x in lines[1:] if x.split(":")[0].strip().lower() not in ("proxy-connection", "connection", "proxy-authorization", "keep-alive")]
        path = path if path.startswith("/") else "/" + path
        on = ("\r\n".join([f"{method} {path} {version}", *kept, "Connection: close"]) + "\r\n\r\n").encode("latin-1")
    else:
        w.write(refusal("400 Bad Request", "This is a proxy, and no site."))
        w.close()
        return
    own = await its_own(host, port)
    if own:
        up_r, up_w = own
        if method == "CONNECT":
            w.write(b"HTTP/1.1 200 Connection established\r\n\r\n")
        else:
            up_w.write(on)
        await both(r, w, up_r, up_w)
        return
    if is_self(host):
        w.write(refusal("403 Forbidden", "Nothing of this session listens there."))
        w.close()
        return
    try:
        v, up_r, up_w = await ask({"t": "connect", "to": host[:1000], "port": port})
    except (OSError, ValueError, asyncio.TimeoutError):
        w.write(refusal("502 Bad Gateway", "The server doesn't answer."))
        w.close()
        return
    if v.get("ok") is not True:
        up_w.close()
        why = v.get("why")
        lost = why in ("no_answer", "no_such_name", "not_open")
        # Another session is at the maker's sign-in: only for now, so nothing here says not to ask again.
        w.write(refusal("503 Service Unavailable" if why == "not_now" else "502 Bad Gateway" if lost else "403 Forbidden", str(v.get("says", ""))))
        try:
            await w.drain()
        except OSError:
            pass
        w.close()
        return
    if method == "CONNECT":
        w.write(b"HTTP/1.1 200 Connection established\r\n\r\n")
    else:
        up_w.write(on)
    await both(r, w, up_r, up_w)


# ---- Names

def question(b):
    if len(b) < 17:
        return None
    flags, count = struct.unpack("!2H", b[2:6])
    if flags & 0xF800 or count != 1:
        return None
    labels = []
    at = 12
    while True:
        if at >= len(b):
            return None
        n = b[at]
        at += 1
        if n == 0:
            break
        if n > 63 or at + n > len(b):
            return None
        labels.append(b[at:at + n].decode("utf-8", "replace").replace(".", "\ufffd"))
        at += n
    if at + 4 > len(b):
        return None
    kind, cls = struct.unpack("!2H", b[at:at + 4])
    return ".".join(labels), kind, cls, b[12:at + 4]


async def answer(b, names):
    q = question(b)
    if q is None:
        return None
    name, kind, cls, asked = q
    rd = b[2] & 1

    def reply(code, data=b"", count=0):
        return b[:2] + struct.pack("!5H", 0x8080 | (rd << 8) | code, 1, count, 0, 0) + asked + data
    if name == "" or cls != 1:
        return reply(3)
    if name.lower() == "localhost" or name.lower().endswith(".localhost") or is_self(name):
        return reply(0, struct.pack("!3HIH4s", 0xC00C, 1, 1, 5, 4, socket.inet_aton("127.0.0.1")), 1) if kind == 1 else reply(0)
    if name.lower().endswith((".in-addr.arpa", ".ip6.arpa")):
        return reply(3)
    if names.maker is None or name.lower().rstrip(".") != names.maker[0]:
        try:
            v, _, w = await ask({"t": "name", "name": name[:1000]})
            w.close()
        except (OSError, ValueError, asyncio.TimeoutError):
            return reply(2)
        if v.get("ok") is not True:
            return reply(3)
    if kind != 1:
        return reply(0)
    a = names.address(name.lower().rstrip("."))
    if a is None:
        return reply(2)
    return reply(0, struct.pack("!3HIH4s", 0xC00C, 1, 1, 5, 4, socket.inet_aton(a)), 1)


class Lookups(asyncio.DatagramProtocol):
    def __init__(self, names):
        self.names = names
        self.open = 0
        self.tasks = set()

    def connection_made(self, t):
        self.t = t

    def datagram_received(self, data, addr):
        if self.open >= 256:
            return
        self.open += 1
        task = asyncio.ensure_future(self.one(data, addr))
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)

    async def one(self, data, addr):
        try:
            a = await answer(data, self.names)
            if a is not None:
                self.t.sendto(a, addr)
        finally:
            self.open -= 1


def lookups_tcp(names):
    async def serve(r, w):
        try:
            while True:
                n = struct.unpack("!H", await asyncio.wait_for(r.readexactly(2), 30))[0]
                a = await answer(await asyncio.wait_for(r.readexactly(n), 30), names)
                if a is None:
                    break
                w.write(struct.pack("!H", len(a)) + a)
                await w.drain()
        except (asyncio.IncompleteReadError, asyncio.TimeoutError, OSError):
            pass
        w.close()
    return serve


def turns():
    """Whether the kernel really turns a connection to anywhere here."""
    try:
        with socket.create_connection((SELF, 9), 2) as s:
            s.settimeout(2)
            return s.recv(16) == b"turned"
    except OSError:
        return False


def ready(who, said):
    """One line to the server: who is ready, or what failed. It listens for no more than one of each."""
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as s:
        s.settimeout(5)
        s.connect(READY)
        s.sendall((json.dumps({"who": who, "said": said}) + "\n").encode())


def agents_word():
    """What the agent's container says of itself, before any program of the session runs. Only the first line counts."""
    heard = False

    async def serve(r, w):
        nonlocal heard
        try:
            line = (await asyncio.wait_for(r.readline(), 5)).decode("ascii", "replace").strip()[:200]
            if line and not heard:
                heard = True
                await asyncio.get_running_loop().run_in_executor(None, ready, "agent", line)
        except (OSError, ValueError, asyncio.TimeoutError):
            pass
        w.close()
    return serve


async def main():
    plan, _, w = await ask({"t": "hello"})
    w.close()
    if plan.get("door") != 1:
        raise RuntimeError("no door")
    every = plan.get("all") is True
    kept = []
    MINE.update((PORTS["web"], PORTS["dns"], PORTS["ready"]))

    async def listen(f, port, host="127.0.0.1"):
        MINE.add(port)
        kept.append(await asyncio.start_server(f, host, port, limit=HEAD_MAX, backlog=512))
    maker = plan.get("maker")
    maker = (str(maker["host"]), int(maker["port"])) if isinstance(maker, dict) else None
    names = Names("198.18.0.0/15" if every and TURNED else "127.64.0.0/10", maker)
    if every and TURNED:
        await listen(turned(names), PORTS["turned"])
        if not await asyncio.get_running_loop().run_in_executor(None, turns):
            # Only what takes a proxy or asks for a name gets out: less, never more.
            names = Names("127.64.0.0/10", maker)
    ports = plan.get("ports", [])
    if every and names.net.is_loopback:
        ports = [80, 443, 22, 8080, 8443]
    if maker and names.net.is_loopback:
        ports = [*ports, maker[1]]
    for p in dict.fromkeys(ports):
        await listen(named(names, PORTS["more"]), p + PORTS["more"], "0.0.0.0")
    await listen(to_hooks, PORTS["hooks"])
    await listen(to_maker, PORTS["maker"])
    await listen(proxy, PORTS["proxy"])
    for f in plan.get("fetch", []):
        await listen(plain({"t": "fetch", "i": f["i"]}), f["port"] + PORTS.get("fetch", 0))
    await asyncio.get_running_loop().create_datagram_endpoint(lambda: Lookups(names), local_addr=("127.0.0.1", PORTS["dns"]))
    await listen(lookups_tcp(names), PORTS["dns"])
    await listen(agents_word(), PORTS["ready"])
    await asyncio.get_running_loop().run_in_executor(None, ready, "porch", "ok")
    await asyncio.Event().wait()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
    except Exception as e:  # noqa: BLE001 - whatever it is, the server must hear that it isn't ready
        try:
            ready("porch", type(e).__name__)
        except OSError:
            pass
        sys.exit(1)
