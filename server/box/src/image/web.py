#!/usr/bin/python3 -I
"""The keeper of a session's own browser (DESIGN §10.19). It runs as the browser's user, who owns nothing of the session, starts
the browser when the first page is asked for, with a new profile each time, and drives it through two pipes: the browser itself
listens nowhere. The session's tool server (pages.py) asks here, on this container's loopback, with the word both were given at
the start; a web page doesn't have it. Nothing here keeps the browser in: its network does."""
import base64
import contextlib
import hmac
import itertools
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time

PORTS = {"web": 63274, "proxy": 63272}
PORTS.update({k: v for k, v in json.loads(os.environ.get("NEBRIO_BOX_PORTS", "{}")).items() if k in PORTS})
HOME = os.environ.get("NEBRIO_BOX_WEB_HOME", "/run/web")
PROGRAM = os.environ.get("NEBRIO_BOX_WEB_PROGRAM", "/usr/bin/chromium")
WAIT = float(os.environ.get("NEBRIO_BOX_WEB_WAIT", "30"))
# Each page is programs of its own, with a hundred MB and more; an agent looks at one and compares it with another.
PAGES_MAX = 5
# One request: an address, or words to be typed.
LINE_MAX = 64 * 1024
# As in pages.py (`ANSWER_MAX`): a picture as text.
SAID_MAX = 64 * 1024 * 1024
# A long article, some 10,000 tokens: more would take too much of what an agent can keep in mind, and it is told that there is more.
TEXT_MAX = 40_000
# Links and fields it can press: a page with more is a list, of which the beginning says what it is.
THINGS_MAX = 300
# A site has a layout for each range of widths, and the one made for a desk begins at 1200 (Bootstrap 5 calls it `xl`). No wider than that: a picture
# costs the agent by its area. Three quarters of it in height: a page's head and the beginning of what is under it, at a glance.
WIDTH, HEIGHT = 1200, 900
# Nine such heights. In a taller picture, made small for the agent, no letter can be read any more.
TALLEST = 8000

# Run in a world of its own beside the page's: the page's scripts can't change what it uses.
READ = """function (most, things) {
  const seen = []
  const can = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=tab],[role=menuitem],[onclick],[contenteditable=true]'
  for (const e of document.querySelectorAll(can)) {
    const r = e.getBoundingClientRect()
    if (r.width < 1 || r.height < 1 || getComputedStyle(e).visibility === 'hidden') continue
    seen.push(e)
    if (seen.length >= things) break
  }
  globalThis.nebrioSeen = seen
  const name = (e) => (e.innerText || e.getAttribute('aria-label') || e.placeholder || (e.type === 'password' ? '' : e.value) || e.name || '').trim().slice(0, 100)
  return {
    address: location.href, title: document.title, text: (document.body ? document.body.innerText : '').slice(0, most + 1),
    things: seen.map((e) => ({ what: e.tagName.toLowerCase() + (e.type && e.tagName === 'INPUT' ? ' ' + e.type : ''), name: name(e), ...(e.href ? { to: String(e.href).slice(0, 500) } : {}) })),
  }
}"""
PLACE = """function (n, focus) {
  const e = (globalThis.nebrioSeen || [])[n - 1]
  if (!e || !e.isConnected) return null
  const a = e.closest('a')
  if (a) a.removeAttribute('target')
  e.scrollIntoView({ block: 'center', behavior: 'instant' })
  if (focus) { e.focus(); if (e.select) e.select() }
  const r = e.getBoundingClientRect()
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
}"""


class No(Exception):
    """What can't be done, in words for the agent."""


class Browser:
    """One run of the program, with its own profile."""

    def __init__(self):
        self.profile = tempfile.mkdtemp(prefix="profile-", dir=HOME)
        self.ids = itertools.count(1)
        self.lock = threading.Lock()
        self.waiting = {}
        self.heard = {}
        self.over = threading.Event()
        to_it, self.to = os.pipe()
        self.of, of_it = os.pipe()
        ends = to_it, of_it

        def put():
            # The program reads at 3 and writes at 4; neither may be one of the ends while the other is put there.
            a, b = (os.dup2(x, 20 + i) for i, x in enumerate(ends))
            os.dup2(a, 3)
            os.dup2(b, 4)
        args = [
            PROGRAM, "--headless=new", "--remote-debugging-pipe", f"--user-data-dir={self.profile}",
            # Its own way of locking itself in needs what the container may not make; the container is what holds it.
            "--no-sandbox", "--no-first-run", "--no-default-browser-check", "--disable-dev-shm-usage", "--disable-gpu", "--hide-scrollbars", "--mute-audio",
            f"--window-size={WIDTH},{HEIGHT}", f"--proxy-server=http://127.0.0.1:{PORTS['proxy']}", "--proxy-bypass-list=<-loopback>",
            "--disable-quic", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
            # It asks for nothing of its own: no parts to renew, no settings of the day, no hints, no reports. What it asks for
            # all the same, the door refuses (browsers-own.ts).
            "--disable-component-update", "--disable-background-networking", "--disable-sync", "--disable-default-apps", "--disable-extensions",
            "--disable-component-extensions-with-background-pages", "--disable-domain-reliability", "--no-pings", "--disable-client-side-phishing-detection",
            "--disable-breakpad", "--disable-field-trial-config", "--metrics-recording-only",
            "--disable-features=OptimizationHints,OptimizationGuideModelDownloading,OptimizationTargetPrediction,CertificateTransparencyComponentUpdater,AutofillServerCommunication,MediaRouter,DialMediaRouteProvider,Translate,InterestFeedContentSuggestions",
            "about:blank",
        ]
        env = {"PATH": "/usr/bin:/bin", "HOME": self.profile, "TMPDIR": self.profile, "XDG_CONFIG_HOME": self.profile, "XDG_CACHE_HOME": self.profile, "LANG": "C.UTF-8"}
        env.update({k: v for k, v in os.environ.items() if k.startswith("STAND_IN_") or (k == "PATH" and PROGRAM != "/usr/bin/chromium")})
        try:
            self.p = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=env, cwd=self.profile, preexec_fn=put, pass_fds=(3, 4), start_new_session=True)
        except OSError:
            for f in (self.to, self.of):
                os.close(f)
            shutil.rmtree(self.profile, ignore_errors=True)
            raise No("The browser can't be started here.") from None
        finally:
            os.close(to_it)
            os.close(of_it)
        threading.Thread(target=self.read, daemon=True).start()
        try:
            self.ask("Browser.setDownloadBehavior", {"behavior": "deny"})
        except No:
            self.end()
            raise No("The browser can't be started here.") from None

    def read(self):
        got = bytearray()
        try:
            while True:
                b = os.read(self.of, 1 << 20)
                if not b:
                    break
                got += b
                if len(got) > SAID_MAX:
                    break
                while (end := got.find(0)) >= 0:
                    line = bytes(got[:end])
                    del got[: end + 1]
                    self.take(line)
        except OSError:
            pass
        self.over.set()
        with self.lock:
            waiting, self.waiting = self.waiting, {}
            heard = list(self.heard.values())
        for w in waiting.values():
            w["done"].set()
        for on in heard:
            on({"method": "over"})

    def take(self, line):
        try:
            v = json.loads(line)
        except ValueError:
            return
        if not isinstance(v, dict):
            return
        if "id" in v:
            with self.lock:
                w = self.waiting.pop(v["id"], None)
            if w:
                w["said"] = v
                w["done"].set()
            return
        on = self.heard.get(v.get("sessionId"))
        if on:
            on(v)

    def send(self, method, params, session=None, wait=True):
        n = next(self.ids)
        w = {"done": threading.Event(), "said": None}
        msg = {"id": n, "method": method, "params": params, **({"sessionId": session} if session else {})}
        data = json.dumps(msg).encode() + b"\0"
        with self.lock:
            if self.over.is_set():
                raise No("The browser stopped. Open the page again.")
            if wait:
                self.waiting[n] = w
            try:
                while data:
                    data = data[os.write(self.to, data):]
            except OSError:
                self.waiting.pop(n, None)
                raise No("The browser stopped. Open the page again.") from None
        return w

    def ask(self, method, params=None, session=None, wait=None):
        w = self.send(method, params or {}, session)
        if not w["done"].wait(WAIT if wait is None else wait):
            raise No("The page doesn't answer.")
        if w["said"] is None:
            raise No("The browser stopped. Open the page again.")
        if "error" in w["said"]:
            raise No("The browser wouldn't do that.")
        return w["said"].get("result", {})

    def end(self):
        with contextlib.suppress(OSError):
            os.killpg(self.p.pid, signal.SIGKILL)
        self.p.wait()
        self.over.set()
        with self.lock:
            to, self.to = self.to, -1
        with contextlib.suppress(OSError):
            os.close(to)
        # Its children may still be writing for a moment.
        for _ in range(20):
            shutil.rmtree(self.profile, ignore_errors=True)
            if not os.path.exists(self.profile):
                break
            time.sleep(0.05)


class Keeper:
    """The one browser, while anybody has a page in it."""

    def __init__(self):
        self.lock = threading.Lock()
        self.browser = None
        self.pages = 0

    def get(self):
        with self.lock:
            if self.browser is None or self.browser.over.is_set():
                if self.browser:
                    self.browser.end()
                self.browser = None
                self.browser = Browser()
            return self.browser

    def enter(self):
        with self.lock:
            if self.pages >= PAGES_MAX:
                return False
            self.pages += 1
            return True

    def leave(self):
        with self.lock:
            self.pages -= 1
            if self.pages == 0 and self.browser:
                self.browser.end()
                self.browser = None


class Page:
    def __init__(self, keeper):
        self.keeper = keeper
        self.b = None
        self.target = self.session = self.frame = None
        self.loaded = threading.Event()
        self.loads = set()

    def on(self, v):
        m = v.get("method")
        if m == "Page.loadEventFired" or m == "over":
            self.loaded.set()
        elif m == "Page.lifecycleEvent" and v["params"].get("name") == "load":
            self.loads.add(v["params"].get("loaderId"))
        elif m == "Page.javascriptDialogOpening":
            # Nobody is there to answer a page's own box: it is closed, as with "no".
            with contextlib.suppress(No):
                self.b.send("Page.handleJavaScriptDialog", {"accept": False}, self.session, wait=False)

    def close(self):
        b, self.b = self.b, None
        if b and self.session:
            b.heard.pop(self.session, None)
            with contextlib.suppress(No):
                b.send("Target.closeTarget", {"targetId": self.target}, wait=False)
        self.target = self.session = None

    def there(self):
        if self.b is None or self.b.over.is_set():
            self.close()
            raise No("There is no page yet, or the browser stopped. Open one first.")

    def make(self):
        b = self.keeper.get()
        self.target = b.ask("Target.createTarget", {"url": "about:blank"})["targetId"]
        self.session = b.ask("Target.attachToTarget", {"targetId": self.target, "flatten": True})["sessionId"]
        self.b = b
        b.heard[self.session] = self.on
        self.do("Page.enable")
        self.do("Page.setLifecycleEventsEnabled", {"enabled": True})
        self.do("Emulation.setDeviceMetricsOverride", {"width": WIDTH, "height": HEIGHT, "deviceScaleFactor": 1, "mobile": False})

    def do(self, method, params=None, wait=None):
        return self.b.ask(method, params, self.session, wait)

    def settle(self, wait):
        done = self.loaded.wait(wait)
        time.sleep(0.2)
        return done

    def open(self, q):
        at = q.get("address")
        if not isinstance(at, str) or len(at) > 8000 or not at.lower().startswith(("http://", "https://")) or any(ord(c) < 33 for c in at):
            raise No("Only addresses that begin with http:// or https:// can be opened.")
        if self.b is None or self.b.over.is_set():
            self.close()
            self.make()
        self.loads.clear()
        r = self.do("Page.navigate", {"url": at})
        if r.get("errorText"):
            raise No(f"The page couldn't be opened ({clean(r['errorText'], 100)}). If the session may not reach this place, trying again won't help.")
        until = time.monotonic() + WAIT
        # That very page's own word that it has loaded; a jump within the page has none.
        while not (whole := "loaderId" not in r or r["loaderId"] in self.loads) and time.monotonic() < until and not self.b.over.is_set():
            time.sleep(0.05)
        return {**self.read(), "whole": whole}

    def world(self):
        tree = self.do("Page.getFrameTree")
        return self.do("Page.createIsolatedWorld", {"frameId": tree["frameTree"]["frame"]["id"], "worldName": "nebrio"})["executionContextId"]

    def call(self, f, *args):
        r = self.do("Runtime.callFunctionOn", {"functionDeclaration": f, "executionContextId": self.world(), "arguments": [{"value": a} for a in args], "returnByValue": True})
        if "exceptionDetails" in r:
            raise No("The page couldn't be read.")
        return r.get("result", {}).get("value")

    def read(self, _q=None):
        self.there()
        v = self.call(READ, TEXT_MAX, THINGS_MAX)
        if not isinstance(v, dict):
            raise No("The page couldn't be read.")
        text = clean(v.get("text"), TEXT_MAX + 1)
        things = v.get("things") if isinstance(v.get("things"), list) else []
        return {
            "address": clean(v.get("address"), 2000), "title": clean(v.get("title"), 300), "text": text[:TEXT_MAX], "cut": len(text) > TEXT_MAX,
            "things": [{k: clean(t.get(k), 500) for k in ("what", "name", "to") if t.get(k)} for t in things[:THINGS_MAX] if isinstance(t, dict)],
        }

    def at(self, q, focus):
        n = q.get("number")
        if not isinstance(n, int) or isinstance(n, bool) or n < 1:
            raise No("There is nothing on the page with that number.")
        self.there()
        p = self.call(PLACE, n, focus)
        if not isinstance(p, dict) or not all(isinstance(p.get(k), (int, float)) for k in "xy"):
            raise No("There is nothing with this number on the page now. Read it again.")
        return p

    def click(self, q):
        p = self.at(q, False)
        self.loaded.clear()
        for kind in ("mousePressed", "mouseReleased"):
            self.do("Input.dispatchMouseEvent", {"type": kind, "x": p["x"], "y": p["y"], "button": "left", "clickCount": 1})
        self.settle(1.5)
        return self.read()

    def type(self, q):
        text = q.get("text")
        if not isinstance(text, str) or len(text) > 20_000:
            raise No("The text to type is missing, or longer than 20,000 characters.")
        self.at(q, True)
        self.loaded.clear()
        self.do("Input.insertText", {"text": text})
        if q.get("enter") is True:
            for kind in ("keyDown", "keyUp"):
                self.do("Input.dispatchKeyEvent", {"type": kind, "key": "Enter", "code": "Enter", "windowsVirtualKeyCode": 13, **({"text": "\r"} if kind == "keyDown" else {})})
            self.settle(1.5)
        return self.read()

    def picture(self, q):
        self.there()
        clip = {}
        if q.get("whole") is True:
            size = self.do("Page.getLayoutMetrics").get("cssContentSize", {})
            tall = size.get("height")
            tall = tall if isinstance(tall, (int, float)) and tall > 0 else HEIGHT
            clip = {"captureBeyondViewport": True, "clip": {"x": 0, "y": 0, "width": WIDTH, "height": min(tall, TALLEST), "scale": 1}}
        data = self.do("Page.captureScreenshot", {"format": "png", **clip}).get("data")
        if not isinstance(data, str):
            raise No("The browser gave no picture.")
        try:
            base64.b64decode(data, validate=True)
        except ValueError:
            raise No("The browser gave no picture.") from None
        return {"png": data}


def clean(v, most):
    if not isinstance(v, str):
        return ""
    return "".join(c for c in v[:most] if c in "\n\t" or (ord(c) >= 32 and not 127 <= ord(c) < 160 and not 0xD800 <= ord(c) < 0xE000))


def serve(s, word, keeper):
    entered = False
    page = Page(keeper)
    try:
        s.settimeout(5)
        f = s.makefile("rb")
        first = f.readline(200)
        # A web page can say anything here but this.
        if not hmac.compare_digest(first.strip(), word):
            return
        s.settimeout(None)
        entered = keeper.enter()
        if not entered:
            s.sendall(json.dumps({"no": f"The browser has {PAGES_MAX} pages open already."}).encode() + b"\n")
            return
        s.sendall(b'{"ok":{}}\n')
        while line := f.readline(LINE_MAX):
            try:
                q = json.loads(line)
                do = {"open": page.open, "read": page.read, "click": page.click, "type": page.type, "picture": page.picture}.get(q.get("do"))
                a = {"ok": do(q)} if do else {"no": "The browser can't do that."}
            except No as e:
                a = {"no": str(e)}
            except (ValueError, AttributeError, KeyError, TypeError):
                a = {"no": "The browser can't do that."}
            if a.get("no") == "The page doesn't answer.":
                page.close()
            s.sendall(json.dumps(a).encode() + b"\n")
    except OSError:
        pass
    finally:
        page.close()
        if entered:
            keeper.leave()
        s.close()


def main():
    word = sys.stdin.buffer.readline(200).strip()
    if len(word) < 32:
        sys.exit("sealed: no word for the browser")
    # 3 and 4 are the browser's in its own process: here they are kept taken.
    while os.open(os.devnull, os.O_RDONLY | os.O_CLOEXEC) < 4:
        pass
    # What an earlier one left, should this ever start twice in a container.
    for n in os.listdir(HOME):
        if n.startswith("profile-"):
            shutil.rmtree(os.path.join(HOME, n), ignore_errors=True)
    keeper = Keeper()
    listening = socket.create_server(("127.0.0.1", PORTS["web"]), backlog=16)

    def stop(*_):
        if keeper.browser:
            keeper.browser.end()
        os._exit(0)
    signal.signal(signal.SIGTERM, stop)
    while True:
        s, _ = listening.accept()
        threading.Thread(target=serve, args=(s, word, keeper), daemon=True).start()


if __name__ == "__main__":
    main()
