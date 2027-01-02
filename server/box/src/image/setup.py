"""What stands in an isolated session's own new folder before its agent starts (agent.sh): the marks of the answers the person gave to the
agent's own first questions (src/first-questions.ts), those and no others. Each file is written once, never where one is already, so a session that
goes on finds its folder as it left it, but for a key or variables of its own making in `.claude.json`: with those it would sign in another way. And cargo's own settings, where the door has a plain address for it. It prints nothing."""
import json
import os
import stat

HANDED = os.environ.get("NEBRIO_BOX_HANDED", "/etc/nebrio/handed.json")
FIRST_FILES = (".claude.json", "settings.json")
# What the server writes there is a few kilobytes; far above that it isn't the server's.
READ_MAX = 4 * 1024 * 1024


def read_json(p):
    """Never through a link, only a plain file, and capped. Anything else: nothing was handed in."""
    try:
        fd = os.open(p, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK | os.O_CLOEXEC)
    except OSError:
        return {}
    with os.fdopen(fd, encoding="utf-8") as f:
        try:
            st = os.fstat(f.fileno())
            if not stat.S_ISREG(st.st_mode) or st.st_size > READ_MAX:
                return {}
            v = json.load(f)
        except (OSError, ValueError):
            return {}
    return v if isinstance(v, dict) else {}


def write_first(home, first):
    for name in FIRST_FILES:
        v = first.get(name)
        if not isinstance(v, dict):
            continue
        try:
            fd = os.open(os.path.join(home, ".claude", name), os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
        except FileExistsError:
            continue
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(v, f, indent=2)
            f.write("\n")


# What the agent keeps beside its settings and `--settings` has no word for.
SIGNS_IN = ("primaryApiKey", "env")


def drop_keys(home):
    at = os.path.join(home, ".claude", ".claude.json")
    v = read_json(at)
    if not any(k in v for k in SIGNS_IN):
        return
    for k in SIGNS_IN:
        v.pop(k, None)
    beside = f"{at}.nebrio-{os.getpid()}"
    fd = os.open(beside, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW | os.O_CLOEXEC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as f:
        json.dump(v, f, indent=2)
        f.write("\n")
    os.replace(beside, at)


def write_cargo(home, source):
    """Cargo takes another source from a file only; the door gives it crates from there."""
    if not source.startswith("sparse+http://127.0.0.1:") or '"' in source:
        return
    at = os.environ.get("CARGO_HOME") or os.path.join(home, ".cargo")
    os.makedirs(at, mode=0o755, exist_ok=True)
    with open(os.path.join(at, "config.toml"), "w", encoding="utf-8") as f:
        f.write(f'[source.crates-io]\nreplace-with = "door"\n[source.door]\nregistry = "{source}"\n')


def main():
    home = os.environ["NEBRIO_BOX_HOME"]
    first = read_json(HANDED).get("first")
    write_first(home, first if isinstance(first, dict) else {})
    drop_keys(home)
    write_cargo(home, os.environ.get("NEBRIO_BOX_CARGO", ""))


if __name__ == "__main__":
    main()
