/**
 * What the session's browser asks for by itself, whatever it was told: parts of its own to renew, its
 * settings of the day, hints about pages. Nothing in the session asked for it, so it is refused and not counted as the
 * session's. Only names that serve a browser's upkeep: a place a program could want (`dl.google.com`, `fonts…`) isn't here.
 */
const NAMES = new Set([
  "update.googleapis.com", "clients2.google.com", "clients4.google.com", "clientservices.googleapis.com", "optimizationguide-pa.googleapis.com", "content-autofill.googleapis.com",
  "safebrowsing.googleapis.com", "safebrowsingohttpgateway.googleapis.com", "sb-ssl.google.com", "passwordsleakcheck-pa.googleapis.com", "chromewebstore.googleapis.com", "edgedl.me.gvt1.com", "gvt1.com",
])
export const browsersOwn = (name: string): boolean => NAMES.has(name) || name.endsWith(".gvt1.com")
