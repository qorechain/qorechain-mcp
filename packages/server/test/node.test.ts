// SPDX-License-Identifier: Apache-2.0

import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { startNodeServer } from "../src/node.js";
import { ACCEPT, INIT } from "./helpers.js";

describe("Node http server", () => {
  it("serves /healthz and /mcp on localhost", async () => {
    const server = await startNodeServer({ port: 0, rateLimitPerMinute: false });
    try {
      const { port } = server.address() as AddressInfo;
      const h = await fetch(`http://127.0.0.1:${port}/healthz`);
      expect(await h.json()).toEqual({ status: "ok" });
      const r = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: ACCEPT },
        body: JSON.stringify(INIT),
      });
      expect(r.status).toBe(200);
      const big = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: ACCEPT },
        body: "x".repeat(600 * 1024),
      });
      expect(big.status).toBe(413);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });
});
