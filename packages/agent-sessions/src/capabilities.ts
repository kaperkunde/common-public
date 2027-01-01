import type { SessionBackend } from "./backend"
import { MAX_ENVIRONMENT_REPOS } from "./environment"
import type { Limits, ProviderIdentity } from "./types"

/**
 * The protocol in one table: every operation, the MCP tool that serves it,
 * the ACP method (or the extension's own) it is, the HTTP route of
 * openapi.yaml, its tier, and the capability it needs (none: core). The
 * spec (docs/agent-sessions.md), the OpenAPI document and the tests are
 * all checked against this table.
 */

/** "agent-sessions/<n>": bumped only for a breaking change. */
export const PROTOCOL_VERSION = 0
export const PROTOCOL = `agent-sessions/${PROTOCOL_VERSION}` as const

/** The ACP major version the extension is written against. */
export const ACP_PROTOCOL_VERSION = 1

/**
 * The extension's namespace, by ACP's rule (reverse DNS of a domain the
 * implementer controls): `_meta` keys are `gg.pcp/<name>`, methods
 * `_gg.pcp/<name>`.
 */
export const NAMESPACE = "gg.pcp"
/** The `_meta` key of the capability object, and of extension data. */
export const META_KEY = `${NAMESPACE}/agent_sessions` as const
/** Where an error's code goes: `_meta` of an MCP result, `data` of ACP's. */
export const ERROR_KEY = `${NAMESPACE}/error` as const

/** An extension method's full name. */
export const ext = (name: string) => `_${NAMESPACE}/${name}`

export const CAPABILITIES = [
  "prompts",
  "questions",
  "btw",
  "compact",
  "compact.instructions",
  "commands",
  "repos.add",
  "environments",
  "environments.create",
  "usage.plan",
  "usage.tokens",
  "archive",
  "delete",
  "rename",
  "models",
  "signin",
  "priority",
  "connectors",
  "minimal",
  "optional_repo",
  "background",
] as const
export type Capability = (typeof CAPABILITIES)[number]

/** What each capability means, for the spec and provider_info's readers. */
export const CAPABILITY_MEANING: Record<Capability, string> = {
  prompts:
    "Permission prompts are shown (pending_permission) and answered (answer_permission).",
  questions:
    "Questions to the owner are shown (pending_question, state needs_answer) and answered (answer_question).",
  btw: "Side questions answered from the session's context, nothing added to its conversation (ask_session, get_answer).",
  compact:
    "The session's context can be compacted on request (compact_session).",
  "compact.instructions":
    "A compaction takes instructions on what to keep (compact_session instructions).",
  commands: "Slash commands run in the session (run_command).",
  "repos.add":
    "Repositories can be attached to a running session (add_session_repos).",
  environments:
    "Environments to start sessions in are listed (list_environments).",
  "environments.create": "Environments can be made (create_environment).",
  "usage.plan": "Plan or budget usage in percent of windows (plan_usage).",
  "usage.tokens": "Usage in tokens and money (token_usage).",
  archive:
    "Sessions are archived and brought back (archive_session, unarchive_session).",
  delete: "Sessions can be deleted for good (delete_session).",
  rename: "Sessions can be renamed (rename_session).",
  models:
    "Models are listed (list_models), and chosen at start or for the next turn.",
  signin:
    "The owner signs the provider in from PCP's page (login_status, login_start, login_finish).",
  priority:
    "A message can say when a busy session takes it (send_message priority: later queues it, next steers the current turn, now interrupts and goes on with it).",
  connectors:
    "A session can be given the owner's connectors, such as PCP (start_session connectors).",
  minimal:
    "A session can be started with only the built-in tools for code, shell and Git (start_session minimal); the start's note says what could not be left out.",
  optional_repo:
    "A session can start without a repository (start_session without repo).",
  background:
    "The work a session waits on can be moved to the background, where it goes on, so that a waiting message is taken up sooner (background_work).",
}

export type Tier = "read" | "write" | "destructive"

export type Operation = {
  /** The MCP tool's name. */
  tool: string
  tier: Tier
  /** Null: core, every provider serves it. */
  capability: Capability | null
  /** The ACP method it is: ACP's own, or the extension's `_gg.pcp/…`. */
  acp: string
  /** How the operation rides on that method, when it is not plain. */
  acpNote?: string
  /** The HTTP route: method and path of openapi.yaml. */
  http: { method: "get" | "post" | "patch" | "delete"; path: string }
}

export const OPERATIONS = [
  {
    tool: "provider_info",
    tier: "read",
    capability: null,
    acp: "initialize",
    acpNote: `agentInfo, and agentCapabilities._meta["${META_KEY}"]`,
    http: { method: "get", path: "/provider" },
  },
  {
    tool: "list_sessions",
    tier: "read",
    capability: null,
    acp: "session/list",
    acpNote: `limit and include_archived in _meta["${META_KEY}"]; each entry's fields in its _meta`,
    http: { method: "get", path: "/sessions" },
  },
  {
    tool: "get_session",
    tier: "read",
    capability: null,
    acp: ext("sessions/get"),
    http: { method: "get", path: "/sessions/{session_id}" },
  },
  {
    tool: "session_status",
    tier: "read",
    capability: null,
    acp: ext("sessions/status"),
    acpNote: "live: session/update notifications while a prompt turn runs",
    http: { method: "get", path: "/sessions/{session_id}/status" },
  },
  {
    tool: "start_session",
    tier: "write",
    capability: null,
    acp: "session/new",
    acpNote: `then session/prompt with the task; repo, branch, extra_repos, title, environment_id, connectors, minimal, model in _meta["${META_KEY}"] of session/new`,
    http: { method: "post", path: "/sessions" },
  },
  {
    tool: "send_message",
    tier: "write",
    capability: null,
    acp: "session/prompt",
    acpNote: `priority and model in _meta["${META_KEY}"]; interrupt_first is session/cancel first`,
    http: { method: "post", path: "/sessions/{session_id}/messages" },
  },
  {
    tool: "interrupt_session",
    tier: "write",
    capability: null,
    acp: "session/cancel",
    http: { method: "post", path: "/sessions/{session_id}/interrupt" },
  },
  {
    tool: "background_work",
    tier: "write",
    capability: "background",
    acp: ext("sessions/background"),
    acpNote:
      "ACP has no such method; what then runs is the background work of its v2 Background Work RFD",
    http: { method: "post", path: "/sessions/{session_id}/background" },
  },
  {
    tool: "answer_permission",
    tier: "write",
    capability: "prompts",
    acp: ext("sessions/answer_permission"),
    acpNote:
      "inside a prompt turn the ACP door asks the client with session/request_permission instead (allow_once or reject_once, never an always)",
    http: {
      method: "post",
      path: "/sessions/{session_id}/permissions/{request_id}",
    },
  },
  {
    tool: "answer_question",
    tier: "write",
    capability: "questions",
    acp: ext("sessions/answer_question"),
    acpNote: "elicitation/create (form) inside a prompt turn is planned",
    http: {
      method: "post",
      path: "/sessions/{session_id}/questions/{request_id}",
    },
  },
  {
    tool: "ask_session",
    tier: "read",
    capability: "btw",
    acp: ext("sessions/ask"),
    http: { method: "post", path: "/sessions/{session_id}/side-questions" },
  },
  {
    tool: "get_answer",
    tier: "read",
    capability: "btw",
    acp: ext("sessions/side_answer"),
    http: {
      method: "get",
      path: "/sessions/{session_id}/side-questions/{request_id}",
    },
  },
  {
    tool: "compact_session",
    tier: "write",
    capability: "compact",
    acp: ext("sessions/compact"),
    acpNote: "the compaction itself is reported as ACP's compaction_update",
    http: { method: "post", path: "/sessions/{session_id}/compact" },
  },
  {
    tool: "run_command",
    tier: "destructive",
    capability: "commands",
    acp: "session/prompt",
    acpNote:
      "the command as the prompt's text, as ACP's slash commands are; known ones in available_commands_update",
    http: { method: "post", path: "/sessions/{session_id}/commands" },
  },
  {
    tool: "add_session_repos",
    tier: "write",
    capability: "repos.add",
    acp: ext("sessions/add_repos"),
    http: { method: "post", path: "/sessions/{session_id}/repos" },
  },
  {
    tool: "list_environments",
    tier: "read",
    capability: "environments",
    acp: ext("environments/list"),
    http: { method: "get", path: "/environments" },
  },
  {
    tool: "create_environment",
    tier: "write",
    capability: "environments.create",
    acp: ext("environments/create"),
    http: { method: "post", path: "/environments" },
  },
  {
    tool: "plan_usage",
    tier: "read",
    capability: "usage.plan",
    acp: ext("usage/plan"),
    http: { method: "get", path: "/usage/plan" },
  },
  {
    tool: "token_usage",
    tier: "read",
    capability: "usage.tokens",
    acp: ext("usage/tokens"),
    acpNote: "a session's live figure is also ACP's usage_update",
    http: { method: "get", path: "/usage/tokens" },
  },
  {
    tool: "archive_session",
    tier: "write",
    capability: "archive",
    acp: ext("sessions/archive"),
    acpNote: "session/archive once ACP's archive RFD is stable",
    http: { method: "post", path: "/sessions/{session_id}/archive" },
  },
  {
    tool: "unarchive_session",
    tier: "write",
    capability: "archive",
    acp: ext("sessions/unarchive"),
    acpNote: "session/unarchive once ACP's archive RFD is stable",
    http: { method: "post", path: "/sessions/{session_id}/unarchive" },
  },
  {
    tool: "delete_session",
    tier: "destructive",
    capability: "delete",
    acp: ext("sessions/delete"),
    acpNote:
      "ACP's own session/delete has an empty answer, which cannot say that a session was not deleted, or why",
    http: { method: "delete", path: "/sessions/{session_id}" },
  },
  {
    tool: "rename_session",
    tier: "write",
    capability: "rename",
    acp: "session/set_title",
    http: { method: "patch", path: "/sessions/{session_id}" },
  },
  {
    tool: "list_models",
    tier: "read",
    capability: "models",
    acp: ext("models/list"),
    acpNote: "a session's model is also its config option of category model",
    http: { method: "get", path: "/models" },
  },
  {
    tool: "login_status",
    tier: "read",
    capability: "signin",
    acp: ext("auth/status"),
    http: { method: "get", path: "/auth/status" },
  },
  {
    tool: "login_start",
    tier: "write",
    capability: "signin",
    acp: ext("auth/start"),
    http: { method: "post", path: "/auth/start" },
  },
  {
    tool: "login_finish",
    tier: "write",
    capability: "signin",
    acp: ext("auth/finish"),
    http: { method: "post", path: "/auth/finish" },
  },
] as const satisfies readonly Operation[]

export type ToolName = (typeof OPERATIONS)[number]["tool"]

/**
 * The most a call may carry unless the provider says otherwise. 64,000
 * characters are at most 192,000 bytes of UTF-8, so a call still fits a
 * request body of 200,000 bytes, the smallest a known provider takes. A
 * provider that hands the text on some narrower way (one command line argument
 * is at most 128 KiB on Linux) sets its own `limits`.
 */
export const DEFAULT_LIMITS: Limits = {
  task_chars: 64_000,
  message_chars: 64_000,
  extra_repos: 10,
  environment_repos: 0,
}

export function limitsOf(
  backend: Pick<SessionBackend, "limits" | "environments">,
): Limits {
  return {
    ...DEFAULT_LIMITS,
    ...backend.limits,
    // Read from the member that opens the argument, so the two agree.
    environment_repos: backend.environments?.repos ? MAX_ENVIRONMENT_REPOS : 0,
  }
}

/** The capabilities a backend has, in CAPABILITIES' order. */
export function capabilitiesOf(backend: SessionBackend): Capability[] {
  const kinds = backend.prompts?.kinds ?? ["permission", "question"]
  const has: Record<Capability, boolean> = {
    prompts: !!backend.prompts && kinds.includes("permission"),
    questions: !!backend.prompts && kinds.includes("question"),
    btw: !!backend.sideQuestions,
    compact: !!backend.compaction,
    "compact.instructions":
      !!backend.compaction && backend.compaction.instructions !== false,
    commands: !!backend.commands,
    "repos.add": !!backend.repos,
    environments: !!backend.environments,
    "environments.create": !!backend.environments?.create,
    "usage.plan": !!backend.usage?.plan,
    "usage.tokens": !!backend.usage?.tokens,
    archive: !!backend.archive,
    delete: !!backend.deletion,
    rename: !!backend.titles,
    models: !!backend.models,
    signin: !!backend.signin,
    priority: !!backend.priority,
    connectors: !!backend.connectors,
    minimal: !!backend.minimal,
    optional_repo: !!backend.optionalRepo,
    background: !!backend.background,
  }
  return CAPABILITIES.filter((c) => has[c])
}

/** The operations a set of capabilities serves, in OPERATIONS' order. */
export function operationsFor(
  capabilities: readonly Capability[],
): Operation[] {
  return OPERATIONS.filter(
    (op) => op.capability === null || capabilities.includes(op.capability),
  )
}

/** What provider_info answers, and what ACP's initialize advertises. */
export type ProviderInfo = {
  protocol: typeof PROTOCOL
  provider: string
  name: string
  version: string
  capabilities: Capability[]
  limits: Limits
  /** The slash commands it knows, with `commands`; null without. */
  commands: string[] | null
  harness: ProviderIdentity["harness"] | null
}

export function providerInfo(backend: SessionBackend): ProviderInfo {
  return {
    protocol: PROTOCOL,
    provider: backend.provider.kind,
    name: backend.provider.name,
    version: backend.provider.version,
    capabilities: capabilitiesOf(backend),
    limits: limitsOf(backend),
    commands: backend.commands ? [...backend.commands.known] : null,
    harness: backend.provider.harness ?? null,
  }
}
