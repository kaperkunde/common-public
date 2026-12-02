import {
  McpServer,
  WebStandardStreamableHTTPServerTransport,
  createMcpHandler,
  isLegacyRequest,
} from "@modelcontextprotocol/server"
import { wantsStream } from "../long"

/**
 * A web-standard, stateless MCP route: one server per request, answered as JSON (or, for a long
 * tool whose caller asked for progress, as a stream). It serves both protocol eras the SDK
 * (v2) serves: a 2025-era request (an `initialize`, or a call with no per-request envelope) goes
 * to a transport of its own, a 2026-07-28 one to the SDK's `createMcpHandler`.
 */

export type StatelessMcpOptions<CALLER> = {
  /** The server for one request, built from whoever was admitted. */
  serverFor: (caller: CALLER) => McpServer
  /** Names of tools that may outlast a client's wait (answered on a stream when it asks). */
  longTools?: ReadonlySet<string>
  /** A fault in the protocol layer; never given a request body. */
  onError?: (error: unknown) => void
}

const methodNotAllowed = () =>
  new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed." },
      id: null,
    }),
    {
      status: 405,
      headers: { allow: "POST", "content-type": "application/json" },
    },
  )

export const statelessMcp = <CALLER>({
  serverFor,
  longTools = new Set(),
  onError,
}: StatelessMcpOptions<CALLER>) => {
  const modern = createMcpHandler(
    ({ authInfo }) => serverFor(authInfo?.extra?.caller as CALLER),
    { legacy: "reject", responseMode: "auto", onerror: onError },
  )

  return async (request: Request, caller: CALLER): Promise<Response> => {
    if (request.method !== "POST") return methodNotAllowed()
    let body: unknown
    try {
      body = await request.clone().json()
    } catch {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          error: { code: -32700, message: "Parse error." },
          id: null,
        }),
        { status: 400, headers: { "content-type": "application/json" } },
      )
    }
    if (!(await isLegacyRequest(request, body))) {
      return modern.fetch(request, {
        parsedBody: body,
        authInfo: {
          token: "",
          clientId: "",
          scopes: [],
          extra: { caller },
        },
      })
    }
    const server = serverFor(caller)
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: !wantsStream(body, longTools),
    })
    await server.connect(transport)
    const response = await transport.handleRequest(request, {
      parsedBody: body,
    })
    // Stateless: nothing outlives the answer, so close once it has been read.
    if (response.body) {
      const [forClient, forClose] = response.body.tee()
      void forClose
        .pipeTo(new WritableStream())
        .finally(() => server.close().catch(() => undefined))
      return new Response(forClient, response)
    }
    await server.close().catch(() => undefined)
    return response
  }
}
