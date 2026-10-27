// SPDX-License-Identifier: Apache-2.0

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { HttpHandler } from "../src/http.js";

export { loadFixture, replayFetch, constantFetch } from "../../core/test/helpers/fixtures.js";
export { PROVIDER_PATTERN, PROVIDER_TERM, MODEL_ID } from "../../core/test/helpers/leak-pattern.js";

export const ACCEPT = "application/json, text/event-stream";

export function rpc(handler: HttpHandler, body: unknown, headers: Record<string, string> = {}, info = {}): Promise<Response> {
  return handler(
    new Request("http://localhost/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: ACCEPT, ...headers },
      body: JSON.stringify(body),
    }),
    info,
  );
}

export const INIT = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } },
};

/** An MCP client connected to a handler in-process. */
export async function httpClient(handler: HttpHandler, headers: Record<string, string> = {}): Promise<Client> {
  const client = new Client({ name: "test", version: "0" });
  const transport = new StreamableHTTPClientTransport(new URL("http://localhost/mcp"), {
    requestInit: { headers },
    fetch: (url, init) => handler(new Request(url, init as RequestInit)),
  });
  await client.connect(transport);
  return client;
}

export const TOOL_NAMES = [
  "get_chain_info",
  "get_block",
  "get_transaction",
  "get_address_info",
  "get_pq_status",
  "get_validators",
  "get_staking_tiers",
  "search",
  "read_contract",
  "estimate_fee",
  "simulate_tx",
  "prepare_transfer",
  "get_token_holders",
  "request_faucet",
];
