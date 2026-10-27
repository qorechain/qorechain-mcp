// SPDX-License-Identifier: Apache-2.0
//
// Small fetch wrapper for the public chain endpoints: one attempt (no
// retries), a timeout, a response size limit, and status codes mapped to
// stable errors. Upstream bodies are parsed but their text never ends up in
// an error message.

import { ToolError } from "./errors.js";

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export interface UpstreamOptions {
  /** Defaults to the global fetch. */
  fetch?: FetchFn;
  /** Per request. Default 10000 ms. */
  timeoutMs?: number;
  /** Largest response body read. Default 4 MiB. */
  maxResponseBytes?: number;
  /** Sent as `user-agent` where the runtime allows it. */
  userAgent?: string;
}

export interface JsonResponse {
  status: number;
  body: unknown;
}

export const DEFAULT_TIMEOUT_MS = 10_000;
export const DEFAULT_MAX_RESPONSE_BYTES = 4 * 1024 * 1024;

export class Upstream {
  private readonly fetchFn: FetchFn;
  readonly timeoutMs: number;
  readonly maxResponseBytes: number;
  private readonly userAgent?: string;

  constructor(opts: UpstreamOptions = {}) {
    this.fetchFn = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.maxResponseBytes = opts.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    this.userAgent = opts.userAgent;
  }

  /** One request; returns the status and parsed JSON body (`undefined` if not JSON). */
  async request(url: string, init: { method?: string; body?: string } = {}): Promise<JsonResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const headers: Record<string, string> = { accept: "application/json" };
    if (init.body !== undefined) headers["content-type"] = "application/json";
    if (this.userAgent) headers["user-agent"] = this.userAgent;
    try {
      let res: Response;
      try {
        res = await this.fetchFn(url, { method: init.method ?? "GET", body: init.body, headers, signal: controller.signal });
      } catch {
        throw new ToolError("UPSTREAM_UNAVAILABLE", "The network endpoint did not answer.");
      }
      const text = await readLimited(res, this.maxResponseBytes);
      let body: unknown;
      if (text.length > 0) {
        try {
          body = JSON.parse(text);
        } catch {
          body = undefined;
        }
      }
      return { status: res.status, body };
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * GET a JSON document. Non-2xx statuses throw a ToolError, except those
   * listed in `pass`, which are returned for the caller to interpret.
   */
  async getJson(url: string, pass: number[] = []): Promise<JsonResponse> {
    const res = await this.request(url);
    if (pass.includes(res.status)) return res;
    checkStatus(res);
    return res;
  }

  async postJson(url: string, payload: unknown, pass: number[] = []): Promise<JsonResponse> {
    const res = await this.request(url, { method: "POST", body: JSON.stringify(payload) });
    if (pass.includes(res.status)) return res;
    checkStatus(res);
    return res;
  }

  /** JSON-RPC 2.0 call. Returns `result`, or throws on a transport or RPC error. */
  async jsonRpc(url: string, method: string, params: unknown[] | Record<string, unknown>): Promise<unknown> {
    const res = await this.request(url, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    checkStatus(res);
    const body = asRecord(res.body);
    if (body.error !== undefined) {
      const err = asRecord(body.error);
      const data = typeof err.data === "string" && /^0x[0-9a-fA-F]*$/.test(err.data) ? err.data : undefined;
      throw new RpcError(typeof err.code === "number" ? err.code : 0, typeof err.message === "string" ? err.message : "", data);
    }
    if (!("result" in body)) throw new ToolError("UPSTREAM_UNAVAILABLE", "The network endpoint returned an unexpected answer.");
    return body.result;
  }
}

/** An error object returned by a JSON-RPC endpoint. Its text is kept internal. */
export class RpcError extends Error {
  constructor(
    readonly rpcCode: number,
    readonly rpcMessage: string,
    /** Hex error data (EVM revert data), when present. */
    readonly rpcData?: string,
  ) {
    super("json-rpc error");
    this.name = "RpcError";
  }
}

function checkStatus(res: JsonResponse): void {
  const s = res.status;
  if (s >= 200 && s < 300) {
    if (res.body === undefined) throw new ToolError("UPSTREAM_UNAVAILABLE", "The network endpoint returned an unexpected answer.");
    return;
  }
  if (s === 404) throw new ToolError("NOT_FOUND", "Not found on this network.");
  if (s === 429) throw new ToolError("RATE_LIMITED", "The network endpoint is rate limiting requests. Try again later.");
  if (s === 501) throw new ToolError("NOT_AVAILABLE_ON_CHAIN", "This network does not serve this query.");
  if (s === 400) {
    // The REST gateway answers 400 for malformed arguments, and for some
    // lookups of objects that do not exist (gRPC NotFound mapped to 400 on older routes).
    const code = asRecord(res.body).code;
    if (code === 5) throw new ToolError("NOT_FOUND", "Not found on this network.");
    if (code === 12) throw new ToolError("NOT_AVAILABLE_ON_CHAIN", "This network does not serve this query.");
    throw new ToolError("INVALID_INPUT", "The network rejected the request arguments.");
  }
  throw new ToolError("UPSTREAM_UNAVAILABLE", "The network endpoint is unavailable. Try again later.");
}

async function readLimited(res: Response, max: number): Promise<string> {
  const declared = Number(res.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > max) {
    await res.body?.cancel().catch(() => undefined);
    throw new ToolError("UPSTREAM_UNAVAILABLE", "The network endpoint returned a response larger than this server accepts.");
  }
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    let step: ReadableStreamReadResult<Uint8Array>;
    try {
      step = await reader.read();
    } catch {
      throw new ToolError("UPSTREAM_UNAVAILABLE", "The network endpoint did not answer.");
    }
    if (step.done) break;
    total += step.value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw new ToolError("UPSTREAM_UNAVAILABLE", "The network endpoint returned a response larger than this server accepts.");
    }
    chunks.push(step.value);
  }
  const all = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    all.set(c, off);
    off += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

export function asRecord(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

export function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

export function asString(v: unknown): string {
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "bigint") return String(v);
  return "";
}
