"""How much an isolated session has written, counted beside it (DESIGN §10.33, SAFETY TS-152, TS-158): in a container of its own, without a network. It sees the
session's programs and they see it, but it is root's and they are not, so nothing of the session's can end it, slow it or answer for it. It reads no file:
names, sizes and numbers only. It runs for one count and ends; what waits for the next one is a shell (count.sh).

  count.py <out> <n> <most files, 0: any> own=<folder> also=<folder>... work=<ms>:<folder>... signin=<file> open=</proc of the session>

A file without a name that a program still holds open takes its room until it is closed: `open` says where the session's programs are seen, and each such file on
a disk of the places before it counts once. What is only mapped into memory, or on its way between two programs, isn't seen.

The answer is one line in <out>/count, whole or not at all, with the number it was asked with. While it counts, <out>/going changes about every second. What can't be
counted is said as `cannot`, never as a smaller number.
"""
import errno
import heapq
import json
import os
import stat
import sys
import time

# A count gives up before the server stops waiting for it (`latestMs` in room.ts, 300 s), so that it is this one that says why.
LONGEST_S = 240
# A sign of life this often: the server takes thirty seconds without one for the end.
BEAT_S = 1.0
# Each folder on the way down is held open, so that nothing is ever reached by a path somebody could swap.
DEEPEST = 60_000
# Files with several names are remembered to count them once; beyond so many each name counts, which is never too little.
NAMES_KEPT = 500_000
# Of the folders that take the most the card names five. More are sent, for one inside another and one that has no name to a person fall out; and only of
# a way that is short enough to be read.
LARGEST = 64
SHOWN = 100
BY_NAME = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC | os.O_NONBLOCK
GONE = (FileNotFoundError, NotADirectoryError, ProcessLookupError)


class Cannot(Exception):
    pass


class Full(Exception):
    """More files than it may have: how many more doesn't matter."""


class Count:
    def __init__(self, out, most):
        self.out, self.most = out, most
        self.began = self.beat = time.monotonic()
        self.beats = self.files = 0
        self.names = set()

    def alive(self):
        now = time.monotonic()
        if now - self.beat < BEAT_S:
            return
        if now - self.began > LONGEST_S:
            raise Cannot("too long")
        self.beat = now
        self.beats += 1
        with open(os.path.join(self.out, "going"), "w", encoding="ascii") as f:
            f.write(str(self.beats))

    def one(self, s):
        """The bytes of one entry, and nothing for a file that was counted under another name."""
        if s.st_nlink > 1 and not stat.S_ISDIR(s.st_mode):
            key = s.st_ino, s.st_dev
            if key in self.names:
                return 0
            if len(self.names) < NAMES_KEPT:
                self.names.add(key)
        self.files += 1
        if self.most and self.files > self.most:
            raise Full
        return s.st_blocks * 512

    def tree(self, label, top, since, largest):
        """Bytes and files below `top`, itself included; no link is followed and no other disk entered."""
        first, before = os.open(top, BY_NAME), self.files
        disk = os.fstat(first).st_dev
        total = self.one(os.fstat(first))
        # Each open folder: its descriptor, its name, the folders in it still to go to, and what it holds of what is new.
        way = [[first, "", None, 0]]
        try:
            while way:
                at = way[-1]
                if at[2] is None:
                    size, inside, fresh = self.listed(at[0], disk, since)
                    total += size
                    at[2], at[3] = inside, fresh
                if at[2]:
                    name = at[2].pop()
                    if len(way) >= DEEPEST:
                        raise Cannot("too deep")
                    try:
                        fd = os.open(name, BY_NAME, dir_fd=at[0])
                    except GONE:
                        continue
                    except OSError as e:
                        # What was a folder a moment ago is a link now.
                        if e.errno == errno.ELOOP:
                            continue
                        raise
                    if os.fstat(fd).st_dev != disk:
                        os.close(fd)
                        continue
                    way.append([fd, name, None, 0])
                    continue
                way.pop()
                os.close(at[0])
                if way:
                    way[-1][3] += at[3]
                # Beyond so many folders one in the other a name is too long to be shown.
                if at[3] and len(way) <= SHOWN and (len(largest) < LARGEST or at[3] > largest[0][0]):
                    where = "/".join([w[1] for w in way[1:]] + [at[1]]) if way else ""
                    if len(where) <= 2000:
                        (heapq.heappush if len(largest) < LARGEST else heapq.heapreplace)(largest, (at[3], label, where))
        finally:
            for w in way:
                os.close(w[0])
        return [total, self.files - before]

    def listed(self, fd, disk, since):
        size, fresh, inside = 0, 0, []
        with os.scandir(fd) as entries:
            for e in entries:
                self.alive()
                try:
                    s = e.stat(follow_symlinks=False)
                except GONE:
                    continue
                if s.st_dev != disk:
                    continue
                n = self.one(s)
                size += n
                if stat.S_ISDIR(s.st_mode):
                    inside.append(e.name)
                if s.st_ctime * 1000 >= since:
                    fresh += n
        return size, inside, fresh

    def nameless(self, procs, disks):
        """Bytes and number of the files with no name left on these disks that the programs in `procs` hold open."""
        seen = {}

        def look(link):
            try:
                s = os.stat(link)
            except GONE:
                # Closed, or its program ended meanwhile. That it mayn't be looked at is another thing: then nothing is said at all.
                return
            if s.st_nlink == 0 and s.st_dev in disks and stat.S_ISREG(s.st_mode):
                seen[s.st_dev, s.st_ino] = s.st_blocks * 512

        def names(folder):
            try:
                return os.listdir(folder)
            except GONE:
                return []

        if os.getppid() == 1:
            raise Cannot("alone")
        for pid in filter(str.isdigit, os.listdir(procs)):
            look(f"{procs}/{pid}/exe")
            # Each thread may have files of its own.
            for task in names(f"{procs}/{pid}/task"):
                at = f"{procs}/{pid}/task/{task}/fd"
                for fd in names(at):
                    self.alive()
                    look(f"{at}/{fd}")
        return [sum(seen.values()), len(seen)]


def memory():
    """What the kernel that runs the containers says of its memory: another one than the server's where Docker has a machine of its own."""
    said = {}
    try:
        with open("/proc/meminfo", encoding="ascii") as f:
            for line in f:
                name, _, rest = line.partition(":")
                if name in ("MemTotal", "MemAvailable"):
                    said[name] = int(rest.split()[0]) * 1024
    except (OSError, ValueError, IndexError):
        return None
    return {"total": said["MemTotal"], "free": said["MemAvailable"]} if len(said) == 2 else None


def once(out, most, places):
    c = Count(out, most)
    trees = [(k, i, *at) for k in ("own", "also", "work") for i, at in enumerate(places.get(k, []))]
    answer = {"capped": False, "own": [], "also": [], "work": []}
    largest = []
    # Before the folders: one deleted between the two is missed this once, instead of counted twice.
    disks = {os.stat(p).st_dev for _, _, _, p in trees}
    held = [c.nameless(p, disks) for _, p in places.get("open", [])]
    answer["held"] = [sum(b for b, _ in held), sum(n for _, n in held)]
    try:
        for kind, i, since, p in trees:
            answer[kind].append(c.tree(f"{kind}{i}", p, since, largest))
    except Full:
        answer["capped"] = True
    answer["signin"] = sum(max(s.st_size, s.st_blocks * 512) for s in (os.lstat(p) for _, p in places.get("signin", [])))
    answer["most"] = [[b, label, where.encode("utf-8", "backslashreplace").decode("utf-8")] for b, label, where in sorted(largest, reverse=True)]
    if places.get("own"):
        room = os.statvfs(places["own"][0][1])
        answer["room"] = {"total": room.f_blocks * room.f_frsize, "bytes": room.f_bavail * room.f_frsize, "files": room.f_files, "ffree": room.f_ffree}
    answer["memory"] = memory()
    answer["tookMs"] = round((time.monotonic() - c.began) * 1000)
    answer["cpuMs"] = round(time.process_time() * 1000)
    return answer


def main(out, n, most, said):
    places = {}
    for s in said:
        kind, at = s.split("=", 1)
        since, p = at.split(":", 1) if kind == "work" else ("0", at)
        places.setdefault(kind, []).append((int(since), p))
    try:
        answer = once(out, int(most), places)
    except Cannot as e:
        answer = {"cannot": str(e)}
    except (OSError, ValueError, MemoryError) as e:
        answer = {"cannot": type(e).__name__}
    new = os.path.join(out, "count.new")
    with open(new, "w", encoding="ascii") as f:
        f.write(json.dumps({"n": int(n), **answer}))
    os.chmod(new, 0o644)
    os.replace(new, os.path.join(out, "count"))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4:])
