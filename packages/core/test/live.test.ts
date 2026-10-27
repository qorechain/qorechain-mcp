// SPDX-License-Identifier: Apache-2.0
//
// Against the public endpoints. Runs only with QORE_LIVE_TEST=1. Testnet:
// every tool. Mainnet: the read tools only (prepare_transfer stays on testnet).

import { describe, expect, it } from "vitest";
import { createContext, findTool, runTool, toPublicError, TOOLS } from "../src/index.js";
import { PROVIDER_PATTERN } from "./helpers/leak-pattern.js";
import { BLOCK_WITH_TX, EVM_TX_HASH, FAUCET_ACCOUNT, HYBRID_TX, RECIPIENT } from "./helpers/scenarios.js";

const LIVE = process.env.QORE_LIVE_TEST === "1";
const ctx = createContext();

async function call(tool: string, input: Record<string, unknown>) {
  const out = (await runTool(findTool(tool)!, input, ctx)) as Record<string, unknown>;
  const schema = findTool(tool)!.outputSchema;
  if (schema) expect(schema.safeParse(out).success).toBe(true);
  expect(JSON.stringify(out)).not.toMatch(PROVIDER_PATTERN);
  return out;
}

describe.runIf(LIVE)("live testnet", () => {
  const n = { network: "testnet" };
  it("get_chain_info reports the testnet chain and its PQC precompiles", async () => {
    const o = await call("get_chain_info", n);
    expect(o.chain_id).toBe("qorechain-diana");
    expect((o.evm as { pqc_precompiles_active: boolean }).pqc_precompiles_active).toBe(true);
  });
  it("get_block latest", async () => expect((await call("get_block", n)).height).toMatch(/^\d+$/));
  it("get_transaction", async () => expect((await call("get_transaction", { ...n, hash: HYBRID_TX })).success).toBe(true));
  it("get_transaction by EVM hash", async () => expect((await call("get_transaction", { ...n, hash: EVM_TX_HASH })).evm_hash).toBe(EVM_TX_HASH));
  it("get_address_info", async () => expect((await call("get_address_info", { ...n, address: FAUCET_ACCOUNT })).exists).toBe(true));
  it("get_pq_status verifies a real hybrid transaction", async () => {
    const o = await call("get_pq_status", { ...n, target: HYBRID_TX });
    expect((o.transaction_status as { verification: { verified: boolean } }).verification.verified).toBe(true);
  });
  it("get_validators", async () => expect((await call("get_validators", n)).count).toBeGreaterThan(0));
  it("get_staking_tiers", async () => expect(await call("get_staking_tiers", n)).toHaveProperty("params"));
  it("search", async () => expect((await call("search", { ...n, query: BLOCK_WITH_TX })).kind).toBe("block"));
  it("read_contract", async () => {
    const o = await call("read_contract", { ...n, to: "0x0000000000000000000000000000000000000A02", function: "pqcKeyStatus(address)", args: [EVM_TX_HASH.slice(0, 42)] });
    expect(o.reverted).toBe(false);
  });
  it("estimate_fee and prepare_transfer and simulate_tx", async () => {
    const fee = await call("estimate_fee", { ...n, transfer: { from: FAUCET_ACCOUNT, to: RECIPIENT, amount: "0.000001" } });
    expect(fee.ok).toBe(true);
    const p = await call("prepare_transfer", { ...n, from: FAUCET_ACCOUNT, to: RECIPIENT, amount: "0.000001" });
    const s = await call("simulate_tx", { ...n, tx_base64: p.unsigned_tx_base64 });
    expect(s.ok).toBe(true);
  });
  it("unavailable tools", async () => {
    for (const t of ["get_token_holders", "request_faucet"]) {
      await expect(runTool(findTool(t)!, n, ctx)).rejects.toMatchObject({ code: "NOT_AVAILABLE_ON_CHAIN" });
    }
  });
});

describe.runIf(LIVE)("live mainnet (read-only)", () => {
  const n = { network: "mainnet" };
  const reads: [string, Record<string, unknown>][] = [
    ["get_chain_info", n],
    ["get_block", n],
    ["get_validators", n],
    ["get_staking_tiers", n],
    ["get_address_info", { ...n, address: FAUCET_ACCOUNT }],
    ["get_pq_status", { ...n, target: FAUCET_ACCOUNT }],
  ];
  for (const [tool, input] of reads) {
    it(tool, async () => {
      try {
        await call(tool, input);
      } catch (err) {
        throw new Error(JSON.stringify(toPublicError(err)));
      }
    });
  }
  it("mainnet chain id and inactive PQC precompiles", async () => {
    const o = await call("get_chain_info", n);
    expect(o.chain_id).toBe("qorechain-vladi");
    expect((o.evm as { pqc_precompiles_active: boolean }).pqc_precompiles_active).toBe(false);
  });
  it("covers the tool list", () => expect(TOOLS.length).toBe(14));
});
