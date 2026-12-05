import type { EmailParagraph, SendEmailOptions } from "@kaperkunde/mail"
import {
  formatUnits,
  type AppUnit,
  type WaitlistBonus,
} from "@kaperkunde/tokens"

import { bonusMicros } from "./index"

/** A message ready for the app's mailer: everything but who it goes to. */
export type WaitlistEmail = Omit<SendEmailOptions, "to" | "headers" | "replyTo">

export type WaitlistCopy = {
  appName: string
  siteUrl: string
  name?: string | null
}

const greeting = (name?: string | null): EmailParagraph[] =>
  name?.trim() ? [`Hi ${name.trim()},`] : []

/**
 * "You're on the <App> waiting list". `next` replaces the default "what happens next"
 * paragraph; `cta` adds a button (pcp.gg: "Download PCP").
 */
export const waitingListEmail = (
  copy: WaitlistCopy & {
    next?: EmailParagraph
    cta?: { text: string; url: string }
  },
): WaitlistEmail => ({
  subject: `You're on the ${copy.appName} waiting list`,
  heading: "You're on the waiting list",
  paragraphs: [
    ...greeting(copy.name),
    `Thanks for your interest in ${copy.appName}. We're letting people in a few at a time while it's in beta, and this address is on the list.`,
    copy.next ??
      "When it's your turn we'll email you at this address. There's nothing else you need to do.",
  ],
  ...(copy.cta ? { cta: copy.cta } : {}),
  reason: `You're receiving this because this address joined the ${copy.appName} waiting list.`,
})

/**
 * "You're in: welcome to <App>". `bonusText` (from {@link bonusText}) adds the bonus paragraph,
 * `code` an invite code as a bold run, `extra` any further paragraphs.
 */
export const welcomeEmail = (
  copy: WaitlistCopy & {
    startUrl: string
    /** Default "Open <App>". */
    startLabel?: string
    bonusText?: string | null
    code?: string | null
    extra?: readonly EmailParagraph[]
  },
): WaitlistEmail => ({
  subject: `You're in: welcome to ${copy.appName}`,
  heading: `Welcome to ${copy.appName}`,
  paragraphs: [
    ...greeting(copy.name),
    `You've been let in from the waiting list. ${copy.appName} is ready for you.`,
    ...(copy.bonusText
      ? [
          [
            "To get you started we've added ",
            { strong: copy.bonusText },
            " to your account.",
          ] as const,
        ]
      : []),
    ...(copy.code
      ? [["Your invite code: ", { strong: copy.code }] as const]
      : []),
    ...(copy.extra ?? []),
  ],
  cta: {
    text: copy.startLabel ?? `Open ${copy.appName}`,
    url: copy.startUrl,
  },
  reason: `You're receiving this because this address was let in from the ${copy.appName} waiting list.`,
})

/** "5,000,000 lore tokens" in the app's unit, or null for no bonus. */
export const bonusText = (
  bonus: readonly WaitlistBonus[],
  unit: AppUnit,
): string | null => {
  const micros = bonusMicros(bonus)
  return micros > 0 ? formatUnits(micros, unit) : null
}

/**
 * "Your <App> invite": a personal code an admin sent. `url` is the sign-up link with the code in
 * it; `intro` replaces the default first paragraph.
 */
export const inviteEmail = (
  copy: WaitlistCopy & {
    code: string
    url: string
    expiresAt?: string | null
    intro?: EmailParagraph
  },
): WaitlistEmail => ({
  subject: `Your ${copy.appName} invite`,
  heading: "You're invited",
  paragraphs: [
    ...greeting(copy.name),
    copy.intro ?? `You're invited to ${copy.appName}.`,
    ["Your invite code is ", { strong: copy.code }, "."],
    ...(copy.expiresAt
      ? [`It works until ${copy.expiresAt.slice(0, 10)}.`]
      : []),
  ],
  cta: { text: "Create your account", url: copy.url },
  reason: `You're receiving this because the ${copy.appName} team invited this address.`,
})
