// SPDX-License-Identifier: Apache-2.0
//
// MCP contract over stdio: spawn the built server (run `pnpm build` first).

import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TOOL_NAMES } from "./helpers.js";

const bin = fileURLToPath(new URL("../dist/bin.js", import.meta.url));


describe.skipIf(!existsSync(bin))("stdio server", () => {
  let client: Client;

  beforeAll(async () => {
    client = new Client({ name: "contract-test", version: "0" });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [bin], stderr: "pipe" }));
  });

  afterAll(async () => {
    await client?.close();
  });

  it("identifies itself", () => {
    expect(client.getServerVersion()).toMatchObject({ name: "qorechain-mcp" });
    expect(client.getInstructions()).toMatch(/never signs/);
  });

  it("lists exactly the v0.1 tools with schemas and read-only annotations", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(TOOL_NAMES);
    for (const t of tools) {
      expect(t.description && t.description.length).toBeGreaterThan(60);
      expect(t.description).toMatch(/mainnet|testnet|network/i);
      expect(t.inputSchema.type).toBe("object");
      expect(t.inputSchema.properties).toHaveProperty("network");
      expect(t.annotations?.readOnlyHint).toBe(true);
      expect(t.annotations?.destructiveHint).toBe(false);
    }
    expect(tools.filter((t) => t.outputSchema).length).toBe(12);
  });

  it("returns a stable error code for request_faucet with the faucet link", async () => {
    const r = await client.callTool({ name: "request_faucet", arguments: {} });
    expect(r.isError).toBe(true);
    const body = JSON.parse((r.content as { text: string }[])[0]!.text);
    expect(body.error).toMatchObject({ code: "NOT_AVAILABLE_ON_CHAIN", details: { faucet_url: "https://dashboard.qorechain.io/faucet" } });
  });

  it("refuses a recovery phrase without contacting the network", async () => {
    const words = "abandon ".repeat(11) + "about";
    const r = await client.callTool({ name: "get_address_info", arguments: { address: words } });
    expect(r.isError).toBe(true);
    expect(JSON.parse((r.content as { text: string }[])[0]!.text).error.code).toBe("INVALID_INPUT");
  });

  it("reports schema violations as tool errors", async () => {
    const r = await client.callTool({ name: "get_validators", arguments: { limit: "many" } });
    expect(r.isError).toBe(true);
  });
});
