"use client"

import { useEffect } from "react"

import { config, firstTouch, journeyId, once, optedOut, send } from "./session"

export { journeyId } from "./session"

type Attrs = Record<string, string | undefined>

function cleanAttrs(attrs?: Attrs): Record<string, string> | undefined {
  if (!attrs) return undefined
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(attrs))
    if (typeof value === "string" && value) out[key] = value
  return Object.keys(out).length ? out : undefined
}

function here(): string {
  return window.location.pathname
}

/**
 * Records a funnel step for this tab session's journey. The step must be one
 * the app declared in `createStats({ funnels })`, or the server drops it.
 */
export function trackStep(funnel: string, step: string, attrs?: Attrs): void {
  if (typeof window === "undefined" || optedOut()) return
  const first = firstTouch()
  send({
    t: "step",
    path: here(),
    funnel,
    step,
    journey: journeyId(),
    attrs: cleanAttrs(attrs),
    referrer: first.referrer,
    utmSource: first.utmSource,
    utmMedium: first.utmMedium,
    utmCampaign: first.utmCampaign,
    ref: first.ref,
  })
}

/** Records a named event the app declared in `createStats({ events })`. */
export function track(name: string, attrs?: Attrs): void {
  if (typeof window === "undefined" || optedOut()) return
  send({
    t: "event",
    path: here(),
    name,
    journey: journeyId(),
    attrs: cleanAttrs(attrs),
  })
}

export type StatsBeaconProps = {
  /** Where the app's beacon route listens. Default `/api/stats`. */
  endpoint?: string
  /** The current path: the app passes `usePathname()`, or `router.asPath`. A page view is sent on mount and every time it changes. */
  path: string
  /** Query parameters that may carry an invite or referral code. Default `ref` and `invite`. */
  refParams?: string[]
  /** A sessionStorage key the app kept its journey id in before: adopted, so a tab open across the deploy stays one journey. */
  adoptJourney?: string
  /** A step recorded once per tab session on the first page view (a funnel's landing). */
  funnel?: { key: string; step: string; attrs?: Attrs }
}

/**
 * A page view on mount and on every change of `path`: the first of a tab
 * session carries how it began (referrer, campaign tags, invite code). Renders
 * nothing. Records nothing while Do Not Track or Global Privacy Control is on.
 */
export function StatsBeacon(props: StatsBeaconProps): null {
  const { endpoint, refParams, adoptJourney, path, funnel } = props
  if (typeof window !== "undefined") {
    config.endpoint = endpoint ?? config.endpoint
    config.refParams = refParams ?? config.refParams
    config.adoptJourney = adoptJourney ?? config.adoptJourney
  }
  const funnelKey = funnel?.key
  const funnelStep = funnel?.step

  useEffect(() => {
    if (optedOut()) return
    const landing = once("landing")
    const first = firstTouch()
    send({
      t: "pageview",
      path,
      journey: journeyId(),
      entry: landing,
      ...(landing
        ? {
            referrer: first.referrer,
            utmSource: first.utmSource,
            utmMedium: first.utmMedium,
            utmCampaign: first.utmCampaign,
            ref: first.ref,
          }
        : {}),
    })
    if (funnelKey && funnelStep && once(`funnel:${funnelKey}:${funnelStep}`))
      trackStep(funnelKey, funnelStep, props.funnel?.attrs)
    // The funnel prop's attrs are read once, at landing.
  }, [path, funnelKey, funnelStep])

  return null
}
