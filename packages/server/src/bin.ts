#!/usr/bin/env node
// SPDX-License-Identifier: Apache-2.0
//
// qorechain-mcp            stdio transport (for MCP clients that spawn the server)
// qorechain-mcp serve      Streamable HTTP on /mcp (stateless), plus /healthz
// qorechain-mcp hash-key   print the SHA-256 hash of an API key read from stdin

import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { NETWORK_NAMES, type NetworkName } from "@qorechain/mcp-core";
import { parseKeyHashes, sha256Hex } from "./auth.js";
import { startNodeServer } from "./node.js";
import { createServer } from "./server.js";
import { VERSION } from "./version.js";

const HELP = `qorechain-mcp ${VERSION}: MCP server with read access to QoreChain

Usage:
  qorechain-mcp [--network testnet|mainnet]
      Run over stdio (what MCP clients use when they start the server).

  qorechain-mcp serve [--port 8787] [--host 127.0.0.1] [--api-keys-file FILE]
                      [--rate-limit 60] [--allowed-origin URL]... [--trust-proxy]
                      [--network testnet|mainnet]
      Streamable HTTP, stateless, JSON responses. POST /mcp, GET /healthz.
      --api-keys-file  one SHA-256 hash (hex) of an accepted key per line; when
                       set, requests need "Authorization: Bearer <key>"
      --rate-limit     requests per minute per API key and per client IP
                       (in memory, per instance); 0 disables
      --allowed-origin browser origin allowed to call the endpoint (repeatable);
                       requests from any other origin are refused
      --trust-proxy    take the client IP from X-Forwarded-For (only behind a
                       reverse proxy you control)

  qorechain-mcp hash-key
      Read an API key from stdin and print its SHA-256 hash for --api-keys-file.

  --network   default network for tool calls that name none (default: testnet)
  --help, --version
`;

function fail(message: string): never {
  process.stderr.write(`qorechain-mcp: ${message}\n`);
  process.exit(2);
}

function networkOf(v: string | undefined): NetworkName {
  if (v === undefined) return "testnet";
  if (!(NETWORK_NAMES as readonly string[]).includes(v)) fail(`--network must be mainnet or testnet`);
  return v as NetworkName;
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const command = argv[0] && !argv[0].startsWith("-") ? argv[0] : "stdio";
  const rest = command === "stdio" && argv[0] !== "stdio" ? argv : argv.slice(1);
  let values;
  try {
    ({ values } = parseArgs({
      args: rest,
      options: {
        network: { type: "string" },
        port: { type: "string" },
        host: { type: "string" },
        "api-keys-file": { type: "string" },
        "rate-limit": { type: "string" },
        "allowed-origin": { type: "string", multiple: true },
        "trust-proxy": { type: "boolean" },
        help: { type: "boolean", short: "h" },
        version: { type: "boolean", short: "v" },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (err) {
    fail(err instanceof Error ? err.message : "invalid arguments");
  }
  if (values.help) {
    process.stdout.write(HELP);
    return;
  }
  if (values.version) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }
  const defaultNetwork = networkOf(values.network);

  if (command === "stdio") {
    const server = createServer({ defaultNetwork });
    await server.connect(new StdioServerTransport());
    return;
  }

  if (command === "hash-key") {
    const key = (await readStdin()).trim();
    if (!key) fail("no key on stdin");
    process.stdout.write(`${await sha256Hex(key)}\n`);
    return;
  }

  if (command === "serve") {
    const port = Number(values.port ?? "8787");
    if (!Number.isInteger(port) || port < 1 || port > 65535) fail("--port must be 1-65535");
    const rate = Number(values["rate-limit"] ?? "60");
    if (!Number.isFinite(rate) || rate < 0) fail("--rate-limit must be a number >= 0");
    let apiKeyHashes: string[] = [];
    if (values["api-keys-file"]) {
      try {
        apiKeyHashes = parseKeyHashes(readFileSync(values["api-keys-file"], "utf8"));
      } catch (err) {
        fail(err instanceof Error && /hash/i.test(err.message) ? err.message : "could not read --api-keys-file");
      }
      if (apiKeyHashes.length === 0) fail("--api-keys-file contains no key hashes");
    }
    const host = values.host ?? "127.0.0.1";
    const server = await startNodeServer({
      port,
      host,
      defaultNetwork,
      apiKeyHashes,
      rateLimitPerMinute: rate === 0 ? false : rate,
      allowedOrigins: values["allowed-origin"] ?? [],
      trustProxy: values["trust-proxy"] === true,
      logger: (e) => process.stderr.write(`${JSON.stringify({ t: new Date().toISOString(), ...e })}\n`),
    });
    process.stderr.write(
      `qorechain-mcp ${VERSION} listening on http://${host}:${port}/mcp (auth: ${apiKeyHashes.length > 0 ? "API key" : "none"}, rate limit: ${rate || "off"})\n`,
    );
    const stop = () => server.close(() => process.exit(0));
    process.on("SIGINT", stop);
    process.on("SIGTERM", stop);
    return;
  }

  fail(`unknown command "${command}" (see --help)`);
}

main().catch(() => {
  process.stderr.write("qorechain-mcp: fatal error\n");
  process.exit(1);
});
