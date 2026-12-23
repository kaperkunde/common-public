import { cimd, createCimdClientDiscovery } from "@better-auth/cimd"

type CimdOptions = Parameters<typeof cimd>[0]
type ClientDiscovery = ReturnType<typeof createCimdClientDiscovery>

/** Origins of stored clients that keep a cache and a fetch budget at a time. */
const MAX_STORED_ORIGINS = 256
/** Documents kept for one such origin; 30 a minute can be fetched from it. */
const MAX_DOCUMENTS_PER_ORIGIN = 50
/** How long after its last check a stored client is used without a new one. */
const UNCHECKED_USE_MS = 60 * 60 * 1000

/** What the stored clients of one origin share. */
type StoredOrigin = {
  discovery: ClientDiscovery
  /** Clients whose last re-check failed on the document or its host. */
  failed: Set<string>
}

/** This server was too busy to fetch, which says nothing about the document. */
const isCapacityRefusal = (error: unknown) =>
  (error as { status?: unknown } | null)?.status === "TOO_MANY_REQUESTS"

/**
 * Lookups run on a few threads the whole process shares, so one that did not
 * finish in time may only have waited behind others. Better Auth reports that
 * as an invalid client; this makes it the capacity refusal it can be.
 */
const withQueuedLookupsAsCapacity =
  (
    fetchResource: CimdOptions["fetchClientMetadataResource"],
  ): CimdOptions["fetchClientMetadataResource"] =>
  async (...request) => {
    try {
      return await fetchResource(...request)
    } catch (error) {
      if (
        (error as { code?: unknown } | null)?.code !==
        "ERR_CIMD_DNS_LOOKUP_ABORTED"
      )
        throw error
      throw Object.assign(
        new Error("metadata DNS lookup did not finish", { cause: error }),
        { code: "ERR_CIMD_DNS_LOOKUP_LIMIT" },
      )
    }
  }

const checkedRecently = (updatedAt: Date | string | number | undefined) =>
  updatedAt !== undefined &&
  Date.now() - new Date(updatedAt).getTime() < UNCHECKED_USE_MS

/**
 * Better Auth's client discovery by metadata document, with the fetch budget
 * split. `/oauth2/authorize` fetches the document of any URL an anonymous
 * caller names, and the plugin counts all those fetches in one budget: a flood
 * of made-up client ids uses it up, and then a client members rely on can not
 * be re-checked and is refused.
 *
 * Here only clients that are not stored yet share that budget. A stored client
 * is re-checked on its origin's own budget, so neither made-up client ids nor
 * clients an attacker registered elsewhere can use it up.
 *
 * DNS lookups can not be split: the fetch transport allows 16 at a time and
 * they share the process's threads, so client ids whose DNS hangs hold up
 * every re-check. A stored client that can not be re-checked for want of
 * capacity is therefore used as it is until an hour after its last check. The
 * cost: during such a flood a changed or withdrawn document can stay in use
 * that long. A document already found gone or invalid is not used again until
 * a re-check succeeds.
 *
 * Origins past MAX_STORED_ORIGINS lose their cache, oldest use first, which
 * costs one more fetch and never a refusal.
 */
export function splitBudgetDiscovery(options: CimdOptions): ClientDiscovery {
  const unknownClients = createCimdClientDiscovery(options)
  const storedOrigins = new Map<string, StoredOrigin>()

  const originOf = (clientId: string): StoredOrigin => {
    const { origin } = new URL(clientId)
    const stored = storedOrigins.get(origin) ?? {
      discovery: createCimdClientDiscovery({
        ...options,
        fetchClientMetadataResource: withQueuedLookupsAsCapacity(
          options.fetchClientMetadataResource,
        ),
        maxCacheEntries: MAX_DOCUMENTS_PER_ORIGIN,
      }),
      failed: new Set<string>(),
    }
    storedOrigins.delete(origin)
    storedOrigins.set(origin, stored)
    dropOldest(storedOrigins, MAX_STORED_ORIGINS)
    return stored
  }

  return {
    ...unknownClients,
    async resolve(ctx, clientId, existing) {
      if (!existing) return unknownClients.resolve(ctx, clientId, existing)
      const { discovery, failed } = originOf(clientId)
      try {
        const client = await discovery.resolve(ctx, clientId, existing)
        failed.delete(clientId)
        return client
      } catch (error) {
        if (!isCapacityRefusal(error)) {
          failed.add(clientId)
          dropOldest(failed, MAX_DOCUMENTS_PER_ORIGIN)
        } else if (
          !failed.has(clientId) &&
          checkedRecently(existing.updatedAt)
        ) {
          ctx.context.logger.warn(
            `Using the stored client ${clientId}: no capacity to re-check its metadata document`,
          )
          return existing
        }
        throw error
      }
    },
  }
}

/** Keeps a map or set within its bound, dropping what was added first. */
function dropOldest(
  entries: Map<string, unknown> | Set<string>,
  bound: number,
) {
  for (const key of entries.keys()) {
    if (entries.size <= bound) return
    entries.delete(key)
  }
}

/**
 * The cimd plugin without its own discovery: `mcp` is given
 * {@link splitBudgetDiscovery} instead, and two under one id are refused.
 */
export function cimdWithoutDiscovery(
  options: CimdOptions,
): ReturnType<typeof cimd> {
  return { ...cimd(options), init() {} }
}
