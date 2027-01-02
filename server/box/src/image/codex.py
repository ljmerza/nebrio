"""What is done in Codex's own folder inside (`$CODEX_HOME`), as the session's user, and the two things it is for (src/codex-box.ts, src/codex-copy.ts):

  codex.py run <program> <arguments...>   lays in what Codex's own piece names, as far as it isn't there, and goes on as Codex
  codex.py read                           prints one line: a part of the one conversation Codex named, and nothing else of the folder

What runs in the session can change this folder at any time: no link is followed, only plain files are read, nothing is written over. One thing
alone is taken away before Codex starts: settings the session left there by which Codex, and its sign-in with it, would go elsewhere."""
import base64
import errno
import json
import os
import re
import shutil
import stat
import sys
import tomllib

FOLDER = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW | os.O_CLOEXEC
# A file or a link stands there.
NO_FOLDER = (errno.ENOTDIR, errno.ELOOP)
PART = re.compile(r"[A-Za-z0-9._-]{1,255}")
ID = re.compile(r"[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")
NUMBER = re.compile(r"[0-9]{2,4}")


def parts_of(name):
    parts = name.split("/")
    if not parts or not all(PART.fullmatch(p) and p not in (".", "..") for p in parts):
        raise ValueError("name")
    return parts


def folder(parts, make=False):
    """The folder at these parts from Codex's own on, through real folders alone. The caller closes it."""
    at = os.open(os.environ["CODEX_HOME"], os.O_RDONLY | os.O_DIRECTORY | os.O_CLOEXEC)
    for p in parts:
        try:
            if make:
                try:
                    os.mkdir(p, 0o700, dir_fd=at)
                except FileExistsError:
                    pass
            then = os.open(p, FOLDER, dir_fd=at)
        finally:
            os.close(at)
        at = then
    return at


def lay(own):
    """Something else stands where a folder was to be: it is the session's own doing, and stays."""
    for d in own.get("dirs", []):
        try:
            os.close(folder(parts_of(d), make=True))
        except OSError as e:
            if e.errno not in NO_FOLDER:
                raise
    for name, text in own.get("files", {}).items():
        *over, last = parts_of(name)
        try:
            at = folder(over, make=True)
        except OSError as e:
            if e.errno not in NO_FOLDER:
                raise
            continue
        try:
            fd = os.open(last, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600, dir_fd=at)
        except FileExistsError:
            continue
        finally:
            os.close(at)
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)


# What says where Codex goes and with what, at the top or in a profile (terminals/src/elsewhere.ts, which looks at the project's).
LEADS = ("openai_base_url", "chatgpt_base_url", "model_provider", "model_providers", "oss_provider", "forced_login_method", "preferred_auth_method")
# Somebody's settings are some kB, with every project they ever trusted less than one MB; a larger file isn't taken along.
SETTINGS_MAX = 4 * 1024 * 1024


def leads_away(text):
    try:
        t = tomllib.loads(text)
    except ValueError:
        # Codex reads such a file no better; but it may read more kinds than we do.
        return re.search("base_url|model_provider|auth", text, re.I) is not None
    profiles = t.get("profiles")
    tables = [t, *(profiles.values() if isinstance(profiles, dict) else [])]
    return any(isinstance(x, dict) and (any(k in x for k in LEADS) or x.get("cli_auth_credentials_store", "file") != "file") for x in tables)


def hold_off():
    """Variables Codex reads from a file beside its settings go too: the server gives it its own."""
    at = folder([])
    try:
        for name in ("config.toml", ".env"):
            try:
                st = os.stat(name, dir_fd=at, follow_symlinks=False)
            except FileNotFoundError:
                continue
            away = name == ".env" or not stat.S_ISREG(st.st_mode) or st.st_size > SETTINGS_MAX
            if not away:
                fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=at)
                with os.fdopen(fd, encoding="utf-8", errors="replace") as f:
                    away = leads_away(f.read())
            if away and stat.S_ISDIR(st.st_mode):
                os.rename(name, f"{name}.not-used-{os.getpid()}-{int(st.st_mtime)}", src_dir_fd=at, dst_dir_fd=at)
            elif away:
                os.unlink(name, dir_fd=at)
    finally:
        os.close(at)


def put_back(before):
    """A conversation the server has, into a folder that begins anew: whole files, at the places they had."""
    for at, _, files in os.walk(before):
        for f in files:
            name = "/".join(["sessions", *os.path.relpath(os.path.join(at, f), before).split("/")])
            *over, last = parts_of(name)
            to = folder(over, make=True)
            try:
                fd = os.open(last, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600, dir_fd=to)
            except FileExistsError:
                continue
            finally:
                os.close(to)
            with open(os.path.join(at, f), "rb") as a, os.fdopen(fd, "wb") as b:
                shutil.copyfileobj(a, b)


def names(parts):
    try:
        at = folder(parts)
    except OSError:
        return []
    try:
        return sorted(os.listdir(at), reverse=True)
    finally:
        os.close(at)


def found(name):
    """Codex keeps a conversation below the day it began on; the newest first."""
    for y in names(["sessions"]):
        for m in names(["sessions", y]) if NUMBER.fullmatch(y) else []:
            for d in names(["sessions", y, m]) if NUMBER.fullmatch(m) else []:
                for f in names(["sessions", y, m, d]) if NUMBER.fullmatch(d) else []:
                    if f.startswith("rollout-") and f.endswith(f"-{name}.jsonl"):
                        return f"sessions/{y}/{m}/{d}/{f}"
    return None


def read(ask):
    if not ID.fullmatch(ask["id"]):
        raise ValueError("id")
    name = ask.get("file") or found(ask["id"])
    if name is None or not name.startswith("sessions/") or not name.endswith(f"-{ask['id']}.jsonl"):
        return {"v": 1, "file": None}
    *over, last = parts_of(name)
    try:
        at = folder(over)
        try:
            fd = os.open(last, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC, dir_fd=at)
        finally:
            os.close(at)
    except OSError:
        return {"v": 1, "file": None}
    with os.fdopen(fd, "rb") as f:
        st = os.fstat(f.fileno())
        if not stat.S_ISREG(st.st_mode):
            return {"v": 1, "file": None}
        f.seek(ask["from"])
        return {"v": 1, "file": name, "size": st.st_size, "data": base64.b64encode(f.read(ask["most"])).decode("ascii")}


def main():
    if sys.argv[1] == "read":
        print(json.dumps(read(json.loads(os.environ["NEBRIO_BOX_READ"]))))
        return
    hold_off()
    lay(json.loads(os.environ.pop("NEBRIO_BOX_LAY")))
    before = os.environ.get("NEBRIO_BOX_BEFORE", "/run/nebrio-before")
    if os.path.isdir(before):
        put_back(before)
    try:
        os.execv(sys.argv[2], sys.argv[2:])
    except OSError as e:
        # As a shell says it: the program can't be run here.
        print(f"codex: {e.strerror}", file=sys.stderr)
        sys.exit(126)


if __name__ == "__main__":
    main()
