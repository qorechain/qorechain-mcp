// SPDX-License-Identifier: Apache-2.0
//
// AWS Lambda adapter: API Gateway REST proxy events (payload v1) and Lambda
// Function URL / HTTP API events (payload v2).

import { createHttpHandler, type HttpHandlerOptions } from "./http.js";

export interface LambdaEventV1 {
  httpMethod: string;
  path: string;
  headers?: Record<string, string | undefined> | null;
  multiValueHeaders?: Record<string, string[] | undefined> | null;
  queryStringParameters?: Record<string, string | undefined> | null;
  body?: string | null;
  isBase64Encoded?: boolean;
  requestContext?: { identity?: { sourceIp?: string } };
}

export interface LambdaEventV2 {
  version: "2.0";
  rawPath: string;
  rawQueryString?: string;
  headers?: Record<string, string | undefined>;
  cookies?: string[];
  body?: string;
  isBase64Encoded?: boolean;
  requestContext: { http: { method: string; sourceIp?: string } };
}

export interface LambdaResult {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
  isBase64Encoded: boolean;
}

function isV2(e: LambdaEventV1 | LambdaEventV2): e is LambdaEventV2 {
  return (e as LambdaEventV2).version === "2.0";
}

function decodeBody(body: string | null | undefined, base64: boolean | undefined): Uint8Array<ArrayBuffer> | string | undefined {
  if (body === null || body === undefined || body === "") return undefined;
  if (!base64) return body;
  const bin = atob(body);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Turn a Lambda event into a Request. Exported for tests. */
export function requestFromLambdaEvent(event: LambdaEventV1 | LambdaEventV2): { request: Request; clientIp?: string } {
  const headers = new Headers();
  if (isV2(event)) {
    for (const [k, v] of Object.entries(event.headers ?? {})) if (v !== undefined) headers.set(k, v);
    const method = event.requestContext.http.method;
    const host = headers.get("host") ?? "lambda.invalid";
    const url = `https://${host}${event.rawPath}${event.rawQueryString ? `?${event.rawQueryString}` : ""}`;
    const body = method === "GET" || method === "HEAD" ? undefined : decodeBody(event.body, event.isBase64Encoded);
    return { request: new Request(url, { method, headers, body }), clientIp: event.requestContext.http.sourceIp };
  }
  for (const [k, vs] of Object.entries(event.multiValueHeaders ?? {})) for (const v of vs ?? []) headers.append(k, v);
  for (const [k, v] of Object.entries(event.headers ?? {})) if (v !== undefined && !headers.has(k)) headers.set(k, v);
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(event.queryStringParameters ?? {})) if (v !== undefined) qs.set(k, v);
  const host = headers.get("host") ?? "lambda.invalid";
  const q = qs.toString();
  const url = `https://${host}${event.path}${q ? `?${q}` : ""}`;
  const method = event.httpMethod;
  const body = method === "GET" || method === "HEAD" ? undefined : decodeBody(event.body, event.isBase64Encoded);
  return { request: new Request(url, { method, headers, body }), clientIp: event.requestContext?.identity?.sourceIp };
}

/** A Lambda handler for API Gateway REST proxy (v1) and Function URL / HTTP API (v2) events. */
export function createLambdaHandler(options: HttpHandlerOptions = {}): (event: LambdaEventV1 | LambdaEventV2) => Promise<LambdaResult> {
  const handle = createHttpHandler(options);
  return async (event) => {
    const { request, clientIp } = requestFromLambdaEvent(event);
    const res = await handle(request, { clientIp });
    const headers: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      headers[k] = v;
    });
    return { statusCode: res.status, headers, body: await res.text(), isBase64Encoded: false };
  };
}
