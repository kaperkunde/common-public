"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import type {
  ReferralAllowanceView,
  ReferralLink as ReferralLinkData,
  ReferralLinkResponse,
  ReferralStats,
} from "@kaperkunde/tokens"

export type {
  ReferralAllowanceView,
  ReferralLinkData,
  ReferralLinkResponse,
  ReferralStats,
}

export type UseReferralsOptions = {
  /** Where the app mounted `referralRoutes`. Default `/api/referrals`. */
  basePath?: string
  /** The app's scope for the links (Study Guild: a guild id); none = the user's one link. */
  scope?: string | null
  /** Bring your own fetch (tests). */
  fetch?: typeof fetch
}

export type UseReferrals = {
  links: ReferralLinkData[]
  /** `null` until loaded, and for an app with no program. */
  allowance: ReferralAllowanceView | null
  stats: ReferralStats | null
  loading: boolean
  /** The last failure in words, or null. */
  error: string | null
  /** Make (or find) the user's link in this scope; answers it, or null on failure (see `error`). */
  ensure: (label?: string | null) => Promise<ReferralLinkData | null>
  /** Make a one-use code for this address from the allowance; answers it, or null on failure. */
  invite: (email: string) => Promise<ReferralLinkData | null>
  refresh: () => Promise<void>
}

const messageOf = async (response: Response): Promise<string> => {
  try {
    const body = (await response.json()) as {
      error?: { message?: string }
    }
    if (body.error?.message) return body.error.message
  } catch {
    // not JSON
  }
  return "Something went wrong. Please try again."
}

const upsert = (
  links: ReferralLinkData[],
  link: ReferralLinkData,
): ReferralLinkData[] =>
  links.some((l) => l.codeId === link.codeId)
    ? links.map((l) => (l.codeId === link.codeId ? link : l))
    : [...links, link]

/**
 * The signed-in user's referral links, through the routes the app mounted with `referralRoutes`.
 * It never names a user: the app's own session says who is asking.
 */
export function useReferrals(options: UseReferralsOptions = {}): UseReferrals {
  const base = (options.basePath ?? "/api/referrals").replace(/\/+$/, "")
  const scope = options.scope ?? null
  const doFetch = options.fetch
  const [links, setLinks] = useState<ReferralLinkData[]>([])
  const [allowance, setAllowance] = useState<ReferralAllowanceView | null>(null)
  const [stats, setStats] = useState<ReferralStats | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const call = useCallback(
    (url: string, init?: RequestInit) => (doFetch ?? fetch)(url, init),
    [doFetch],
  )

  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const query = scope ? `?scope=${encodeURIComponent(scope)}` : ""
      const response = await call(`${base}/links${query}`, {
        headers: { accept: "application/json" },
      })
      if (!alive.current) return
      if (!response.ok) {
        setError(await messageOf(response))
        return
      }
      const body = (await response.json()) as {
        links: ReferralLinkData[]
        allowance: ReferralAllowanceView | null
        stats: ReferralStats
      }
      if (!alive.current) return
      setLinks(body.links)
      setAllowance(body.allowance)
      setStats(body.stats)
      setError(null)
    } catch {
      if (alive.current) setError("Something went wrong. Please try again.")
    } finally {
      if (alive.current) setLoading(false)
    }
  }, [base, call, scope])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const post = useCallback(
    async (body: Record<string, unknown>) => {
      try {
        const response = await call(`${base}/links`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ scope, ...body }),
        })
        if (!response.ok) {
          if (alive.current) setError(await messageOf(response))
          return null
        }
        const done = (await response.json()) as ReferralLinkResponse
        if (alive.current) {
          setLinks((current) => upsert(current, done.link))
          setAllowance(done.allowance)
          setError(null)
        }
        return done.link
      } catch {
        if (alive.current) setError("Something went wrong. Please try again.")
        return null
      }
    },
    [base, call, scope],
  )

  const ensure = useCallback(
    (label?: string | null) => post(label ? { label } : {}),
    [post],
  )
  const invite = useCallback((email: string) => post({ email }), [post])

  return {
    links,
    allowance,
    stats,
    loading,
    error,
    ensure,
    invite,
    refresh,
  }
}

export type ReferralLinkClassNames = {
  root?: string
  field?: string
  actions?: string
  button?: string
  status?: string
}

export type ReferralLinkWords = {
  /** Default "Copy". */
  copy?: string
  /** Default "Copied". */
  copied?: string
  /** Default "Share". */
  share?: string
  /** Names the read-only field for assistive tech. Default "Invite link". */
  fieldLabel?: string
}

export type ReferralLinkProps = {
  link: Pick<ReferralLinkData, "code" | "url">
  /** What to put in the field and copy when the link has no `url` of its own (the app's own sign-up address for the code). */
  url?: string | null
  /** Passed to the share sheet. */
  shareTitle?: string
  shareText?: string
  classNames?: ReferralLinkClassNames
  words?: ReferralLinkWords
}

/**
 * An unstyled invite link with Copy and Share: the link (or the code, with none) in a read-only
 * field, a Copy button that says Copied for a moment, and a Share button only where the browser
 * has a share sheet. The app brings its own class names and words.
 */
export function ReferralLink(props: ReferralLinkProps) {
  const { link, classNames, words } = props
  const value = link.url ?? props.url ?? link.code
  const [copied, setCopied] = useState(false)
  const [canShare, setCanShare] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    setCanShare(typeof navigator !== "undefined" && "share" in navigator)
    return () => clearTimeout(timer.current)
  }, [])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      clearTimeout(timer.current)
      timer.current = setTimeout(() => setCopied(false), 2000)
    } catch {
      // no clipboard: the field is selectable
    }
  }
  const share = async () => {
    try {
      await navigator.share({
        title: props.shareTitle,
        text: props.shareText,
        ...((link.url ?? props.url) ? { url: link.url ?? props.url! } : {}),
      })
    } catch {
      // cancelled
    }
  }

  return (
    <div className={classNames?.root}>
      <input
        className={classNames?.field}
        readOnly
        value={value}
        aria-label={words?.fieldLabel ?? "Invite link"}
        onFocus={(event) => event.currentTarget.select()}
      />
      <div className={classNames?.actions}>
        <button
          type="button"
          className={classNames?.button}
          onClick={() => void copy()}
        >
          {copied ? (words?.copied ?? "Copied") : (words?.copy ?? "Copy")}
        </button>
        {canShare ? (
          <button
            type="button"
            className={classNames?.button}
            onClick={() => void share()}
          >
            {words?.share ?? "Share"}
          </button>
        ) : null}
      </div>
      <span className={classNames?.status} role="status" aria-live="polite">
        {copied ? (words?.copied ?? "Copied") : ""}
      </span>
    </div>
  )
}
