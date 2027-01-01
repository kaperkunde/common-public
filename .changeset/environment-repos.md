---
"@kaperkunde/agent-sessions": minor
---

`create_environment` takes an optional `repos`: the GitHub repositories
(`owner/name`, at most 10) that the environment holds, over MCP, HTTP and ACP. A
backend opts in with the new optional member `environments.repos: true`, and its
`create` then gets them as `repos` in `EnvironmentSpec`, left out when none was
asked for. Without the member the argument takes only an empty list, and nothing
else changes.

The Codex cloud entry in `PROVIDERS` has `environments.create`. That provider's
`describeProfile` passes with this version once its backend has
`environments.create`, so take the two together.
