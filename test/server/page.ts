/**
 * A stand-in for the pairing page: enough for an app or a browser test to come by the hand-over link. How the page looks and
 * what it says is the real server's; here only the link counts, built from the fragment, with the address that was reached.
 */
import { createHash } from "node:crypto"

export function joinPage(reached: string): { headers: Record<string, string>; body: string } {
  const script = `const at=${JSON.stringify(reached)};const f=location.hash.slice(1).replace(/(^|&)at=([^&]*)/,(m,a,b)=>a+"at="+[at,...b.split(",").filter(x=>x!==at)].join(","));document.querySelector("a").href="nebrio://join#"+f`
  const allowed = createHash("sha256").update(script).digest("base64")
  return {
    headers: { "content-type": "text/html; charset=utf-8", "referrer-policy": "no-referrer", "content-security-policy": `default-src 'none'; script-src 'sha256-${allowed}'; frame-ancestors 'none'` },
    body: `<!doctype html><meta charset="utf-8"><title>A made-up server</title><a href="">Open in Nebrio</a><script>${script}</script>`,
  }
}
