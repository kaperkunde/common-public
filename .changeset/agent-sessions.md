---
"@kaperkunde/agent-sessions": minor
---

New package: the Agent Sessions protocol v0, an extension of ACP under the
`gg.pcp` namespace for driving coding-agent sessions of any provider (Claude
Code cloud, Codex cloud, self-hosted). It holds the spec
(`docs/agent-sessions.md`), the HTTP API (`openapi.yaml`), the types and zod
schemas, the `SessionBackend` seam with a member per capability, three
doors (`./mcp` `createSessionsMcpServer`, `./http` `createHttpHandler`,
`./acp` `serveAcpStdio`) and the conformance suite (`./conformance`).

A new package: publishing it needs `pnpm release:new @kaperkunde/agent-sessions`
first (npm's trusted publishing for a new name).
