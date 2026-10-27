// SPDX-License-Identifier: Apache-2.0
//
// Node http server around the Fetch API handler.

import { createServer as createHttpServer, type IncomingMessage, type Server } from "node:http";
import { createHttpHandler, type HttpHandlerOptions } from "./http.js";

export interface NodeServerOptions extends HttpHandlerOptions {
  port?: number;
  /** Default 127.0.0.1. Use 0.0.0.0 to listen on every interface. */
  host?: string;
  /** Take the client IP from the first X-Forwarded-For entry. Only behind a trusted reverse proxy. */
  trustProxy?: boolean;
}

function clientIp(req: IncomingMessage, trustProxy: boolean): string | undefined {
  if (trustProxy) {
    const xff = req.headers["x-forwarded-for"];
    const first = (Array.isArray(xff) ? xff[0] : xff)?.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.socket.remoteAddress ?? undefined;
}

async function readNodeBody(req: IncomingMessage, max: number): Promise<Uint8Array<ArrayBuffer> | undefined> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const b = chunk as Buffer;
    total += b.length;
    if (total > max) return undefined;
    chunks.push(b);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

/** Start the Streamable HTTP server on Node. Resolves once listening. */
export function startNodeServer(options: NodeServerOptions = {}): Promise<Server> {
  const handle = createHttpHandler(options);
  const max = (options.maxBodyBytes ?? 512 * 1024) + 1;
  const server = createHttpServer(async (req, res) => {
    try {
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (Array.isArray(v)) for (const x of v) headers.append(k, x);
        else if (v !== undefined) headers.set(k, v);
      }
      const method = req.method ?? "GET";
      let body: Uint8Array<ArrayBuffer> | undefined;
      if (method !== "GET" && method !== "HEAD") {
        body = await readNodeBody(req, max);
        if (body === undefined) {
          res.writeHead(413, { "content-type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32600, message: "Request body too large." }, id: null }));
          return;
        }
      }
      const request = new Request(`http://${req.headers.host ?? "localhost"}${req.url ?? "/"}`, { method, headers, body });
      const response = await handle(request, { clientIp: clientIp(req, options.trustProxy === true) });
      const out: Record<string, string> = {};
      response.headers.forEach((v, k) => {
        out[k] = v;
      });
      res.writeHead(response.status, out);
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32603, message: "Internal error." }, id: null }));
    }
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 8787, options.host ?? "127.0.0.1", () => {
      server.off("error", reject);
      resolve(server);
    });
  });
}
