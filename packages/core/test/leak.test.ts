// SPDX-License-Identifier: Apache-2.0
//
// No response and no error may name a third-party AI provider or model, even
// when an upstream answer contains such text.

import { describe, expect, it } from "vitest";
import { TOOLS } from "../src/index.js";
import { constantFetch, loadFixture, replayFetch } from "./helpers/fixtures.js";
import { runWith } from "./helpers/run.js";
import { SCENARIOS } from "./helpers/scenarios.js";
import { MODEL_ID, PROVIDER_PATTERN, PROVIDER_TERM } from "./helpers/leak-pattern.js";

const term = PROVIDER_TERM;
const model = MODEL_ID;

const sampleInputs: Record<string, Record<string, unknown>> = {
  get_chain_info: {},
  get_block: { height: "100" },
  get_transaction: { hash: "AB".repeat(32) },
  get_address_info: { address: "qor178nscfyp0cq2ac5x7un4u98xrj4ayp6pt0kw08" },
  get_pq_status: { target: "qor178nscfyp0cq2ac5x7un4u98xrj4ayp6pt0kw08" },
  get_validators: {},
  get_staking_tiers: {},
  search: { query: "100" },
  read_contract: { to: "0x0000000000000000000000000000000000000A02", data: "0x" },
  estimate_fee: { tx_base64: "CgIKABICCgA=" },
  simulate_tx: { tx_base64: "CgIKABICCgA=" },
  prepare_transfer: { from: "qor178nscfyp0cq2ac5x7un4u98xrj4ayp6pt0kw08", to: "qor15erfwy90xguwulf43tuhhms2drwu7un6c977nw", amount: "1" },
  get_token_holders: {},
  request_faucet: {},
};

describe("leak test", () => {
  it("the pattern works", () => {
    expect(PROVIDER_PATTERN.test(`${model}.x-v1`)).toBe(true);
    expect(PROVIDER_PATTERN.test("QCAIA")).toBe(false);
  });

  it("covers every tool", () => {
    expect(Object.keys(sampleInputs).sort()).toEqual(TOOLS.map((t) => t.name).sort());
  });

  it("tool descriptions and schemas are clean", () => {
    for (const t of TOOLS) {
      expect(JSON.stringify({ d: t.description, i: Object.keys(t.inputShape), o: t.outputSchema?.shape ? Object.keys(t.outputSchema.shape) : [] })).not.toMatch(PROVIDER_PATTERN);
    }
  });

  it("recorded responses produce clean outputs", async () => {
    for (const s of SCENARIOS) {
      const r = await runWith(replayFetch(loadFixture(s.id)), s.tool, s.input);
      expect(JSON.stringify(r)).not.toMatch(PROVIDER_PATTERN);
    }
  });

  for (const status of [200, 400, 404, 429, 500, 502, 503]) {
    it(`upstream answers carrying provider text (HTTP ${status}) come back generic`, async () => {
      const body = {
        code: 2,
        message: `${model}.v1 failed: ${term} quota exceeded codespace sdk code 5`,
        error: { code: -32000, message: `${term} error`, data: `${term}` },
        result: { log: `${term}` },
        jsonrpc: "2.0",
        id: 1,
      };
      for (const t of TOOLS) {
        const r = await runWith(constantFetch(status, body), t.name, sampleInputs[t.name]);
        expect(JSON.stringify(r), t.name).not.toMatch(PROVIDER_PATTERN);
      }
    });
  }

  it("a network failure carrying provider text comes back generic", async () => {
    const failing = async () => {
      throw new Error(`${term} connection reset`);
    };
    for (const t of TOOLS) {
      const r = await runWith(failing, t.name, sampleInputs[t.name]);
      expect(JSON.stringify(r), t.name).not.toMatch(PROVIDER_PATTERN);
    }
  });
});
