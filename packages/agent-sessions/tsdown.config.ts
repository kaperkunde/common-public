import { defineConfig } from "tsdown"

export default defineConfig({
  entry: [
    "src/index.ts",
    "src/mcp.ts",
    "src/http.ts",
    "src/acp.ts",
    "src/conformance.ts",
  ],
  format: "esm",
  dts: true,
  clean: true,
})
