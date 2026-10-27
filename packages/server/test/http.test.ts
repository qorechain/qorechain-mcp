// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { sha256Hex, parseKeyHashes } from "../src/auth.js";
import { createHttpHandler, type LogEntry } from "../src/http.js";
import { RateLimiter } from "../src/rate-limit.js";
import { ACCEPT, INIT, TOOL_NAMES, constantFetch, httpClient, loadFixture, MODEL_ID, PROVIDER_PATTERN, PROVIDER_TERM, replayFetch, rpc } from "./helpers.js";

const HYBRID_TX = "F642F59F2A2FEDA2B3A61A3CF49F8B5F792D65985027997004FEBB22A6F42152";
const golden = (id: string) =>
  JSON.parse(readFileSync(new URL(`../../core/test/fixtures/expected/${id}.json`, import.meta.url), "utf8")) as { output: unknown };

describe("Streamable HTTP handler", () => {
  it("serves tools/list and tools/call with structured output identical to the tool output", async () => {
    const handler = createHttpHandler({ rateLimitPerMinute: false, upstream: { fetch: replayFetch(loadFixture("tx-hybrid")) } });
    const client = await httpClient(handler);
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(TOOL_NAMES);
    const r = await client.callTool({ name: "get_transaction", arguments: { network: "testnet", hash: HYBRID_TX } });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent).toEqual(golden("tx-hybrid").output);
    expect(JSON.parse((r.content as { text: string }[])[0]!.text)).toEqual(r.structuredContent);
    await client.close();
  });

  it("answers JSON, not an event stream, and keeps no session", async () => {
    const handler = createHttpHandler({ rateLimitPerMinute: false });
    const res = await rpc(handler, INIT);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/application\/json/);
    expect(res.headers.get("mcp-session-id")).toBeNull();
  });

  it("serves /healthz and refuses other paths and methods", async () => {
    const handler = createHttpHandler();
    expect((await handler(new Request("http://localhost/healthz"))).status).toBe(200);
    expect((await handler(new Request("http://localhost/other"))).status).toBe(404);
    expect((await handler(new Request("http://localhost/mcp", { headers: { accept: ACCEPT } }))).status).toBe(405);
    expect((await handler(new Request("http://localhost/mcp", { method: "DELETE" }))).status).toBe(405);
  });

  it("rejects bodies that are too large or not JSON", async () => {
    const handler = createHttpHandler({ maxBodyBytes: 100, rateLimitPerMinute: false });
    expect((await rpc(handler, { padding: "x".repeat(200) })).status).toBe(413);
    const bad = await handler(new Request("http://localhost/mcp", { method: "POST", headers: { accept: ACCEPT, "content-type": "application/json" }, body: "{" }));
    expect(bad.status).toBe(400);
  });

  it("refuses browser origins that are not allowed, and allows configured ones", async () => {
    const closed = createHttpHandler({ rateLimitPerMinute: false });
    expect((await rpc(closed, INIT, { origin: "https://evil.example" })).status).toBe(403);
    const open = createHttpHandler({ rateLimitPerMinute: false, allowedOrigins: ["https://app.example"] });
    const res = await rpc(open, INIT, { origin: "https://app.example" });
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://app.example");
    const pre = await open(new Request("http://localhost/mcp", { method: "OPTIONS", headers: { origin: "https://app.example" } }));
    expect(pre.status).toBe(204);
  });

  it("logs method, tool, status and latency only, never inputs", async () => {
    const lines: LogEntry[] = [];
    const handler = createHttpHandler({ rateLimitPerMinute: false, logger: (e) => lines.push(e) });
    await rpc(handler, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "request_faucet", arguments: { address: "qor178nscfyp0cq2ac5x7un4u98xrj4ayp6pt0kw08" } } });
    expect(lines).toHaveLength(1);
    expect(Object.keys(lines[0]!).sort()).toEqual(["latencyMs", "method", "status", "tool"]);
    expect(lines[0]).toMatchObject({ method: "tools/call", tool: "request_faucet", status: "NOT_AVAILABLE_ON_CHAIN" });
    expect(JSON.stringify(lines)).not.toMatch(/qor178/);
  });
});

describe("API keys", () => {
  it("accepts only keys whose SHA-256 is configured", async () => {
    const key = "test-key-0123456789";
    const handler = createHttpHandler({ apiKeyHashes: [await sha256Hex(key)], rateLimitPerMinute: false });
    const none = await rpc(handler, INIT);
    expect(none.status).toBe(401);
    expect(none.headers.get("www-authenticate")).toMatch(/Bearer/);
    expect(((await none.json()) as { error: { message: string } }).error.message).toMatch(/^UNAUTHORIZED/);
    expect((await rpc(handler, INIT, { authorization: "Bearer wrong" })).status).toBe(401);
    expect((await rpc(handler, INIT, { authorization: `Bearer ${key}` })).status).toBe(200);
    const client = await httpClient(handler, { authorization: `Bearer ${key}` });
    expect((await client.listTools()).tools).toHaveLength(14);
    await client.close();
  });

  it("parses a keys file of hashes only", () => {
    const h = "a".repeat(64);
    expect(parseKeyHashes(`# comment\n${h}\nsha256:${"B".repeat(64)}\n\n`)).toEqual([h, "b".repeat(64)]);
    expect(() => parseKeyHashes("plaintext-key")).toThrow(/64 hex/);
  });
});

describe("rate limits", () => {
  it("token bucket refills over time", () => {
    let t = 0;
    const rl = new RateLimiter({ perMinute: 2 }, () => t);
    expect(rl.take("a")).toBe(0);
    expect(rl.take("a")).toBe(0);
    expect(rl.take("a")).toBeGreaterThan(0);
    expect(rl.take("b")).toBe(0);
    t += 30_000;
    expect(rl.take("a")).toBe(0);
  });

  it("limits per client IP and per API key with 429", async () => {
    const handler = createHttpHandler({ rateLimitPerMinute: 2 });
    const ip = { clientIp: "203.0.113.7" };
    expect((await rpc(handler, INIT, {}, ip)).status).toBe(200);
    expect((await rpc(handler, INIT, {}, ip)).status).toBe(200);
    const limited = await rpc(handler, INIT, {}, ip);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toMatch(/^\d+$/);
    expect((await rpc(handler, INIT, {}, { clientIp: "203.0.113.8" })).status).toBe(200);

    const key = "k-123";
    const keyed = createHttpHandler({ rateLimitPerMinute: 1, apiKeyHashes: [await sha256Hex(key)] });
    const auth = { authorization: `Bearer ${key}` };
    expect((await rpc(keyed, INIT, auth, { clientIp: "198.51.100.1" })).status).toBe(200);
    expect((await rpc(keyed, INIT, auth, { clientIp: "198.51.100.2" })).status).toBe(429);
  });
});

describe("leak test over MCP", () => {
  it("upstream text naming a provider never reaches the client", async () => {
    const body = { code: 2, message: `${MODEL_ID}.x failed: ${PROVIDER_TERM}`, error: { code: 1, message: PROVIDER_TERM } };
    for (const status of [200, 400, 500]) {
      const handler = createHttpHandler({ rateLimitPerMinute: false, upstream: { fetch: constantFetch(status, body) } });
      const client = await httpClient(handler);
      for (const [name, args] of [
        ["get_chain_info", {}],
        ["get_transaction", { hash: HYBRID_TX }],
        ["get_address_info", { address: "qor178nscfyp0cq2ac5x7un4u98xrj4ayp6pt0kw08" }],
        ["simulate_tx", { tx_base64: "CgIKABICCgA=" }],
        ["read_contract", { to: "0x0000000000000000000000000000000000000A02", data: "0x" }],
      ] as const) {
        const r = await client.callTool({ name, arguments: args });
        expect(JSON.stringify(r)).not.toMatch(PROVIDER_PATTERN);
      }
      await client.close();
    }
  });
});
