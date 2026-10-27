// SPDX-License-Identifier: Apache-2.0
//
// Streamable HTTP in stateless mode, as a Fetch API handler:
// (request: Request) => Promise<Response>. Runs on Node, AWS Lambda (through
// createLambdaHandler) or any runtime with Request and Response.

import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { bearerToken, normalizeKeyHash, sha256Hex } from "./auth.js";
import { RateLimiter } from "./rate-limit.js";
import { createServer, type ServerOptions, type ToolCallEvent } from "./server.js";

export interface LogEntry {
  /** JSON-RPC method (e.g. `tools/call`), or the HTTP method when there is none. */
  method: string;
  /** Tool name for `tools/call`. */
  tool?: string;
  /** HTTP status, or the tool outcome (`ok` or an error code) for `tools/call`. */
  status: number | string;
  latencyMs: number;
}

export interface HttpHandlerOptions extends ServerOptions {
  /** SHA-256 hashes (hex) of the accepted API keys. Empty or omitted: no key required. */
  apiKeyHashes?: Iterable<string>;
  /** Requests per minute per API key and per client IP. `false` or 0 disables. Default 60. */
  rateLimitPerMinute?: number | false;
  /** Browser origins allowed to call the endpoint (CORS). Default: none. */
  allowedOrigins?: string[];
  /** Largest request body accepted. Default 512 KiB. */
  maxBodyBytes?: number;
  /** Endpoint path. Default `/mcp`. */
  path?: string;
  /** One line per request: method, tool, status, latency. Never inputs. */
  logger?: (entry: LogEntry) => void;
}

export interface RequestInfo {
  /** Client IP as seen by the platform, for per-IP rate limits. */
  clientIp?: string;
}

export type HttpHandler = (request: Request, info?: RequestInfo) => Promise<Response>;

const DEFAULT_MAX_BODY = 512 * 1024;

function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

function rpcError(status: number, code: number, message: string, headers: Record<string, string> = {}): Response {
  return jsonResponse(status, { jsonrpc: "2.0", error: { code, message }, id: null }, headers);
}

async function readBody(request: Request, max: number): Promise<string | undefined> {
  const declared = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > max) return undefined;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return undefined;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    all.set(c, off);
    off += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

function describeCall(body: unknown): { method: string; tool?: string } {
  const first = Array.isArray(body) ? body[0] : body;
  if (!first || typeof first !== "object") return { method: "invalid" };
  const r = first as Record<string, unknown>;
  const method = typeof r.method === "string" ? r.method.slice(0, 64) : "response";
  const params = r.params && typeof r.params === "object" ? (r.params as Record<string, unknown>) : {};
  const tool = method === "tools/call" && typeof params.name === "string" ? params.name.slice(0, 64) : undefined;
  return { method, tool };
}

/** A Fetch API handler serving MCP over Streamable HTTP (stateless, JSON responses) at `/mcp`, plus `/healthz`. */
export function createHttpHandler(options: HttpHandlerOptions = {}): HttpHandler {
  const keyHashes = new Set([...(options.apiKeyHashes ?? [])].map(normalizeKeyHash));
  const perMinute = options.rateLimitPerMinute === undefined ? 60 : options.rateLimitPerMinute;
  const limiter = perMinute ? new RateLimiter({ perMinute }) : undefined;
  const origins = new Set(options.allowedOrigins ?? []);
  const maxBody = options.maxBodyBytes ?? DEFAULT_MAX_BODY;
  const path = options.path ?? "/mcp";
  const log = options.logger;

  const corsHeaders = (origin: string | null): Record<string, string> =>
    origin && origins.has(origin)
      ? {
          "access-control-allow-origin": origin,
          vary: "Origin",
          "access-control-expose-headers": "mcp-protocol-version",
        }
      : {};

  return async (request: Request, info: RequestInfo = {}): Promise<Response> => {
    const started = Date.now();
    const url = new URL(request.url);
    const origin = request.headers.get("origin");
    const meta: { method: string; tool?: string; status: number | string } = { method: request.method, status: 0 };
    const done = (res: Response): Response => {
      log?.({ method: meta.method, ...(meta.tool ? { tool: meta.tool } : {}), status: meta.status || res.status, latencyMs: Date.now() - started });
      return res;
    };

    if (url.pathname === "/healthz" && (request.method === "GET" || request.method === "HEAD")) {
      return done(jsonResponse(200, { status: "ok" }));
    }
    if (url.pathname !== path) return done(jsonResponse(404, { error: "not found" }));

    // Browsers send Origin; anything not explicitly allowed is refused (also blocks DNS rebinding).
    if (origin && !origins.has(origin)) return done(jsonResponse(403, { error: "origin not allowed" }));
    if (request.method === "OPTIONS") {
      return done(
        new Response(null, {
          status: 204,
          headers: {
            ...corsHeaders(origin),
            "access-control-allow-methods": "POST, OPTIONS",
            "access-control-allow-headers": "content-type, authorization, accept, mcp-protocol-version",
            "access-control-max-age": "600",
          },
        }),
      );
    }
    const cors = corsHeaders(origin);

    let keyId: string | undefined;
    if (keyHashes.size > 0) {
      const token = bearerToken(request.headers.get("authorization"));
      const hash = token ? await sha256Hex(token) : undefined;
      if (!hash || !keyHashes.has(hash)) {
        return done(
          rpcError(401, -32001, "UNAUTHORIZED: a valid API key is required (Authorization: Bearer <key>).", {
            ...cors,
            "www-authenticate": 'Bearer realm="qorechain-mcp"',
          }),
        );
      }
      keyId = `k:${hash.slice(0, 16)}`;
    }

    if (limiter) {
      const waits = [keyId, info.clientIp ? `ip:${info.clientIp}` : undefined]
        .filter((k): k is string => k !== undefined)
        .map((k) => limiter.take(k));
      const wait = Math.max(0, ...waits);
      if (wait > 0) {
        return done(rpcError(429, -32029, "RATE_LIMITED: too many requests. Try again later.", { ...cors, "retry-after": String(wait) }));
      }
    }

    if (request.method !== "POST") {
      return done(rpcError(405, -32000, "Method not allowed: this endpoint is stateless and accepts POST only.", { ...cors, allow: "POST, OPTIONS" }));
    }

    const text = await readBody(request, maxBody);
    if (text === undefined) return done(rpcError(413, -32600, "Request body too large.", cors));
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return done(rpcError(400, -32700, "Parse error: the body is not JSON.", cors));
    }
    const call = describeCall(parsed);
    meta.method = call.method;
    meta.tool = call.tool;

    const server = createServer({
      ...options,
      onToolCall: (e: ToolCallEvent) => {
        meta.status = e.status;
        options.onToolCall?.(e);
      },
    });
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
    try {
      await server.connect(transport);
      const forwarded = new Request(request.url, { method: "POST", headers: request.headers });
      const res = await transport.handleRequest(forwarded, { parsedBody: parsed });
      const body = await res.text();
      const headers = new Headers(res.headers);
      for (const [k, v] of Object.entries(cors)) headers.set(k, v);
      return done(new Response(body.length > 0 ? body : null, { status: res.status, headers }));
    } catch {
      return done(rpcError(500, -32603, "Internal error.", cors));
    } finally {
      await server.close().catch(() => undefined);
    }
  };
}
