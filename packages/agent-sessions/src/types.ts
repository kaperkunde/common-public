/**
 * What a backend hands to the doors (MCP, HTTP, ACP), in words of its own
 * service: no event shapes, id formats or ways of starting a session. The
 * field names of the views are the MCP tools' own (snake_case), so a view
 * is answered as it is.
 *
 * The rule for every field: a value the provider does not know is `null`,
 * never left out and never made up ("unknown, not zero").
 */

/** A session, the fields every list shows. */
export type Session = {
  /** Opaque to callers: never parsed, at most 200 characters. */
  id: string
  title: string
  /** `archived`, or anything else the provider says for one that is not. */
  status: string
  updated_at: string | null
  /** Its first GitHub repository, as owner/name. */
  repo: string | null
  /** Every GitHub repository attached to it, `repo` first. */
  repos: string[]
}

export type ListedSession = Session & {
  /** What the provider started it through, if it keeps such a thing apart. */
  launch_id: string | null
}

/** Why a session cannot work now: a usage limit, and until when. */
export type SessionLimit = {
  until: string | null
  reason: string
  /**
   * When the provider wakes it by itself, at the earliest (`createWaker`).
   * Null or left out: it does not, or cannot say.
   */
  wakes_at?: string | null
}

/** Tokens and money one session used, as far as the provider counts them. */
export type SessionUsage = {
  input_tokens: number | null
  output_tokens: number | null
  cost: Money | null
}

export type Money = {
  amount: number
  /** An ISO 4217 code (USD), or another unit (credits), as ACP has it. */
  currency: string
}

/** One session's record, the fields worth showing. */
export type SessionDetail = Session & {
  worker_status: string | null
  connection_status: string | null
  environment_id: string | null
  environment_kind: string | null
  created_at: string | null
  /**
   * The branch it pushed, or is set to push to; never the one it started
   * from. Null while none is known.
   */
  branch: string | null
  model: string | null
  summary: string | null
  summary_as_of: string | null
  url: string | null
  /** The provider's own id for it, where that differs from `id`. */
  native_id?: string | null
  /** Set while a usage limit stops it. */
  limited?: SessionLimit | null
  /** What it used, for a provider that counts it. */
  usage?: SessionUsage | null
}

/**
 * What a session is doing, the one enum every caller branches on:
 *
 * - working: a turn is under way (or a subagent or background task of its
 *   own still runs). A quiet working session is busy, not hung.
 * - waiting: its last turn ended and it waits for a message.
 * - needs_permission: it waits on a permission prompt (or on a prompt the
 *   provider cannot show: then `pending_note` says so).
 * - needs_answer: it waits on the owner's answer to its questions.
 * - stalled: it lost contact with where it runs (its worker, the model
 *   gateway): the one state that means it is stuck.
 * - done: archived, or ended for good.
 * - unknown: none of these can be told.
 *
 * A provider that cannot tell two states apart reports the less committal
 * one and says why in a note; it never invents one.
 */
export const STATES = [
  "working",
  "waiting",
  "needs_permission",
  "needs_answer",
  "stalled",
  "done",
  "unknown",
] as const
export type State = (typeof STATES)[number]

export const ITEM_KINDS = [
  "assistant",
  "user",
  "result",
  "question",
  "answer",
  "permission_request",
  "permission_decision",
] as const

/**
 * One thing worth showing of what happened in a session. Never thinking,
 * tool inputs or tool results.
 *
 * Turns: a `result` item ends one, with its outcome, and `seq` orders the
 * items, so what lies between two results is one turn.
 */
export type Item = {
  seq?: number
  at?: string
  kind: (typeof ITEM_KINDS)[number]
  text?: string
  tools?: string[]
  /** For an assistant item: written by a subagent the session runs. */
  subagent?: true
  /** For a result: success, error_max_turns, … */
  outcome?: string
  /** For a prompt and its answer: the request id that ties them. */
  request_id?: string
  /** For a prompt or decision: the tool asked about. */
  tool?: string
  /** For a decision or an answer: allow or deny. */
  decision?: "allow" | "deny"
  /** For a question: what it asks. */
  questions?: { question: string; header?: string; options: string[] }[]
  /** For an answer: the answer given to each question. */
  answers?: { question: string; answer: string }[]
  /** The provider's own id for the turn this item belongs to, if it has one. */
  turn_id?: string
}

/** A text message the session itself wrote. */
export type Message = { seq?: number; at?: string; text: string }

export const PROMPT_KINDS = ["permission", "question"] as const
export type PromptKind = (typeof PROMPT_KINDS)[number]

/** A prompt a session waits on: a permission to use a tool, or questions. */
export type PendingPrompt = {
  requestId: string
  kind: PromptKind
  /** The tool, as shown. */
  tool: string
  description: string | null
  /** The backend's own record of it, handed back to it as it was. */
  handle: unknown
}

/**
 * What a session waits on: a prompt that can be read, or a note, or neither.
 * The note also says when it could not be checked whether the session pushed;
 * it is shown only where there is no prompt to show.
 */
export type Waiting = { prompt?: PendingPrompt; note: string | null }

/** The answer to a prompt. */
export type PromptResponse =
  /** Run the tool, with exactly this input. */
  | { kind: "allow"; input: Record<string, unknown> }
  /** The questions' input, with the answer to each by its text. */
  | {
      kind: "answer"
      input: Record<string, unknown>
      answers: Record<string, string>
    }
  /** Do not run it (or: the questions are declined), and why. */
  | { kind: "deny"; message: string }

/** A permission prompt as the owner (and an assistant) is shown it. */
export type PermissionView = {
  request_id: string
  tool: string
  description: string | null
  /** The whole input as JSON text, what an allow sends; null when withheld. */
  input: string | null
  /** Why the input is not shown (and the prompt cannot be allowed). */
  input_withheld: string | null
}

/** How a question is answered. */
export const QUESTION_KINDS = ["choice", "text", "number"] as const
export type QuestionKind = (typeof QUESTION_KINDS)[number]

export type QuestionView = {
  request_id: string
  /** Every question, as asked; empty when withheld. */
  questions: {
    question: string
    header: string | null
    kind: QuestionKind
    multi_select: boolean
    options: {
      label: string
      description: string | null
      preview: string | null
    }[]
  }[]
  input_withheld: string | null
}

export type Question = QuestionView["questions"][number]

/** One answer as answer_question takes it. */
export type QuestionAnswer = {
  question: string
  choices?: string[]
  text?: string
}

export type StatusQuery = {
  /** How many events to read for `recent`. */
  events: number
  /** A `nextCursor` from before, to read older events. Opaque. */
  cursor?: string
  /** How many of its latest text messages to give. */
  messages: number
  /** Whether to say when its context was last compacted. */
  compaction?: boolean
}

/** A compaction of a session's own context, by whatever started it. */
export type Compaction = { seq?: number; at?: string }

/** How full a session's context is, for a provider that knows. */
export type ContextUse = { used_tokens: number; limit_tokens: number | null }

/** What a session is doing now, and its events read back. */
export type SessionStatus = {
  session: Session
  state: State
  /** The events read, newest first. */
  recent: Item[]
  nextCursor: string | null
  /** Its latest text messages, newest first, and why there are fewer. */
  messages: Message[]
  messagesNote: string | null
  lastEventAt: string | null
  /**
   * Its last compaction (null when none was found) and why one may be
   * missing. Only when asked for, by a backend that can tell.
   */
  compaction?: { last: Compaction | null; note: string | null }
  waiting: Waiting
  /** How full its context is, for a backend that knows. */
  context?: ContextUse | null
  /** What it used so far, for a backend that counts it. */
  usage?: SessionUsage | null
  /** What tells turns apart beyond `recent`, of the same events read. */
  turns?: TurnSignals
}

/**
 * What a turn's end cannot be read from its items: an interrupt, and a
 * result that says it failed while naming itself a success.
 */
export type TurnSignals = {
  ends: number[]
  interrupts: { seq: number; requestId: string }[]
  acknowledged: string[]
  failed: number[]
}

/** The answer to a side question, or how far it got. */
export type SideAnswer = {
  answered: boolean
  answer?: string
  request_id: string
  waited_seconds: number
  taken_up: boolean
  needs_wake: boolean
  note: string | null
}

export const PRIORITIES = ["now", "next", "later"] as const
export type Priority = (typeof PRIORITIES)[number]

/** What goes with a message beside its text. */
export type SendOptions = {
  /** When a busy session takes it; only with the `priority` capability. */
  priority?: Priority
  /** The model from this turn on; only with the `models` capability. */
  model?: string
}

/** A session to start, already checked (start.ts). */
export type StartSpec = {
  /**
   * The repositories, the main one first, with its branch. Empty only with
   * the `optional_repo` capability: a session without a repository.
   */
  repos: { repo: string; branch?: string }[]
  task: string
  title: string
  /**
   * Whether it gets the owner's connectors (MCP servers such as PCP).
   * Undefined: the provider's default. True only with `connectors`, and
   * always false with `minimal`.
   */
  connectors?: boolean
  /**
   * Only the built-in tools for code, shell and Git: no MCP tools, none of
   * the owner's synced skills or plugins and, where the provider can, no
   * CLAUDE.md of the extra repositories. Left out when it is not asked for;
   * only with the `minimal` capability.
   */
  minimal?: true
  environmentId?: string
  /** Only with the `models` capability. */
  model?: string
}

export type Started = {
  sessionId: string | null
  url: string | null
  title: string | null
  environmentId: string | null
  launchId: string | null
  /** The repositories attached, as the session says; null when unchecked. */
  repos: string[] | null
  /** The connectors attached, by display name; empty for none. */
  connectors: string[]
  /** Whether it is listed with the owner's sessions. */
  listed: boolean
  note: string | null
}

export type Environment = { id: string; name: string; kind: string }

/** A tool an environment must have, and the command that prints its version. */
export type Tool = { name: string; version: string; check: string }

/** An environment to make, already checked (environment.ts). */
export type EnvironmentSpec = {
  name: string
  /** Bash, run before a session starts; empty for none. */
  setupScript: string
  toolchain: Tool[]
  /**
   * The GitHub repositories it holds, as owner/name, without repeats. Left
   * out when none was asked for; only a backend with `environments.repos`
   * ever gets it.
   */
  repos?: string[]
  network: {
    /** The provider's usual hosts (package registries and the like). */
    defaultHosts: boolean
    /** Exact host names besides those. */
    allowedHosts: string[]
  }
}

export type MadeEnvironment = {
  environment: Environment
  /** False: one of that name was there, and was left as it is. */
  created: boolean
  note: string
}

export type UsageWindow = {
  /** The provider's key: `five_hour`, `seven_day`, `budget_month`, … */
  key: string
  label: string
  used_percent: number
  resets_at: string | null
}

export type ExtraUsage = {
  enabled: boolean
  used_percent: number | null
  used_credits: number | null
  monthly_limit: number | null
}

/** Usage of a plan or budget, in percent of windows. */
export type PlanUsage = {
  five_hour: UsageWindow | null
  weekly: UsageWindow[]
  extra_usage: ExtraUsage | null
}

export type TokenUsageQuery = {
  /** One session's usage; left out, the provider's. */
  sessionId?: string
  /** From when, an ISO 8601 time; left out, the provider's own period. */
  since?: string
}

/** Usage in tokens and money, for a provider that counts them. */
export type TokenUsage = {
  scope: "session" | "provider"
  period_start: string | null
  input_tokens: number | null
  output_tokens: number | null
  cached_tokens: number | null
  /** Only when the provider has prices or the gateway says; never guessed. */
  cost: Money | null
  budget: {
    limit: number
    used_percent: number
    resets_at: string | null
    unit: "tokens" | "currency"
  } | null
  by_model: {
    model: string
    input_tokens: number | null
    output_tokens: number | null
    cost: Money | null
  }[]
}

export type ModelInfo = {
  id: string
  label: string
  context_tokens: number | null
  tools: boolean | null
  vision: boolean | null
  default: boolean
}

export type ModelList = { models: ModelInfo[]; note: string | null }

export type SignInStatus = {
  signed_in: boolean
  /** unavailable: the provider cannot tell now (its sign-in service is away). */
  state: "signed_in" | "signed_out" | "unavailable"
  email: string | null
  organization: string | null
  organization_id: string | null
  plan: string | null
  access_expires_at: string | null
  renewable: boolean | null
  login_pending: boolean
  login_pending_until: string | null
}

export type SignInStart = {
  url: string
  expires_at: string | null
  next: string
}

export type SignInFinish = {
  signed_in: boolean
  email: string | null
  organization: string | null
}

/** Who the provider is. */
export type ProviderIdentity = {
  /** A short machine name: claude_code_cloud, codex_cloud, self_hosted, … */
  kind: string
  /** Its name for people: "Claude Code cloud". */
  name: string
  version: string
  /**
   * For a provider that runs its own agent loop: what a session can do
   * there (its tools, MCP servers, policy). Shown, never acted on.
   */
  harness?: {
    name: string
    version: string | null
    tools: string[]
    mcp_servers: string[]
  }
}

/** What one call may carry, at most. */
export type Limits = {
  task_chars: number
  message_chars: number
  extra_repos: number
  /** Of create_environment; 0 where environments hold no repositories. */
  environment_repos: number
}

/** Why a session was not deleted. */
export const NOT_DELETED_REASONS = ["not_supported", "running"] as const

/**
 * What came of asking for a session to be deleted. `deleted: true` only
 * when it is gone at the host: `already` is whether it was before.
 */
export type Deletion =
  | { deleted: true; already: boolean }
  | {
      deleted: false
      /**
       * not_supported: the host will not delete this one. running: its turn
       * is still under way. Nothing was changed either way.
       */
      reason: (typeof NOT_DELETED_REASONS)[number]
    }

/** What came of asking for running work to be moved to the background. */
export type Backgrounded = {
  /** Whether the session acknowledged it in time. */
  acknowledged: boolean
  /** Whether anything was moved; null when the provider cannot tell. */
  moved: boolean | null
}
