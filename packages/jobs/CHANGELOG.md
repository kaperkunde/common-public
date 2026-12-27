# @kaperkunde/jobs

## 0.1.1

### Patch Changes

- a5ae11f: `engines.node` is `>=24`: the oldest Node the packages run on, not the one they are developed with.

## 0.1.0

### Minor Changes

- 97a558f: New package: a job queue (one pending row per scope, upsert enqueue, lease claim and heartbeat, reclaim, sweep) shipped as a `kk-hasura` migration template, plus `createJobs`, GraphQL and SQL transports and `createJobRunner` with an abort signal per pass.
