"""What each window on a display says it belongs to (WM_CLASS), one a line: python3 window-names.py <the display: :9, or its socket>. X11 protocol, as its book has it."""
import socket, struct, sys

s = socket.socket(socket.AF_UNIX)
s.connect("/tmp/.X11-unix/X" + sys.argv[1][1:] if sys.argv[1].startswith(":") else sys.argv[1])
s.sendall(struct.pack("<BxHHHHxx", 0x6C, 11, 0, 0, 0))


def take(n):
    b = b""
    while len(b) < n:
        more = s.recv(n - len(b))
        if not more: sys.exit("the display is gone")
        b += more
    return b


def ask(request):
    s.sendall(request)
    head = take(32)
    return head, take(4 * struct.unpack_from("<I", head, 4)[0]) if head[0] == 1 else b""


ok, _, _, length = struct.unpack("<BxHHH", take(8))
setup = take(4 * length)
vendor, formats = struct.unpack_from("<H", setup, 16)[0], setup[21]
root = struct.unpack_from("<I", setup, 32 + (vendor + 3) // 4 * 4 + 8 * formats)[0]
STRING, WM_CLASS = 31, 67
todo = [root]
while todo:
    w = todo.pop()
    head, children = ask(struct.pack("<BxHI", 15, 2, w))
    if head[0] != 1: continue
    todo += struct.unpack(f"<{len(children) // 4}I", children)
    head, value = ask(struct.pack("<BBHIIIII", 20, 0, 6, w, WM_CLASS, STRING, 0, 64))
    if head[0] == 1 and value: print(value[: struct.unpack_from("<I", head, 16)[0]].decode().split("\0")[1])
