"use client"

import { useEffect, useId, useState, type FormEvent } from "react"

import { MAX_EMAIL, MAX_TEXT } from "./limits"

export type ReportFormLabels = {
  text: string
  email: string
  send: string
  sending: string
  sent: string
  failed: string
}

const LABELS: ReportFormLabels = {
  text: "Describe the problem",
  email: "Email address (optional)",
  send: "Send",
  sending: "Sending",
  sent: "Your report was sent. Thank you.",
  failed: "The report was not sent. Check your connection and try again.",
}

export type ReportFormProps = {
  /** Where the app mounted `createReportRoute`. */
  action: string
  /** The page it is about; the one the form is on by default. */
  page?: string
  /** More fields for the route's `who`, `metadata` and `hide`. */
  extra?: Record<string, unknown>
  labels?: Partial<ReportFormLabels>
  className?: string
  onSent?: () => void
  /** Bring your own fetch (tests). */
  fetch?: typeof fetch
}

/**
 * "Report a problem", without styles: a label and a field each, one button.
 * Style it by element inside `className`, or by `data-kaido`. It shows
 * nothing until the route says that reporting is on, and asks for an email
 * only of somebody who is not signed in.
 */
export function ReportForm({
  action,
  page,
  extra,
  labels: given,
  className,
  onSent,
  fetch: doFetch,
}: ReportFormProps) {
  const labels = { ...LABELS, ...given }
  const id = useId()
  const [status, setStatus] = useState<{
    enabled: boolean
    signedIn: boolean
  } | null>(null)
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle")
  const [error, setError] = useState<{
    message: string
    field?: string
  } | null>(null)

  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const response = await (doFetch ?? fetch)(action, { cache: "no-store" })
        if (!response.ok) return
        const found = await response.json()
        if (live) setStatus(found)
      } catch {
        // Offline: the form is not shown.
      }
    })()
    return () => {
      live = false
    }
  }, [action, doFetch])

  if (!status?.enabled) return null
  if (state === "sent")
    return (
      <p role="status" className={className} data-kaido="sent">
        {labels.sent}
      </p>
    )

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setState("sending")
    setError(null)
    try {
      const response = await (doFetch ?? fetch)(action, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...extra,
          text: form.get("text"),
          email: form.get("email") || undefined,
          page: page ?? window.location.pathname,
        }),
      })
      if (response.ok) {
        setState("sent")
        onSent?.()
        return
      }
      const body = await response.json().catch(() => null)
      setError(
        typeof body?.message === "string"
          ? { message: body.message, field: body.field }
          : { message: labels.failed },
      )
    } catch {
      setError({ message: labels.failed })
    }
    setState("idle")
  }

  const invalid = (field: string) =>
    error?.field === field
      ? { "aria-invalid": true, "aria-describedby": `${id}-error` }
      : {}

  return (
    <form className={className} onSubmit={submit} data-kaido="form">
      <label htmlFor={`${id}-text`}>{labels.text}</label>
      <textarea
        id={`${id}-text`}
        name="text"
        required
        rows={4}
        maxLength={MAX_TEXT}
        {...invalid("text")}
      />
      {status.signedIn ? null : (
        <>
          <label htmlFor={`${id}-email`}>{labels.email}</label>
          <input
            id={`${id}-email`}
            name="email"
            type="email"
            autoComplete="email"
            maxLength={MAX_EMAIL}
            {...invalid("email")}
          />
        </>
      )}
      {error ? (
        <p role="alert" id={`${id}-error`} data-kaido="error">
          {error.message}
        </p>
      ) : null}
      <button type="submit" disabled={state === "sending"}>
        {state === "sending" ? labels.sending : labels.send}
      </button>
    </form>
  )
}
