/**
 * What the browser keeps for one tab session, in sessionStorage only: the
 * journey id and the first external referrer, campaign tags and code. No
 * cookie, nothing that outlives the tab.
 */

const JOURNEY_KEY = "kk_stats_journey"
const FIRST_KEY = "kk_stats_first"
const SENT_KEY = "kk_stats_sent"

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
  /** A sessionStorage key an app used for its journey id before this package: adopted once. */
  adoptJourney?: string
}

export const config: ClientConfig = {
  endpoint: "/api/stats",
  refParams: ["ref", "invite"],
}

function store(): Storage | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage
  } catch {
    return null
  }
}

/** Do Not Track or Global Privacy Control: send nothing. */
export function optedOut(): boolean {
  if (typeof navigator === "undefined") return true
  const nav = navigator as Navigator & {
    globalPrivacyControl?: boolean
    msDoNotTrack?: string
  }
  const dnt =
    nav.doNotTrack ??
    nav.msDoNotTrack ??
    (window as unknown as { doNotTrack?: string }).doNotTrack
  return dnt === "1" || dnt === "yes" || nav.globalPrivacyControl === true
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

/** This tab session's journey id: the same for every step of a funnel. */
export function journeyId(): string {
  const s = store()
  if (!s) return ""
  try {
    const existing = s.getItem(JOURNEY_KEY)
    if (existing) return existing
    const adopted = config.adoptJourney ? s.getItem(config.adoptJourney) : null
    const id = adopted && adopted.length <= 64 ? adopted : uuid()
    s.setItem(JOURNEY_KEY, id)
    return id
  } catch {
    return ""
  }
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

function readFirst(): FirstTouch | null {
  const s = store()
  try {
    const raw = s?.getItem(FIRST_KEY)
    return raw ? (JSON.parse(raw) as FirstTouch) : null
  } catch {
    return null
  }
}

/**
 * How this tab session began: read once, from the landing page's referrer and
 * address, then kept. A tag on the link wins over the referrer, being the
 * deliberate one: social apps open links in a browser that sends no referrer.
 */
export function firstTouch(): FirstTouch {
  const known = readFirst()
  if (known) return known
  const query = new URLSearchParams(window.location.search)
  const ref =
    config.refParams.map((name) => query.get(name)).find((v) => v) ?? ""
  const first: FirstTouch = {
    referrer: externalReferrer(document.referrer, window.location.host),
    utmSource: (query.get("utm_source") ?? "").trim().slice(0, 64),
    utmMedium: (query.get("utm_medium") ?? "").trim().slice(0, 64),
    utmCampaign: (query.get("utm_campaign") ?? "").trim().slice(0, 64),
    ref: ref.trim().slice(0, 64),
  }
  try {
    store()?.setItem(FIRST_KEY, JSON.stringify(first))
  } catch {
    // Without storage every call reads the page again: still correct.
  }
  return first
}

/** Whether this tab session already did something once (a landing step, say). */
export function once(key: string): boolean {
  const s = store()
  // Without storage nothing can be remembered: the page's own referrer, empty
  // on same-site navigation, is then all that tells a landing from a click.
  if (!s) return true
  try {
    const sent = new Set<string>(JSON.parse(s.getItem(SENT_KEY) ?? "[]"))
    if (sent.has(key)) return false
    sent.add(key)
    s.setItem(SENT_KEY, JSON.stringify([...sent].slice(-50)))
    return true
  } catch {
    return true
  }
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
