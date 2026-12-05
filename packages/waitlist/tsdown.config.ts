import { defineConfig } from "tsdown"

// The React entry keeps its "use client" directive; the others never import React.
export default defineConfig({
  entry: ["src/index.ts", "src/emails.ts", "src/server.ts", "src/react.tsx"],
  format: "esm",
  dts: true,
  clean: true,
  checks: { moduleLevelDirective: false },
})
