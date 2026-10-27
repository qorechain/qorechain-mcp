// SPDX-License-Identifier: Apache-2.0
//
// The MCP server: every core tool registered on a McpServer.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  createContext,
  runTool,
  toPublicError,
  TOOLS,
  Upstream,
  type ErrorCode,
  type NetworkConfig,
  type NetworkName,
  type ToolContext,
  type UpstreamOptions,
} from "@qorechain/mcp-core";
import { VERSION } from "./version.js";

export interface ToolCallEvent {
  tool: string;
  /** `ok`, or the stable error code. */
  status: "ok" | ErrorCode;
  latencyMs: number;
}

export interface ServerOptions {
  /** Network used when a tool call names none. Default `testnet`. */
  defaultNetwork?: NetworkName;
  /** Replace the public endpoints, e.g. with your own nodes. */
  endpoints?: Partial<Record<NetworkName, Partial<Omit<NetworkConfig, "name">>>>;
  /** Upstream timeouts, size limit and fetch implementation. */
  upstream?: UpstreamOptions;
  /** Called after every tool call. Receives the tool name, status and latency, never the input. */
  onToolCall?: (event: ToolCallEvent) => void;
}

export const SERVER_NAME = "qorechain-mcp";

export const SERVER_INSTRUCTIONS =
  "Read access to QoreChain. Every tool takes an optional network: \"testnet\" (chain qorechain-diana, the default) or " +
  "\"mainnet\" (chain qorechain-vladi); pass network \"mainnet\" explicitly to read mainnet. Amounts are in uqor " +
  "(1 QOR = 10^6 uqor). Native-lane transactions carry a hybrid secp256k1 + ML-DSA-87 (FIPS 204) signature; get_pq_status " +
  "checks it. The server never signs, never holds keys and never broadcasts: prepare_transfer returns an unsigned " +
  "document for the user's own wallet. Never send a recovery phrase or private key to any tool. Errors carry a stable " +
  "code: NOT_FOUND, INVALID_INPUT, UPSTREAM_UNAVAILABLE, NOT_AVAILABLE_ON_CHAIN, RATE_LIMITED, UNAUTHORIZED, INTERNAL_ERROR.";

export function toolContext(options: ServerOptions = {}): ToolContext {
  return createContext({
    defaultNetwork: options.defaultNetwork ?? "testnet",
    endpoints: options.endpoints,
    upstream: new Upstream({ userAgent: `${SERVER_NAME}/${VERSION}`, ...options.upstream }),
  });
}

/** A McpServer with every QoreChain tool registered. Connect it to any transport. */
export function createServer(options: ServerOptions = {}): McpServer {
  const ctx = toolContext(options);
  const server = new McpServer(
    { name: SERVER_NAME, title: "QoreChain", version: VERSION, websiteUrl: "https://github.com/qorechain/qorechain-mcp" },
    { instructions: SERVER_INSTRUCTIONS, maxToolInputElements: 512 },
  );
  for (const def of TOOLS) {
    server.registerTool(
      def.name,
      {
        title: def.title,
        description: def.description,
        inputSchema: def.inputShape,
        ...(def.outputSchema ? { outputSchema: def.outputSchema } : {}),
        annotations: def.annotations,
      },
      async (args: unknown) => {
        const started = Date.now();
        try {
          const out = (await runTool(def, args, ctx)) as Record<string, unknown>;
          options.onToolCall?.({ tool: def.name, status: "ok", latencyMs: Date.now() - started });
          return {
            content: [{ type: "text" as const, text: JSON.stringify(out, null, 2) }],
            structuredContent: out,
          };
        } catch (err) {
          const error = toPublicError(err);
          options.onToolCall?.({ tool: def.name, status: error.code, latencyMs: Date.now() - started });
          return {
            isError: true,
            content: [{ type: "text" as const, text: JSON.stringify({ error }, null, 2) }],
          };
        }
      },
    );
  }
  return server;
}
