import type { SessionBackend } from "../backend"
import { NotFound, Refusal } from "../errors"
import { clean, MAX_ITEM_CHARS, MAX_MESSAGE_CHARS } from "../rules"
import type {
  Compaction,
  Item,
  PendingPrompt,
  PromptResponse,
  Session,
  StartSpec,
  State,
  Waiting,
} from "../types"

/**
 * A backend in memory whose sessions do what a test says, with every
 * capability: the stand-in for a provider in the conformance suite, and
 * for any caller's tests. `harness()` gives what the suite needs to stage
 * a session's work.
 */

/** What the suite needs of a backend: the backend, and a way to stage work. */
export type Harness = {
  backend: SessionBackend
  /** Adds an idle session with nothing in it, and returns its id. */
  addSession(): string
  /** A person's message arrives, and the session starts a turn on it. */
  hear(id: string, text: string): void
  /** The session thinks, uses a tool, and writes a message. */
  work(
    id: string,
    did: { thinking: string; input: string; result: string; text: string },
  ): void
  endTurn(id: string, result: string): void
  /** The session's context is compacted, by itself. */
  compacts(id: string): void
  /** The session waits on a permission prompt for `tool`. */
  askPermission(
    id: string,
    requestId: string,
    tool: string,
    input: Record<string, unknown>,
  ): void
  /** The session waits on questions, as the question tool's input. */
  askQuestion(
    id: string,
    requestId: string,
    input: Record<string, unknown>,
  ): void
  /**
   * The host will refuse to delete this session, with `delete`. Left out:
   * the provider has no such case, and the suite does not check it.
   */
  refusesDeletion?(id: string): void
  /** The answers to prompts that reached the session, oldest first. */
  answers(): { requestId: string; response: Sent }[]
}

/** An answer as the session got it. */
export type Sent =
  | { kind: "allow"; input: Record<string, unknown> }
  | Extract<PromptResponse, { kind: "deny" }>

type Pending = { prompt: PendingPrompt; input: Record<string, unknown> }

type FakeSession = {
  id: string
  title: string
  repos: string[]
  archived: boolean
  undeletable?: true
  /** Oldest first. */
  items: Item[]
  pending?: Pending
  compacted?: Compaction
  /** The command its turn waits on, and those that run in the background. */
  foreground?: string
  background: string[]
  model: string
  /** What send got, oldest first: the message and its options. */
  sent: { message: string; priority?: string; model?: string }[]
  interrupts: number
}

export type FakeHarness = Harness & {
  refusesDeletion(id: string): void
  /** What a session was sent, oldest first, with priority and model. */
  sent(id: string): FakeSession["sent"]
  /** What start got, oldest first. */
  starts(): StartSpec[]
  /** How often a session was interrupted. */
  interrupts(id: string): number
  /** The session's turn waits on a command. */
  runs(id: string, command: string): void
  /** What it waits on, and what runs in the background. */
  running(id: string): { foreground: string | null; background: string[] }
}

export function fakeHarness(): FakeHarness {
  const sessions = new Map<string, FakeSession>()
  const sent: { requestId: string; response: Sent }[] = []
  const starts: StartSpec[] = []
  let made = 0
  let seq = 0

  function add(repos = ["kaperkunde/pcp"], title?: string, model = "m-1") {
    const id = `fake-${++made}`
    sessions.set(id, {
      id,
      title: title ?? `Session ${id}`,
      repos,
      archived: false,
      items: [],
      background: [],
      model,
      sent: [],
      interrupts: 0,
    })
    return id
  }
  function get(id: string): FakeSession {
    const session = sessions.get(id)
    if (!session) throw new NotFound("No such session.")
    return session
  }
  function view(s: FakeSession): Session {
    return {
      id: s.id,
      title: s.title,
      status: s.archived ? "archived" : "active",
      updated_at: null,
      repo: s.repos[0] ?? null,
      repos: s.repos,
    }
  }
  function note(id: string, item: Item) {
    const text = item.text && clean(item.text, MAX_ITEM_CHARS)
    get(id).items.push({ ...item, ...(text ? { text } : {}), seq: ++seq })
  }
  function state(s: FakeSession): State {
    if (s.archived) return "done"
    if (s.pending)
      return s.pending.prompt.kind === "question"
        ? "needs_answer"
        : "needs_permission"
    const last = s.items.at(-1)
    if (!last) return "unknown"
    return last.kind === "result" ? "waiting" : "working"
  }
  const waiting = (s: FakeSession): Waiting => ({
    ...(s.pending ? { prompt: s.pending.prompt } : {}),
    note: null,
  })
  function ask(
    id: string,
    requestId: string,
    kind: PendingPrompt["kind"],
    tool: string,
    input: Record<string, unknown>,
  ) {
    get(id).pending = {
      prompt: { requestId, kind, tool, description: null, handle: null },
      input,
    }
  }
  const usageOf = (s: FakeSession) => ({
    input_tokens: s.items.length * 100,
    output_tokens: s.items.length * 10,
    cost: null,
  })

  const backend: SessionBackend = {
    provider: { kind: "fake", name: "Fake", version: "1.0.0" },
    notes: { start_session: "The fake starts sessions in memory." },
    sessionId(value) {
      if (!/^fake-\d+$/.test(value))
        throw new Refusal("That is not a session id.")
      return value
    },
    async list(limit) {
      return {
        sessions: [...sessions.values()]
          .reverse()
          .slice(0, limit)
          .map((s) => ({ ...view(s), launch_id: null })),
        note: null,
      }
    },
    async get(id) {
      const s = get(id)
      return {
        session: {
          ...view(s),
          worker_status: null,
          connection_status: null,
          environment_id: null,
          environment_kind: null,
          created_at: null,
          branch: null,
          model: s.model,
          summary: null,
          summary_as_of: null,
          url: null,
          usage: usageOf(s),
        },
        waiting: waiting(s),
      }
    },
    async status(id, query) {
      const s = get(id)
      const newest = [...s.items].reverse()
      return {
        session: view(s),
        state: state(s),
        recent: newest.slice(0, query.events),
        nextCursor: null,
        messages: newest
          .filter((i) => i.kind === "assistant" && i.text)
          .slice(0, query.messages)
          .map((i) => ({
            ...(i.seq !== undefined ? { seq: i.seq } : {}),
            text: clean(i.text!, MAX_MESSAGE_CHARS),
          })),
        messagesNote: null,
        lastEventAt: null,
        compaction: { last: s.compacted ?? null, note: null },
        waiting: waiting(s),
        context: { used_tokens: s.items.length * 110, limit_tokens: 200_000 },
        usage: usageOf(s),
      }
    },
    async send(id, message, options = {}) {
      const s = get(id)
      s.sent.push({ message, ...options })
      if (options.model) s.model = options.model
      note(id, { kind: "user", text: message })
    },
    async interrupt(id) {
      get(id).interrupts++
      return true
    },
    async start(spec) {
      starts.push(spec)
      const repos = spec.repos.map((r) => r.repo)
      const id = add(repos, spec.title, spec.model)
      note(id, { kind: "user", text: spec.task })
      return {
        sessionId: id,
        url: null,
        title: spec.title,
        environmentId: spec.environmentId ?? "env_fake",
        launchId: null,
        repos,
        connectors: spec.connectors ? ["PCP"] : [],
        listed: true,
        note: null,
      }
    },
    prompts: {
      async pending(id) {
        return get(id).pending?.prompt
      },
      async input(id) {
        return get(id).pending?.input
      },
      async respond(id, prompt, response) {
        sent.push({
          requestId: prompt.requestId,
          response:
            response.kind === "answer"
              ? {
                  kind: "allow",
                  input: { ...response.input, answers: response.answers },
                }
              : response,
        })
        delete get(id).pending
      },
    },
    priority: true,
    connectors: { default: false },
    minimal: true,
    optionalRepo: true,
    archive: {
      async archive(id) {
        const s = get(id)
        const changed = !s.archived
        s.archived = true
        return changed
      },
      async unarchive(id) {
        get(id).archived = false
      },
    },
    deletion: {
      async delete(id) {
        const s = sessions.get(id)
        if (!s) return { deleted: true, already: true }
        if (["working", "needs_permission", "needs_answer"].includes(state(s)))
          return { deleted: false, reason: "running" }
        if (s.undeletable) return { deleted: false, reason: "not_supported" }
        sessions.delete(id)
        return { deleted: true, already: false }
      },
    },
    titles: {
      async set(id, title) {
        get(id).title = title
      },
    },
    sideQuestions: {
      async ask(id) {
        get(id)
        return {
          answered: true,
          answer: "Fine.",
          request_id: "fake_question_1",
          waited_seconds: 0,
          taken_up: true,
          needs_wake: false,
          note: null,
        }
      },
      async answer(id, requestId) {
        get(id)
        return {
          answered: false,
          request_id: requestId,
          waited_seconds: 0,
          taken_up: false,
          needs_wake: false,
          note: "Nothing yet.",
        }
      },
    },
    background: {
      async move(id) {
        const s = get(id)
        const moved = s.foreground !== undefined
        if (s.foreground !== undefined) s.background.push(s.foreground)
        delete s.foreground
        return { acknowledged: true, moved }
      },
    },
    compaction: {
      async compact(id) {
        get(id).compacted = { seq: ++seq, at: "2026-12-01T09:00:00Z" }
        return { command: "/compact", compacted: true }
      },
    },
    commands: {
      known: ["/model"],
      async run(id) {
        get(id)
        return { compacted: null }
      },
    },
    repos: {
      async add(id, repos) {
        const have = get(id).repos
        return {
          requested: repos.filter((r) => !have.includes(r)),
          already_attached: have,
          note: "Asked.",
        }
      },
    },
    environments: {
      repos: true,
      async list() {
        return [{ id: "env_fake", name: "Default", kind: "fake" }]
      },
      async create(spec) {
        return {
          environment: { id: "env_made", name: spec.name, kind: "fake" },
          created: true,
          note: "Made.",
        }
      },
    },
    usage: {
      async plan() {
        return {
          five_hour: {
            key: "five_hour",
            label: "5-hour block",
            used_percent: 1,
            resets_at: null,
          },
          weekly: [],
          extra_usage: null,
        }
      },
      async tokens(query) {
        const s = query.sessionId ? get(query.sessionId) : undefined
        return {
          scope: s ? "session" : "provider",
          period_start: query.since ?? null,
          input_tokens: s ? usageOf(s).input_tokens : 0,
          output_tokens: s ? usageOf(s).output_tokens : 0,
          cached_tokens: null,
          cost: null,
          budget: null,
          by_model: [],
        }
      },
    },
    models: {
      async list() {
        return {
          models: [
            {
              id: "m-1",
              label: "Model one",
              context_tokens: 200_000,
              tools: true,
              vision: null,
              default: true,
            },
            {
              id: "m-2",
              label: "Model two",
              context_tokens: null,
              tools: true,
              vision: null,
              default: false,
            },
          ],
          note: null,
        }
      },
    },
    signin: {
      async status() {
        return {
          signed_in: true,
          state: "signed_in",
          email: null,
          organization: null,
          organization_id: null,
          plan: null,
          access_expires_at: null,
          renewable: null,
          login_pending: false,
          login_pending_until: null,
        }
      },
      async start() {
        return {
          url: "https://sign-in.example/start",
          expires_at: null,
          next: "Paste the code into login_finish.",
        }
      },
      async finish() {
        return { signed_in: true, email: null, organization: null }
      },
    },
  }

  return {
    backend,
    addSession: () => add(),
    hear: (id, text) => note(id, { kind: "user", text }),
    work: (id, did) => note(id, { kind: "assistant", text: did.text }),
    endTurn: (id, result) =>
      note(id, { kind: "result", outcome: "success", text: result }),
    compacts(id) {
      get(id).compacted = { seq: ++seq, at: "2026-12-01T09:00:00Z" }
    },
    askPermission: (id, requestId, tool, input) =>
      ask(id, requestId, "permission", tool, input),
    askQuestion: (id, requestId, input) =>
      ask(id, requestId, "question", "AskUserQuestion", input),
    refusesDeletion(id) {
      get(id).undeletable = true
    },
    answers: () => sent,
    sent: (id) => get(id).sent,
    starts: () => starts,
    interrupts: (id) => get(id).interrupts,
    runs(id, command) {
      get(id).foreground = command
    },
    running(id) {
      const { foreground, background } = get(id)
      return { foreground: foreground ?? null, background }
    },
  }
}
