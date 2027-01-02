/**
 * The page a pairing link opens (PROTOCOL.md §2.3, DESIGN.md §10.14; SAFETY.md CS-18, TS-35, TS-96). It hands the code over to the app and is all
 * a person sees before that: it must tell them which computer this is, that the browser's warning is expected, how long the code lasts, and how
 * to get the app and check that it is the right file.
 *
 * The code stands after `#` and so never gets to the server; only the page's own script reads it. The server sends the same bytes for every face
 * and doesn't look at the query. The faces are told apart by the verb on their one large button:
 *
 *   /join#…            tries to open the app, once, on an Android phone; leads by itself to `?open` and nowhere else
 *   /join?open#…       waits for a tap: after its warning about the certificate Chrome opens no app without one
 *   /join?download#…   the app file; only the button leads here when no app took the link, or the person, who says it isn't installed
 *
 * An app that is there but wasn't opened must not look like one that is missing: hence never `?download` by itself.
 */
import { createHash } from "node:crypto"
import { JOIN_PATH } from "./link.ts"
import { CODE_LASTS, NOT_THE_MAKERS } from "./says.ts"
import { LINK_ADDRESSES_READ, LINK_MAX_CHARS, PAGE_HIDDEN_FOR_MS } from "./values.ts"

export interface PairPageInput {
  /** Cleaned; escaped here. */
  serverName: string
  /** `host:port` this browser got to, by the accepted socket. `null`: it is of no use to a phone. */
  connectedTo: string | null
  app: { version: string; sha256: string; size?: number; trial?: true } | null
  /** Where the browser gets the app file. */
  appPath: string
  /** The id on Android of the app that this page leads to. */
  androidPackage: string
  /** Where the released app is, in words. */
  releasesPage: string
}

const MIB = 1024 * 1024

/** Text as it may stand anywhere in HTML, between quotes too. */
export function escapeHtml(text: string): string {
  return text.replace(/[^\p{L}\p{N} .,:;()!?_/\-]/gu, (c) => `&#${c.codePointAt(0)};`)
}

/** A value inside a `<script>`: JSON, with what could end the script or a line of it written as an escape. */
function scriptValue(value: unknown): string {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)
}

/**
 * The script, with its comments here, where they aren't sent to every phone:
 *
 * - `read` takes the link apart. What can't stand in an address is percent-encoded first, `#` and `;` above all: they would begin or end the
 *   hand-over's own part, and a made-up link could name another app there. No code or no good fingerprint: it is no pairing link.
 * - `written` puts it together again in the contract's order, the address this browser really got to first (the app tries that first), parts it
 *   doesn't know kept, the name last.
 * - `kept` is this tab's own storage: the link goes there just before a hand-over, for a browser that loses what is after `#` on the way back,
 *   and goes out when the app came in front. That shows by the page being hidden without being left; a browser that says "hidden" before
 *   "left" is why it waits a second.
 * - `firstTime` marks the entry in the tab's history as tried, so going back or loading it again doesn't lead away once more. The mark holds
 *   nothing of the link. Where it can't be set, the page doesn't try.
 */
function script({ connectedTo, androidPackage }: PairPageInput): string {
  return `(function () {
"use strict";
var here = ${scriptValue(connectedTo)}, app = ${scriptValue(androidPackage)}, path = ${scriptValue(JOIN_PATH)}, slot = "nebrio-join";
var android = /Android/.test(navigator.userAgent), link = "", handed = false, left = false, wait = 0;

function at(id) { return document.getElementById(id); }
function kept(what) {
  try {
    if (what === undefined) return sessionStorage.getItem(slot) || "";
    if (what === null) sessionStorage.removeItem(slot); else sessionStorage.setItem(slot, what);
  } catch (e) {}
  return "";
}
function read(text) {
  if (text.length > ${LINK_MAX_CHARS}) return null;
  var parts = {}, names = [];
  text.replace(/[^\\w.~%!$&'()*+,:=@/?[\\]-]/g, function (c) {
    var n = c.charCodeAt(0);
    return n > 32 && n < 127 ? "%" + n.toString(16).toUpperCase() : "";
  }).split("&").forEach(function (part) {
    var cut = part.indexOf("="), name = part.slice(0, cut);
    if (cut < 1 || names.indexOf(name) >= 0) return;
    names.push(name);
    parts[" " + name] = part.slice(cut + 1);
  });
  if (!parts[" code"] || !/^[0-9a-f]{64}$/i.test(parts[" proof"] || "")) return null;
  return { parts: parts, names: names };
}
function written(got) {
  var parts = got.parts, order = ["speaks", "proof", "code", "at", "paired"];
  var list = (parts[" at"] || "").split(",").filter(function (a) { return a && a !== here; });
  if (here) list.unshift(here);
  parts[" at"] = list.slice(0, ${LINK_ADDRESSES_READ}).join(",");
  if (parts[" paired"] === here) parts[" paired"] = "";
  got.names.forEach(function (n) { if (n !== "name" && order.indexOf(n) < 0) order.push(n); });
  return order.concat("name").filter(function (n) { return parts[" " + n]; }).map(function (n) { return n + "=" + parts[" " + n]; }).join("&");
}
function address(face) { return location.origin + path + face + "#" + link; }
function handOver(fallback) {
  if (!android) return "nebrio://join#" + link;
  return "intent://join#" + link + "#Intent;scheme=nebrio;package=" + app + ";S.browser_fallback_url=" + encodeURIComponent(address(fallback)) + ";end";
}
function handing() { kept(link); handed = true; }
function firstTime() {
  try {
    if (history.state && history.state.tried) return false;
    history.replaceState({ tried: true }, "");
    return true;
  } catch (e) { return false; }
}
function draw() {
  var download = location.search === "?download", plain = location.search === "";
  var got = read(location.hash.slice(1)) || (plain ? null : read(kept()));
  link = got ? written(got) : "";
  var trying = plain && android && !!got && firstTime();
  var shown = {
    again: !got, hand: !!got && !download, trying: trying, tap: !trying && (android || !plain),
    download: download, installed: !!got, other: !!got, copied: false
  };
  for (var id in shown) at(id).hidden = !shown[id];
  at("open").href = at("open-installed").href = got ? handOver("?download") : "";
  at("missing").href = got ? address("?download") : "";
  if (trying) { handing(); location.href = handOver("?open"); }
}
at("open").addEventListener("click", handing);
at("open-installed").addEventListener("click", handing);
at("copy").addEventListener("click", function () {
  function say(worked) { at("copied").textContent = worked ? "Copied." : "This browser doesn't let the page copy. Copy the address at the top of the browser."; at("copied").hidden = false; }
  try { navigator.clipboard.writeText("nebrio://join#" + link).then(function () { say(true); }, function () { say(false); }); } catch (e) { say(false); }
});
addEventListener("hashchange", draw);
addEventListener("pageshow", function () { left = false; });
addEventListener("pagehide", function () { left = true; clearTimeout(wait); });
document.addEventListener("visibilitychange", function () {
  if (document.visibilityState !== "hidden" || !handed || left) return;
  clearTimeout(wait);
  wait = setTimeout(function () { handed = false; kept(null); }, ${PAGE_HIDDEN_FOR_MS});
});
draw();
})();`
}

const STYLE = `
[hidden] { display: none !important }
body { font: 1em/1.5 system-ui, sans-serif; max-width: 34em; margin: 0 auto; padding: 1em; color: #1c1c1c; background: #fff }
h1 { font-size: 1.4em }
code { overflow-wrap: anywhere }
.large { display: inline-block; padding: .8em 1.4em; border-radius: .5em; background: #234; color: #fff; text-decoration: none }
.small { font-size: .85em }
`

const hashed = (text: string): string => `'sha256-${createHash("sha256").update(text).digest("base64")}'`

/** How the app file is got, checked and installed; or where else the app is. */
function downloadFace(p: PairPageInput, name: string): string {
  const elsewhere = escapeHtml(p.releasesPage)
  const older = `<p id="older">Is the older Nebrio's app on this phone? Take it off first. The new one has another key, so Android doesn't put it over the older one: after its question it only says “App not installed”. The older app's settings and unsent messages go with it; your sessions stay on ${name}.</p>\n`
  if (p.app === null) return `${older}<p id="no-file">Get Nebrio from ${elsewhere} and install it, then come back to this page: no app file lies on ${name}.</p>`
  const size = p.app.size === undefined ? "" : ` (${Math.max(1, Math.round(p.app.size / MIB))} MB)`
  // An ordinary link (§2.3, T-10.2): the browser then fetches it in this tab, where the person's yes to the certificate counts.
  return `${p.app.trial ? "" : older}<p><a id="get" class="large" href="${p.appPath}">Download ${p.app.trial ? "Nebrio trial" : "Nebrio"} ${escapeHtml(p.app.version)}</a>${size}</p>
${p.app.trial ? `<p id="for-trial">This one is for trying: it stands beside a Nebrio you have, and leaves that one as it is.</p>\n` : ""}<ol>
<li>Tap the download in the phone's notifications.</li>
<li>Apps from a browser are off until you permit them, so Android stops here once and leads to that setting. It can be off again as soon as Nebrio is there.</li>
<li>Now Android asks whether to install. Hold the phone beside the screen of ${name} first: the SHA-256 under its code is that of the app file lying there, and has to be this one to the last letter.<br>
<code id="sha256">${escapeHtml(p.app.sha256)}</code><br>
Another one means another file: say no, and delete it.</li>
<li>Once it is installed, come back to this page for the rest.</li>
</ol>
${p.app.trial ? "" : `<p class="small">The app is also at ${elsewhere}.</p>`}`
}

export function pageForPairing(p: PairPageInput): { html: string; policy: string } {
  const name = escapeHtml(p.serverName)
  const js = script(p)
  // From the outside in: no page around it, nowhere it can be led to or send to, nothing it loads, and of what is in it its own style and script.
  const policy = ["frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'", "default-src 'none'", `style-src ${hashed(STYLE)}`, `script-src ${hashed(js)}`].join("; ")
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${name} is waiting for this device</title>
<style>${STYLE}</style>
</head>
<body>
<h1>${name} is waiting for this device</h1>
<noscript><p>The code can only be handed to the app with JavaScript. Allow it for this page, or open the link in another browser.</p></noscript>
<p id="again" hidden>There is no pairing code in this address. Scan the code on ${name}'s screen again.</p>
<div id="hand" hidden>
<p id="trying" hidden>Opening Nebrio…</p>
<p id="tap" hidden>Tap to open Nebrio</p>
<p><a id="open" class="large">Open in Nebrio</a></p>
</div>
<div id="download" hidden>
<h2>Get the app</h2>
${downloadFace(p, name)}
<div id="installed" hidden>
<p>Once it is installed:</p>
<p><a id="open-installed" class="large">Open in Nebrio</a></p>
</div>
</div>
<p id="other" class="small" hidden><a id="missing">Nebrio isn't installed, or only the older one</a> · <button id="copy" type="button">Copy the link</button> <span id="copied" hidden></span></p>
<p>Why did your browser warn you? It takes only certificates signed by companies on its list, and ${name} signed its own. The Nebrio app needs no such list: the code you scanned says which certificate is the right one.</p>
<p>One device can use the code, within ${CODE_LASTS}. For a second device, or if you are too late, the pairing command on ${name} makes the next code.</p>
<p id="not-the-makers" class="small">${NOT_THE_MAKERS}</p>
<script>${js}</script>
</body>
</html>
`
  return { html, policy }
}
