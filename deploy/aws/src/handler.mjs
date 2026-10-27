// SPDX-License-Identifier: Apache-2.0
//
// AWS Lambda entry point for the QoreChain MCP server. Bundled by
// scripts/build-lambda.mjs into deploy/aws/build/server/index.mjs.
//
// Configuration (environment variables, all optional):
//   QORECHAIN_MCP_DEFAULT_NETWORK   mainnet | testnet (default testnet)
//   QORECHAIN_MCP_RATE_LIMIT        requests per minute per client IP, per
//                                   instance; 0 disables (default 60)
//   QORECHAIN_MCP_ALLOWED_ORIGINS   comma separated browser origins (default none)
//   QORECHAIN_MCP_API_KEY_HASHES    comma or newline separated SHA-256 hashes of
//                                   accepted keys. Leave empty when API Gateway
//                                   checks the keys (deploy/aws/template.yaml);
//                                   set it when the function is exposed some
//                                   other way, for example a Function URL.
//   QORECHAIN_MCP_MAX_BODY_BYTES    largest request body (default 524288)
//
// Logs: one JSON line per request with the JSON-RPC method, tool name, status
// and latency. Request bodies, keys and client IPs are never logged.

import { createLambdaHandler, parseKeyHashes } from "../../../packages/server/src/index.ts";

function env(name) {
  const v = process.env[name];
  return v === undefined ? "" : v.trim();
}

function network() {
  const v = env("QORECHAIN_MCP_DEFAULT_NETWORK") || "testnet";
  if (v !== "mainnet" && v !== "testnet") throw new Error("QORECHAIN_MCP_DEFAULT_NETWORK must be mainnet or testnet");
  return v;
}

function nonNegativeInt(name, fallback) {
  const raw = env(name);
  if (raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be an integer >= 0`);
  return n;
}

const rate = nonNegativeInt("QORECHAIN_MCP_RATE_LIMIT", 60);

export const handler = createLambdaHandler({
  defaultNetwork: network(),
  apiKeyHashes: parseKeyHashes(env("QORECHAIN_MCP_API_KEY_HASHES").replace(/,/g, "\n")),
  rateLimitPerMinute: rate === 0 ? false : rate,
  allowedOrigins: env("QORECHAIN_MCP_ALLOWED_ORIGINS")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean),
  maxBodyBytes: nonNegativeInt("QORECHAIN_MCP_MAX_BODY_BYTES", 512 * 1024) || undefined,
  logger: (entry) => console.log(JSON.stringify(entry)),
});
