/**
 * Who the server is: its id, its key and certificate, and the certificate that will follow (PROTOCOL §1.1, SAFETY CS-1). The next one is made
 * and announced years ahead, so that devices learn of it over a connection they trust, and used from shortly before the end. Storage keeps
 * them; making them and when is here. A damaged identity is never replaced by itself: a new one would end every pairing.
 */
import { randomBytes } from "node:crypto"
import type { WhoServes } from "../../codec/src/index.ts"
import type { IdentityStore } from "../../storage/src/index.ts"
import { NEXT_CERTIFICATE_MADE_YEARS_BEFORE, NEXT_CERTIFICATE_USED_BEFORE_MS } from "./values.ts"
import { makeServerCertificate, readCertificate, yearsFrom, type CertificateFacts, type KeyAndCert } from "./x509.ts"

/** When the certificate after this one is made and announced, and when it takes its place. */
export const nextIsMadeAt = (current: CertificateFacts): number => yearsFrom(current.countsUntil, -NEXT_CERTIFICATE_MADE_YEARS_BEFORE)
export const nextIsUsedAt = (current: CertificateFacts): number => current.countsUntil - NEXT_CERTIFICATE_USED_BEFORE_MS

export interface ServerIdentityNow {
  serverId: string
  current: KeyAndCert
  successor?: KeyAndCert
}

export type IdentityStep = "certificate" | "server_id" | "successor" | "switched"

export type IdentityOutcome =
  | { ok: true; identity: ServerIdentityNow; made: IdentityStep[] }
  | { ok: false; why: "certificate_damaged" | "certificate_unreadable" | "server_id_damaged" | "write_failed" }

/** A pair as storage gives it, read; `null`: there is none that can be used. */
function usable(kept: ReturnType<IdentityStore["current"]>): KeyAndCert | null {
  const facts = kept.kind === "ok" ? readCertificate(kept.certificateText) : null
  return kept.kind === "ok" && facts ? { keyPem: kept.keyPem, certificateText: kept.certificateText, facts } : null
}

/** Reads the identity; makes what a fresh server lacks and the next certificate when it is due, and goes over to that when its time has come. */
export async function ensureIdentity(store: IdentityStore, now: number): Promise<IdentityOutcome> {
  let known: string | null
  try {
    known = store.serverId()
  } catch {
    return { ok: false, why: "server_id_damaged" }
  }
  const made: IdentityStep[] = []
  try {
    const serverId = known ?? "srv-" + randomBytes(6).toString("hex")
    if (known === null) {
      await store.createServerId(serverId)
      made.push("server_id")
    }
    const make = async (step: IdentityStep, keep: (keyPem: string, certificateText: string) => Promise<unknown>): Promise<KeyAndCert> => {
      const fresh = makeServerCertificate(serverId, now)
      await keep(fresh.keyPem, fresh.certificateText)
      made.push(step)
      return fresh
    }

    const kept = store.current()
    if (kept.kind === "unreadable") return { ok: false, why: "certificate_unreadable" }
    const current = kept.kind === "missing" ? await make("certificate", (key, cert) => store.createCurrent(key, cert)) : usable(kept)
    if (!current) return { ok: false, why: "certificate_damaged" }

    let next = usable(store.next())
    if (!next && now >= nextIsMadeAt(current.facts)) next = await make("successor", (key, cert) => store.writeNext(key, cert))
    if (!next) return { ok: true, identity: { serverId, current }, made }
    // One that ends sooner than what it would replace is no way on.
    if (now < nextIsUsedAt(current.facts) || next.facts.countsUntil <= current.facts.countsUntil) return { ok: true, identity: { serverId, current, successor: next }, made }
    await store.promote()
    made.push("switched")
    return { ok: true, identity: { serverId, current: next }, made }
  } catch {
    return { ok: false, why: "write_failed" }
  }
}

/** The identity as apps are told it (`ServerFacts.identity`). */
export function identityFacts({ current, successor }: ServerIdentityNow): WhoServes {
  const told: WhoServes = { fingerprint: current.facts.fingerprint, notAfter: current.facts.countsUntil }
  if (successor) told.successor = { fingerprint: successor.facts.fingerprint, notBefore: successor.facts.countsFrom, notAfter: successor.facts.countsUntil }
  return told
}
