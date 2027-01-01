import { CAPABILITIES, OPERATIONS, type Capability } from "../capabilities"
import { PROVIDERS, type ProviderProfile } from "../providers"

/**
 * The spec's provider differences table, made from PROVIDERS: one row per
 * capability, one column per provider, and the gaps under it. The spec
 * keeps it between TABLE_START and TABLE_END (a test checks it is current;
 * `pnpm spec` writes it).
 */

export const TABLE_START = "<!-- provider-table:start (made by `pnpm spec`) -->"
export const TABLE_END = "<!-- provider-table:end -->"

function toolsOf(capability: Capability): string {
  return OPERATIONS.filter((o) => o.capability === capability)
    .map((o) => `\`${o.tool}\``)
    .join(", ")
}

const ARGUMENTS: Partial<Record<Capability, string>> = {
  "compact.instructions": "`compact_session.instructions`",
  priority: "`send_message.priority`",
  connectors: "`start_session.connectors`",
  minimal: "`start_session.minimal`",
  optional_repo: "`start_session` without `repo`",
  models: "`model` on start and send",
}

export function providerTable(
  providers: readonly ProviderProfile[] = PROVIDERS,
): string {
  const head = [
    "| Capability | Brings |",
    ...providers.map(
      (p) => ` ${p.name}${p.status === "planned" ? " (planned)" : ""} |`,
    ),
  ].join("")
  const rule = `|---|---|${providers.map(() => ":-:|").join("")}`
  const rows = CAPABILITIES.map((c) => {
    const brings = [toolsOf(c), ARGUMENTS[c]].filter(Boolean).join("; ")
    const marks = providers
      .map((p) => (p.capabilities.includes(c) ? " ✓ |" : " – |"))
      .join("")
    return `| \`${c}\` | ${brings} |${marks}`
  })
  const gaps = providers.map(
    (p) =>
      `- **${p.name}** (\`${p.kind}\`, ${p.source}): ${p.gaps.join("; ")}.`,
  )
  return [head, rule, ...rows, "", ...gaps].join("\n")
}

/** The spec's text with its table made again. */
export function withTable(doc: string, table = providerTable()): string {
  const start = doc.indexOf(TABLE_START)
  const end = doc.indexOf(TABLE_END)
  if (start < 0 || end < start)
    throw new Error("The spec has no table markers.")
  return `${doc.slice(0, start + TABLE_START.length)}\n\n${table}\n\n${doc.slice(end)}`
}

export const OPERATIONS_START =
  "<!-- operations-table:start (made by `pnpm spec`) -->"
export const OPERATIONS_END = "<!-- operations-table:end -->"

/** The spec's operations table, made from OPERATIONS. */
export function operationsTable(): string {
  const rows = OPERATIONS.map((o) => {
    const note = "acpNote" in o && o.acpNote ? `: ${o.acpNote}` : ""
    return `| \`${o.tool}\` | ${o.tier} | ${o.capability ? `\`${o.capability}\`` : "core"} | \`${o.acp}\`${note} | \`${o.http.method.toUpperCase()} ${o.http.path}\` |`
  })
  return [
    "| MCP tool | Tier | Needs | ACP method | HTTP |",
    "|---|---|---|---|---|",
    ...rows,
  ].join("\n")
}

/** The spec's text with both tables made again. */
export function withTables(doc: string): string {
  const start = doc.indexOf(OPERATIONS_START)
  const end = doc.indexOf(OPERATIONS_END)
  if (start < 0 || end < start)
    throw new Error("The spec has no operations table markers.")
  const ops = `${doc.slice(0, start + OPERATIONS_START.length)}\n\n${operationsTable()}\n\n${doc.slice(end)}`
  return withTable(ops)
}
