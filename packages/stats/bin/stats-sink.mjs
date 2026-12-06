#!/usr/bin/env node
import { startStatsSink } from "../dist/testing.mjs"

const arg = process.argv.find((a) => a.startsWith("--port="))
const port = Number(arg?.slice(7) ?? process.env.STATS_SINK_PORT ?? 4101)
const sink = await startStatsSink({ port })
console.log(`stats-sink listening on ${sink.url}`)

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => void sink.close().then(() => process.exit(0)))
}
