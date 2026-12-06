import { defineConfig } from "tsdown"

// The client and React entries keep their "use client" directive; the others
// never import React.
export default defineConfig({
  entry: {
    index: "src/index.ts",
    server: "src/server/index.ts",
    client: "src/client/index.tsx",
    react: "src/react/index.tsx",
    clickhouse: "src/clickhouse/index.ts",
    ghost: "src/ghost/index.ts",
    testing: "src/testing/index.ts",
  },
  format: "esm",
  dts: true,
  clean: true,
  checks: { moduleLevelDirective: false },
})
