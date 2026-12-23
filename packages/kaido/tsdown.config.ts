import { defineConfig } from "tsdown"

// The React entry keeps its "use client" directive; the others never import React.
export default defineConfig({
  entry: [
    "src/index.ts",
    "src/route.ts",
    "src/react.tsx",
    "src/mcp.ts",
    "src/ai.ts",
    "src/testing.ts",
  ],
  format: "esm",
  dts: true,
  clean: true,
  checks: { moduleLevelDirective: false },
})
