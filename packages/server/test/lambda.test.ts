// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { sha256Hex } from "../src/auth.js";
import { createLambdaHandler, requestFromLambdaEvent } from "../src/lambda.js";
import { ACCEPT, INIT } from "./helpers.js";

const headers = { "content-type": "application/json", accept: ACCEPT, host: "mcp.example" };

describe("Lambda adapter", () => {
  it("handles Function URL / HTTP API (v2) events", async () => {
    const handler = createLambdaHandler({ rateLimitPerMinute: false });
    const res = await handler({
      version: "2.0",
      rawPath: "/mcp",
      headers,
      body: JSON.stringify(INIT),
      isBase64Encoded: false,
      requestContext: { http: { method: "POST", sourceIp: "203.0.113.1" } },
    });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).result.serverInfo.name).toBe("qorechain-mcp");
  });

  it("handles API Gateway REST proxy (v1) events with base64 bodies", async () => {
    const handler = createLambdaHandler({ rateLimitPerMinute: false });
    const res = await handler({
      httpMethod: "POST",
      path: "/mcp",
      headers,
      body: btoa(JSON.stringify(INIT)),
      isBase64Encoded: true,
      requestContext: { identity: { sourceIp: "203.0.113.2" } },
    });
    expect(res.statusCode).toBe(200);
    const health = await handler({ httpMethod: "GET", path: "/healthz", headers: {}, body: null });
    expect(health.statusCode).toBe(200);
  });

  it("passes the source IP and Authorization through", async () => {
    const { clientIp, request } = requestFromLambdaEvent({
      version: "2.0",
      rawPath: "/mcp",
      rawQueryString: "a=1",
      headers: { ...headers, authorization: "Bearer x" },
      requestContext: { http: { method: "POST", sourceIp: "203.0.113.9" } },
      body: "{}",
    });
    expect(clientIp).toBe("203.0.113.9");
    expect(request.headers.get("authorization")).toBe("Bearer x");
    expect(new URL(request.url).search).toBe("?a=1");

    const handler = createLambdaHandler({ apiKeyHashes: [await sha256Hex("k")], rateLimitPerMinute: false });
    const denied = await handler({ httpMethod: "POST", path: "/mcp", headers, body: JSON.stringify(INIT) });
    expect(denied.statusCode).toBe(401);
  });
});
