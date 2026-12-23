import { cimd, createCimdClientDiscovery } from "@better-auth/cimd"

type CimdOptions = Parameters<typeof cimd>[0]
type ClientDiscovery = ReturnType<typeof createCimdClientDiscovery>

/** Origins of stored clients that keep a cache and a fetch budget at a time. */
const MAX_STORED_ORIGINS = 256
/** Documents kept for one such origin; 30 a minute can be fetched from it. */
const MAX_DOCUMENTS_PER_ORIGIN = 50

/**
 * Better Auth's client discovery by metadata document, with the fetch budget
 * split. `/oauth2/authorize` fetches the document of any URL an anonymous
 * caller names, and the plugin counts all those fetches in one budget: a flood
 * of made-up client ids uses it up, and then a client members rely on can not
 * be re-checked and is refused.
 *
 * Here only clients that are not stored yet share that budget. A stored client
 * is re-checked on its origin's own budget, so neither made-up client ids nor
 * clients an attacker registered elsewhere can use it up. Nothing stale is
 * served: a stored client whose document can not be fetched is still refused.
 *
 * What this can not split is the fetch transport's own bound of 16 DNS lookups
 * at a time, which it keeps for the whole process.
 *
 * Origins past MAX_STORED_ORIGINS lose their cache, oldest use first, which costs one
 * more fetch and never a refusal.
 */
export function splitBudgetDiscovery(options: CimdOptions): ClientDiscovery {
  const unknownClients = createCimdClientDiscovery(options)
  const storedClients = new Map<string, ClientDiscovery>()

  const forStoredClient = (clientId: string): ClientDiscovery => {
    const { origin } = new URL(clientId)
    const discovery =
      storedClients.get(origin) ??
      createCimdClientDiscovery({
        ...options,
        maxCacheEntries: MAX_DOCUMENTS_PER_ORIGIN,
      })
    storedClients.delete(origin)
    storedClients.set(origin, discovery)
    if (storedClients.size > MAX_STORED_ORIGINS)
      for (const oldest of storedClients.keys()) {
        storedClients.delete(oldest)
        break
      }
    return discovery
  }

  return {
    ...unknownClients,
    resolve: (ctx, clientId, existing) =>
      (existing ? forStoredClient(clientId) : unknownClients).resolve(
        ctx,
        clientId,
        existing,
      ),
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
