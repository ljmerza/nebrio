#!/usr/bin/python3 -I
"""Runs a program that can make no Unix socket, nor one of the kinds that reach a virtual machine's host (DESIGN §10.13, 6;
TS-42): `shut.py program arguments…`. A socket some program of the computer listens on works through a mounted folder, past the
missing network. This stands on top of Docker's own filter, is kept by everything the program starts, and can't be taken off.

Only IPv4, IPv6 and netlink sockets can be made. A pair made within a program works, but only the connected kinds: with a pair
of the datagram kind a program could still send to a socket's path. io_uring, which makes sockets past this filter, is off."""
import ctypes
import os
import platform
import struct
import sys

LD, JEQ, JGE, AND, RET = 0x20, 0x15, 0x35, 0x54, 0x06
ALLOW, KILL = 0x7FFF0000, 0x80000000
EPERM, ENOSYS, EAFNOSUPPORT = 1, 38, 97
MACHINES = {
    # audit's name for it, socket, socketpair
    "x86_64": (0xC000003E, 41, 53),
    "aarch64": (0xC00000B7, 198, 199),
}
X32 = 0x40000000
IO_URING = (425, 426, 427)
FAMILIES = (2, 10, 16)
CONNECTED = (1, 5)


def program(machine):
    arch, sock, pair = MACHINES[machine]
    no = lambda e: (RET, 0, 0, 0x00050000 | e)
    out = [
        (LD, 0, 0, 4), (JEQ, 1, 0, arch), (RET, 0, 0, KILL),
        (LD, 0, 0, 0),
    ]
    # Another way of saying the same calls: programs made for it don't run here.
    out += [(JGE, 0, 1, X32), no(ENOSYS)]
    for n in IO_URING:
        out += [(JEQ, 0, 1, n), no(ENOSYS)]
    # socket(family, …)
    out += [(JEQ, 0, len(FAMILIES) + 3, sock), (LD, 0, 0, 16)]
    for i, f in enumerate(FAMILIES):
        out.append((JEQ, len(FAMILIES) - i, 0, f))
    out += [no(EAFNOSUPPORT), (RET, 0, 0, ALLOW)]
    # socketpair(family, type, …): the type without its flags
    out += [(JEQ, 0, len(CONNECTED) + 4, pair), (LD, 0, 0, 24), (AND, 0, 0, 0xF)]
    for i, t in enumerate(CONNECTED):
        out.append((JEQ, len(CONNECTED) - i, 0, t))
    out += [no(EPERM), (RET, 0, 0, ALLOW)]
    out.append((RET, 0, 0, ALLOW))
    return b"".join(struct.pack("=HBBI", *i) for i in out), len(out)


class Filter(ctypes.Structure):
    _fields_ = [("len", ctypes.c_ushort), ("filter", ctypes.c_void_p)]


def shut():
    code, n = program(platform.machine())
    buf = ctypes.create_string_buffer(code, len(code))
    libc = ctypes.CDLL(None, use_errno=True)
    # PR_SET_NO_NEW_PRIVS, then PR_SET_SECCOMP with a filter.
    if libc.prctl(38, 1, 0, 0, 0) != 0 or libc.prctl(22, 2, ctypes.byref(Filter(n, ctypes.addressof(buf))), 0, 0) != 0:
        raise OSError(ctypes.get_errno(), "no filter")


if __name__ == "__main__":
    try:
        shut()
        os.execvp(sys.argv[1], sys.argv[1:])
    except (OSError, KeyError, IndexError) as e:
        # Without the filter the program isn't started at all.
        print(f"sealed: not started: {type(e).__name__}", file=sys.stderr)
        sys.exit(126)
