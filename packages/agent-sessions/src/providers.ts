import type { Capability } from "./capabilities"

/**
 * The providers this protocol has, each with the capabilities it serves.
 * The spec's differences table is made from this list
 * (scripts/provider-table.ts), and a provider's own test checks its
 * backend against its entry (conformance's describeProfile), so the table
 * stays what the providers do.
 */
export type ProviderProfile = {
  kind: string
  name: string
  /** live: released and checked against this entry; planned: being built. */
  status: "live" | "planned"
  /** Where it is built. */
  source: string
  capabilities: readonly Capability[]
  /** What it does differently from the spec's core, in a few words. */
  gaps: readonly string[]
}

export const PROVIDERS: readonly ProviderProfile[] = [
  {
    kind: "claude_code_cloud",
    name: "Claude Code cloud",
    status: "live",
    source: "not published",
    capabilities: [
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
      "archive",
      "rename",
      "signin",
      "priority",
      "connectors",
      "background",
    ],
    gaps: [
      "no model choice (model is read-only; /model through run_command)",
      "usage in plan percent, never tokens",
      "background_work moves commands and subagents, never a waiting MCP call; moved is true or null",
    ],
  },
  {
    kind: "codex_cloud",
    name: "Codex cloud",
    status: "planned",
    source: "kaperkunde/openai-sessions-mcp",
    capabilities: [
      "environments",
      "environments.create",
      "usage.plan",
      "rename",
      "signin",
      "optional_repo",
    ],
    gaps: [
      "interrupt_session answers acknowledged: false (Codex cloud cannot cancel)",
      "no background_work: Codex cloud takes nothing from outside while it runs",
      "native prompts end the turn: state needs_answer for a question, else needs_permission, with a note and nothing to answer",
      "a saved environment brings its own repositories (create_environment takes repos): a start in it names one of them, or none when it has none",
      "one repository per session (extra_repos limit 0) and no connectors",
      "sign-in is the Codex CLI's own: the code is the address the browser ends on",
    ],
  },
  {
    kind: "self_hosted",
    name: "Self-hosted (opencode)",
    status: "planned",
    source:
      "kaperkunde/opencode-sessions-mcp (opencode serve, anomalyco/opencode)",
    capabilities: [
      "prompts",
      "questions",
      "btw",
      "compact",
      "commands",
      "environments",
      "environments.create",
      "usage.tokens",
      "archive",
      "delete",
      "rename",
      "models",
      "priority",
      "optional_repo",
      "background",
    ],
    gaps: [
      "no sign-in: the gateway's key is a secret PCP hands the service",
      "no plan usage; a configured budget shows as token_usage's budget",
      "no repos.add (a running session adds repositories itself, with a tool of its own) and no connectors",
      "compact takes no instructions",
      "background_work cannot tell whether anything was moved (moved: null)",
      "start_session is emulated (clone, worktree, setup script); environments are workspace templates, made with create_environment without network rules",
    ],
  },
]
