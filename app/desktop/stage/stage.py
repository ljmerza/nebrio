#!/usr/bin/env python3
"""A display for a computer that has none, for trying the desktop app's real window.

    python3 desktop/stage/stage.py [--size 1280x800] [--socket path] [--display 9] -- command...

Starts Xwayland on a made-up Wayland compositor (this file: just enough of the protocol for one window that nobody
looks at), runs the command with DISPLAY set to it, and ends the display with the command. The display listens on a
local socket only its owner can open (stage-9 here, or --socket; removed at the end), and needs no graphics card. A key held
does not repeat (the hands that press them here may be slower than the repeat). $XWAYLAND says where Xwayland is when
it isn't on PATH.
"""
import array, os, select, shutil, signal, socket, struct, subprocess, sys, time

GLOBALS = [("wl_compositor", 4), ("wl_subcompositor", 1), ("wl_shm", 1), ("wl_output", 3), ("xdg_wm_base", 2)]


class Stage:
    """The compositor's side of one Wayland connection."""

    def __init__(self, sock, width, height):
        self.sock, self.width, self.height = sock, width, height
        self.data, self.fds = b"", []
        self.kind = {1: "wl_display"}      # object id -> interface
        self.serial = 0
        self.pending, self.frames = {}, []  # surface -> [buffer, callbacks]; callbacks waiting for the next frame
        self.xdg_of = {}                   # toplevel -> xdg_surface

    def send(self, obj, op, fmt="", *args):
        body = b""
        for f, a in zip(fmt, args):
            if f == "s":
                b = a.encode() + b"\0"
                body += struct.pack("=I", len(b)) + b + b"\0" * (-len(b) % 4)
            else:
                body += struct.pack("=" + f, a)
        self.sock.sendall(struct.pack("=IHH", obj, op, 8 + len(body)) + body)

    def read(self):
        try: data, anc, _, _ = self.sock.recvmsg(65536, socket.CMSG_SPACE(64 * 4))
        except ConnectionResetError: return False
        for level, kind, raw in anc:
            if level == socket.SOL_SOCKET and kind == socket.SCM_RIGHTS:
                a = array.array("i"); a.frombytes(raw[:len(raw) // 4 * 4]); self.fds += list(a)
        if not data:
            return False
        self.data += data
        while len(self.data) >= 8:
            obj, op, size = struct.unpack_from("=IHH", self.data)
            if len(self.data) < size:
                break
            body, self.data = self.data[8:size], self.data[size:]
            self.request(obj, op, body)
        return True

    def frame(self):
        done, self.frames = self.frames, []
        now = int(time.monotonic() * 1000) & 0xFFFFFFFF
        for cb in done:
            self.send(cb, 0, "I", now); self.gone(cb)

    def gone(self, obj):
        self.kind.pop(obj, None); self.send(1, 1, "I", obj)

    def request(self, obj, op, body):
        kind = self.kind.get(obj, "")
        u = lambda i: struct.unpack_from("=I", body, i * 4)[0]
        if kind == "wl_display":
            if op == 0:
                self.kind[u(0)] = "wl_callback"; self.send(u(0), 0, "I", 0); self.gone(u(0))
            else:
                self.kind[u(0)] = "wl_registry"
                for i, (name, version) in enumerate(GLOBALS):
                    self.send(u(0), 0, "IsI", i + 1, name, version)
        elif kind == "wl_registry":
            name, new = GLOBALS[u(0) - 1][0], struct.unpack("=I", body[-4:])[0]
            self.kind[new] = name
            if name == "wl_shm":
                self.send(new, 0, "I", 0); self.send(new, 0, "I", 1)
            elif name == "wl_output":
                self.send(new, 0, "iiiiissi", 0, 0, self.width * 254 // 960, self.height * 254 // 960, 0, "stage", "stage", 0)
                self.send(new, 1, "Iiii", 3, self.width, self.height, 60000)
                self.send(new, 3, "i", 1); self.send(new, 2)
        elif kind == "wl_compositor":
            self.kind[u(0)] = "wl_surface" if op == 0 else "wl_region"
        elif kind == "wl_surface":
            p = self.pending.setdefault(obj, [0, []])
            if op == 1: p[0] = u(0)
            elif op == 3: self.kind[u(0)] = "wl_callback"; p[1].append(u(0))
            elif op == 6:
                self.frames += p[1]
                if p[0] in self.kind: self.send(p[0], 0)   # looked at already: the buffer is free again
                self.pending[obj] = [0, []]
            elif op == 0: self.gone(obj)
        elif kind == "wl_shm" and op == 0:
            self.kind[u(0)] = "wl_shm_pool"
            if self.fds: os.close(self.fds.pop(0))
        elif kind == "wl_shm_pool":
            if op == 0: self.kind[u(0)] = "wl_buffer"
            elif op == 1: self.gone(obj)
        elif kind == "wl_subcompositor" and op == 1: self.kind[u(0)] = "wl_subsurface"
        elif kind == "xdg_wm_base":
            if op == 1: self.kind[u(0)] = "xdg_positioner"
            elif op == 2: self.kind[u(0)] = "xdg_surface"
        elif kind == "xdg_surface":
            if op == 1:
                top = u(0); self.kind[top] = "xdg_toplevel"; self.serial += 1
                self.send(top, 0, "iiI", self.width, self.height, 0); self.send(obj, 0, "I", self.serial)
            elif op == 0: self.gone(obj)
        elif kind and op == 0:
            self.gone(obj)     # every other object's first request is its destroying


def numbered(path):
    """A display number that leads to the socket at `path`, and the link that makes it so. Only a newer libxcb (1.17 does, 1.15 doesn't) takes a path as
    DISPLAY; a number is looked up in the system's folder by all. The socket stays its owner's alone. Without that folder: the path itself, and no link."""
    folder = "/tmp/.X11-unix"
    try:
        if not os.path.isdir(folder): os.mkdir(folder); os.chmod(folder, 0o1777)
        with open("/proc/net/unix") as f: taken = f.read()
        for n in range(600, 1000):
            link = f"{folder}/X{n}"
            if f"{link}\n" in taken: continue   # a display without a file, by its name alone
            try: os.symlink(path, link)
            except FileExistsError: continue
            return f":{n}", link
    except OSError: pass
    return path, None


def main():
    args, command = sys.argv[1:], []
    if "--" in args: command, args = args[args.index("--") + 1:], args[:args.index("--")]
    opt = dict(zip(args[::2], args[1::2]))
    width, height = map(int, opt.get("--size", "1280x800").split("x")); number = int(opt.get("--display", "9"))
    xwayland = os.environ.get("XWAYLAND") or shutil.which("Xwayland")
    if not command or not xwayland:
        sys.exit(__doc__ if not command else "stage: no Xwayland here ($XWAYLAND)")
    ours, theirs = socket.socketpair()
    # A local socket: over TCP every answer would wait 40 ms for the next packet.
    path = os.path.abspath(opt.get("--socket", f"stage-{number}"))
    if os.path.exists(path): os.unlink(path)
    # Bound by its name from inside its folder: the system takes 107 bytes of a path, and the folder may lie deeper.
    listen, here = socket.socket(socket.AF_UNIX), os.getcwd()
    os.chdir(os.path.dirname(path)); listen.bind(os.path.basename(path)); os.chdir(here)
    os.chmod(path, 0o600); listen.listen(16)
    display, link = numbered(path)
    ready, tell = os.pipe()
    x = subprocess.Popen([xwayland, f":{number}", "-shm", "-r", "-extension", "GLX", "-ac", "-noreset", "-geometry", f"{width}x{height}", "-listenfd", str(listen.fileno()),
                          "-displayfd", str(tell)], pass_fds=[theirs.fileno(), listen.fileno(), tell],
                         env=dict(os.environ, WAYLAND_SOCKET=str(theirs.fileno())), stderr=subprocess.PIPE if not opt.get("--loud") else None)
    theirs.close(); listen.close(); os.close(tell)
    stage, run, code = Stage(ours, width, height), None, 1
    for s in (signal.SIGTERM, signal.SIGINT): signal.signal(s, lambda *_: sys.exit(143))
    began = last = time.monotonic()
    try:
        while True:
            r, _, _ = select.select([ours] + ([ready] if run is None else []), [], [], 0.016)
            if ours in r and not stage.read(): break
            if ready in r:
                if not os.read(ready, 32): break
                run = subprocess.Popen(command, env=dict(os.environ, DISPLAY=display), start_new_session=True)
            if time.monotonic() - last >= 0.016: last = time.monotonic(); stage.frame()
            if run and run.poll() is not None: code = run.returncode; break
            if run is None and time.monotonic() - began > 20: break
        if run is None:
            x.kill(); sys.stderr.write("stage: the display didn't start\n" + (x.stderr.read().decode(errors="replace") if x.stderr else ""))
    finally:
        if run and run.poll() is None:
            os.killpg(run.pid, signal.SIGTERM)
            try: run.wait(10)
            except subprocess.TimeoutExpired: os.killpg(run.pid, signal.SIGKILL)
        if link: os.unlink(link)
        if os.path.exists(path): os.unlink(path)
        x.terminate()
        try: x.wait(5)
        except subprocess.TimeoutExpired: x.kill()
    sys.exit(code)


if __name__ == "__main__":
    main()
