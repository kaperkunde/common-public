import type {
  Backgrounded,
  Deletion,
  Environment,
  EnvironmentSpec,
  Limits,
  ListedSession,
  MadeEnvironment,
  ModelList,
  PendingPrompt,
  PlanUsage,
  PromptKind,
  PromptResponse,
  ProviderIdentity,
  SendOptions,
  SessionDetail,
  SessionStatus,
  SideAnswer,
  SignInFinish,
  SignInStart,
  SignInStatus,
  Started,
  StartSpec,
  StatusQuery,
  TokenUsage,
  TokenUsageQuery,
  Waiting,
} from "./types"
import type { ToolName } from "./capabilities"

/**
 * Where the sessions are: one provider (Claude Code cloud, Codex cloud, a
 * self-hosted harness, any ACP agent through an adapter). Every door (the
 * MCP tools, the HTTP API, the ACP adapter) reaches the sessions only
 * through this.
 *
 * A backend throws the errors of errors.ts for what the caller can act
 * on. What it answers is already picked and cut as rules.ts has it: never
 * thinking, tool inputs or tool results, but for the input of a prompt,
 * which only `prompts.input` gives and which is shown through rules.ts's
 * views.
 *
 * The required members are the core every provider serves. An optional
 * member is a capability (capabilities.ts): a backend without it has no
 * such tool, route or method, and its arguments are not offered.
 */
export interface SessionBackend {
  /** Who it is, for provider_info and ACP's agentInfo. */
  readonly provider: ProviderIdentity
  /** What one call may carry, where it differs from DEFAULT_LIMITS. */
  readonly limits?: Partial<Omit<Limits, "environment_repos">>
  /** An omitted branch is the repository's provider-resolved default, not literal main. */
  readonly providerDefaultBranch?: true
  /**
   * Sentences of its own, appended to a tool's description: where its
   * sessions are shown, what a start does there. Never instructions that
   * change what the tool does.
   */
  readonly notes?: Partial<Record<ToolName, string>>

  /** The session id in what a caller gives; a Refusal when there is none. */
  sessionId(value: string): string
  /**
   * The newest `limit` sessions, archived ones too, and any it must look
   * up besides, newest first; `note` says what may be missing.
   */
  list(
    limit: number,
  ): Promise<{ sessions: ListedSession[]; note: string | null }>
  get(id: string): Promise<{ session: SessionDetail; waiting: Waiting }>
  status(id: string, query: StatusQuery): Promise<SessionStatus>
  /**
   * Puts a message in, as if the owner typed it. `options` holds only what
   * the backend's capabilities allow (priority, model).
   */
  send(id: string, message: string, options?: SendOptions): Promise<void>
  /** Stops the current turn; whether the session acknowledged it. */
  interrupt(id: string): Promise<boolean>
  /**
   * What it throws once a session may exist is marked (errors.ts
   * markStarted); anything unmarked says that nothing was started. It is
   * never retried, by the backend or the doors.
   */
  start(spec: StartSpec): Promise<Started>

  /** `prompts` (and `questions`): the prompts a session waits on, answered. */
  prompts?: PromptsCapability
  /** `priority`: send takes `priority` (now, next, later). */
  priority?: true
  /** `connectors`: start takes `connectors`; `default` is when it is left out. */
  connectors?: { default: boolean }
  /**
   * `minimal`: start takes `minimal` (StartSpec says what it leaves out).
   * What the provider cannot leave out, it says in the start's `note`.
   */
  minimal?: true
  /**
   * `optional_repo`: start_session may leave `repo` out, and start then gets
   * an empty `repos`. What a provider cannot start that way (an environment
   * that needs a repository, say) it refuses itself.
   */
  optionalRepo?: true
  /**
   * `background`: moves what the session waits on (commands, subagents) to
   * the background. It keeps running, and the turn goes on; nothing is ever
   * stopped for it. With nothing to move it changes nothing.
   */
  background?: { move(id: string): Promise<Backgrounded> }
  /** `archive`. */
  archive?: {
    /** Archives it: true, or false when it already was. */
    archive(id: string): Promise<boolean>
    unarchive(id: string): Promise<void>
  }
  /**
   * `delete`: removes a session at the host, for good. It answers
   * `deleted: true` only when the host no longer has the session: archiving
   * it, or forgetting a record of one's own, is not that. A session the host
   * does not have answers `already: true`, never NotFound, so that a second
   * call is no error. One that is still at work (state working,
   * needs_permission or needs_answer) is left as it is and answers
   * `running`. Any other failure is thrown. Only a provider that can delete
   * has this; `not_supported` is for a session its host refuses to delete.
   */
  deletion?: { delete(id: string): Promise<Deletion> }
  /** `rename`. */
  titles?: { set(id: string, title: string): Promise<void> }
  /** `btw`: a question answered from the session's context, beside its work. */
  sideQuestions?: {
    ask(id: string, question: string, waitMs: number): Promise<SideAnswer>
    answer(id: string, requestId: string, waitMs: number): Promise<SideAnswer>
  }
  /** `compact`. */
  compaction?: {
    /** Whether compact takes instructions (`compact.instructions`); true unless false. */
    instructions?: boolean
    compact(
      id: string,
      instructions: string,
    ): Promise<{ command: string; compacted: boolean }>
  }
  /** `commands`: slash commands, the ones it knows, and running one. */
  commands?: {
    known: readonly string[]
    run(id: string, command: string): Promise<{ compacted: boolean | null }>
  }
  /** `repos.add`. */
  repos?: {
    add(
      id: string,
      repos: string[],
    ): Promise<{
      requested: string[]
      already_attached: string[]
      note: string
    }>
  }
  /** `environments` (and `environments.create`). */
  environments?: {
    list(limit: number): Promise<Environment[]>
    /** Makes one, or gives the one of that name as it is; never changes one. */
    create?(spec: EnvironmentSpec): Promise<MadeEnvironment>
    /**
     * create_environment takes `repos`, the repositories the environment
     * holds: for a provider whose saved environments bring their own. Without
     * it the argument takes only the empty list. provider_info says it as
     * `limits.environment_repos`.
     */
    repos?: true
  }
  /** `usage.plan` and `usage.tokens`. */
  usage?: {
    plan?(): Promise<PlanUsage>
    tokens?(query: TokenUsageQuery): Promise<TokenUsage>
  }
  /** `models`: list them; start and send then take `model`. */
  models?: { list(): Promise<ModelList> }
  /** `signin`: the owner's sign-in, driven from PCP's page. */
  signin?: {
    status(): Promise<SignInStatus>
    start(): Promise<SignInStart>
    finish(code: string): Promise<SignInFinish>
  }
}

/** The prompts a session waits on, and answering them. */
export type PromptsCapability = {
  /** The kinds it can show and answer; both when left out. */
  kinds?: readonly PromptKind[]
  /** The prompt the session waits on now, if one can be read. */
  pending(id: string): Promise<PendingPrompt | undefined>
  /** The tool input of a prompt, if it can be read. */
  input(
    id: string,
    prompt: PendingPrompt,
  ): Promise<Record<string, unknown> | undefined>
  /** Sends the answer. Whether it may be is the caller's rule (answer.ts). */
  respond(
    id: string,
    prompt: PendingPrompt,
    response: PromptResponse,
  ): Promise<void>
}
