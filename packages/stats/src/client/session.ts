/**
 * What the client remembers, in memory only, at module scope, for the life of
 * the page: the journey id and how this page load began. It reads and writes
 * no cookie, no Web Storage and no IndexedDB, so nothing is kept on the
 * visitor's device. A full page load starts again; the server joins a
 * visitor's funnel steps across loads by the daily hashed visitor id.
 */

export type FirstTouch = {
  referrer: string
  utmSource: string
  utmMedium: string
  utmCampaign: string
  ref: string
}

export type ClientConfig = {
  endpoint: string
  /** Query parameters that may carry an invite or referral code. Default `ref` and `invite`. */
  refParams: string[]
  /** @deprecated Ignored: nothing is read from the device. Kept so existing callers still compile. */
  adoptJourney?: string
}

export const config: ClientConfig = {
  endpoint: "/api/stats",
  refParams: ["ref", "invite"],
}

/** Do Not Track or Global Privacy Control: send nothing. */
export function optedOut(): boolean {
  if (typeof navigator === "undefined") return true
  const nav = navigator as Navigator & {
    globalPrivacyControl?: boolean
    msDoNotTrack?: string
  }
  // Each signal on its own: a browser that answers "unspecified" on one of them
  // may still say "1" on another.
  const signals = [
    nav.doNotTrack,
    nav.msDoNotTrack,
    (window as unknown as { doNotTrack?: string }).doNotTrack,
  ]
  return (
    signals.some((v) => v === "1" || v === "yes") ||
    nav.globalPrivacyControl === true
  )
}

function uuid(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function")
    return crypto.randomUUID()
  return Array.from({ length: 4 }, () =>
    Math.floor(Math.random() * 0xffffffff)
      .toString(16)
      .padStart(8, "0"),
  ).join("-")
}

let journey = ""

/**
 * This page's journey id: the same for every step recorded while the page
 * lives, held in memory only. A step on another page load carries another id;
 * the server joins them by the visitor.
 */
export function journeyId(): string {
  if (!journey) journey = uuid()
  return journey
}

/** Same-site navigation is not a referral: it would report the site as its own source. */
export function externalReferrer(referrer: string, here: string): string {
  if (!referrer) return ""
  try {
    const from = new URL(referrer).host.replace(/^www\./, "")
    return from === here.replace(/^www\./, "") ? "" : referrer
  } catch {
    return ""
  }
}

let first: FirstTouch | null = null
let landed = false

/**
 * How this page load began: read once, from the referrer and address, then
 * held in memory. A tag on the link wins over the referrer, being the
 * deliberate one: social apps open links in a browser that sends no referrer.
 */
export function firstTouch(): FirstTouch {
  if (first) return first
  const query = new URLSearchParams(window.location.search)
  const ref =
    config.refParams.map((name) => query.get(name)).find((v) => v) ?? ""
  first = {
    referrer: externalReferrer(document.referrer, window.location.host),
    utmSource: (query.get("utm_source") ?? "").trim().slice(0, 64),
    utmMedium: (query.get("utm_medium") ?? "").trim().slice(0, 64),
    utmCampaign: (query.get("utm_campaign") ?? "").trim().slice(0, 64),
    ref: ref.trim().slice(0, 64),
  }
  return first
}

/**
 * Whether this page load is where a visit began, once: the first page view of
 * the page. Nothing survives a full page load, so a load reached from a page of
 * this site (its own referrer) is a click inside the visit, not a landing; one
 * with no referrer, an outside one or a campaign tag is a landing.
 */
export function landing(): boolean {
  if (landed) return false
  landed = true
  const f = firstTouch()
  if (f.referrer || f.utmSource || f.utmMedium || f.utmCampaign || f.ref)
    return true
  return !document.referrer
}

/** Forgets everything held in memory: a test's way of starting a new page load. */
export function resetSession(): void {
  journey = ""
  first = null
  landed = false
  done.clear()
}

/** Whether this page load already did something once (a landing step, say). */
const done = new Set<string>()
export function once(key: string): boolean {
  if (done.has(key)) return false
  done.add(key)
  return true
}

export function send(body: Record<string, unknown>): void {
  if (typeof window === "undefined" || optedOut()) return
  const payload = JSON.stringify(body)
  try {
    if (typeof navigator.sendBeacon === "function") {
      const blob = new Blob([payload], { type: "text/plain;charset=UTF-8" })
      if (navigator.sendBeacon(config.endpoint, blob)) return
    }
  } catch {
    // Fall through to fetch.
  }
  try {
    void fetch(config.endpoint, {
      method: "POST",
      body: payload,
      headers: { "content-type": "text/plain;charset=UTF-8" },
      keepalive: true,
      credentials: "same-origin",
    }).catch(() => undefined)
  } catch {
    // Statistics never break a page.
  }
}
