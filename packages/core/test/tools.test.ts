// SPDX-License-Identifier: Apache-2.0
//
// Every tool against recorded upstream answers. The outcome of each scenario
// must match its golden file (test/fixtures/expected), which the Python
// implementation is checked against as well.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { findTool } from "../src/index.js";
import { constantFetch } from "./helpers/fixtures.js";
import { runScenario, runWith, type Outcome } from "./helpers/run.js";
import {
  BLOCK_WITH_TX,
  EVM_TX_HASH,
  FAUCET_ACCOUNT,
  HYBRID_TX,
  REVERTED_EVM_TX,
  SCENARIOS,
  SIMULATE_SCENARIO_ID,
} from "./helpers/scenarios.js";

const expectedDir = fileURLToPath(new URL("./fixtures/expected/", import.meta.url));
const UPDATE = process.env.QORE_UPDATE_GOLDEN === "1";

function simulateInput(): Record<string, unknown> {
  const prepared = JSON.parse(readFileSync(`${expectedDir}prepare-transfer.json`, "utf8")) as { output: { unsigned_tx_base64: string } };
  return { network: "testnet", tx_base64: prepared.output.unsigned_tx_base64 };
}

const ALL = [...SCENARIOS, { id: SIMULATE_SCENARIO_ID, tool: "simulate_tx", input: {} as Record<string, unknown> }];

async function outcome(id: string, tool: string, input: Record<string, unknown>): Promise<Outcome> {
  return runScenario(id, tool, id === SIMULATE_SCENARIO_ID ? simulateInput() : input);
}

describe("recorded scenarios", () => {
  for (const s of ALL) {
    it(`${s.id} (${s.tool}) matches its golden output and schema`, async () => {
      const got = await outcome(s.id, s.tool, s.input);
      const file = `${expectedDir}${s.id}.json`;
      if (UPDATE || !existsSync(file)) {
        mkdirSync(expectedDir, { recursive: true });
        const input = s.id === SIMULATE_SCENARIO_ID ? simulateInput() : s.input;
        writeFileSync(file, `${JSON.stringify({ tool: s.tool, input, ...got }, null, 1)}\n`);
      }
      const golden = JSON.parse(readFileSync(file, "utf8")) as Outcome & { tool: string; input: unknown };
      const { tool: _t, input: _i, ...rest } = golden;
      void _t;
      void _i;
      expect(got).toEqual(rest);
      if (got.ok) {
        const schema = findTool(s.tool)!.outputSchema;
        if (schema) expect(schema.safeParse(got.output).success).toBe(true);
      }
    });
  }
});

describe("tool specifics", () => {
  it("get_transaction classifies a hybrid transfer as pqc", async () => {
    const r = await runScenario("tx-hybrid", "get_transaction", { network: "testnet", hash: HYBRID_TX });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.output.security).toMatchObject({ tier: "pqc", pqc_layer_count: 1 });
    expect(r.output.success).toBe(true);
    expect(r.output.signers).toEqual([{ public_key_type: "secp256k1", address: FAUCET_ACCOUNT }]);
  });

  it("get_transaction resolves an EVM hash and classifies it as classical", async () => {
    const r = await runScenario("tx-evm", "get_transaction", { network: "testnet", hash: EVM_TX_HASH });
    expect(r.ok && r.output.evm_hash).toBe(EVM_TX_HASH);
    expect(r.ok && (r.output.security as { tier: string }).tier).toBe("classical");
  });

  it("search reports a reverted EVM transaction even when the native code is zero", async () => {
    const r = await runScenario("tx-evm-reverted", "search", { network: "testnet", query: REVERTED_EVM_TX });
    expect(r).toMatchObject({
      ok: true,
      output: {
        kind: "transaction",
        result: { success: false, failure: { codespace: "evm", code: 0 }, execution_failures: [] },
      },
    });
  });

  it("uses only nonempty ethereum_tx failures and keeps native and linked-key errors first", async () => {
    const marker = { key: "ethereumTxFailed", value: "private node text" };
    const evm = { type: "ethereum_tx", attributes: [marker] };
    const refused = { type: "abstractaccount_execution_failed", attributes: [] };
    const read = (events: unknown[], code = 0) =>
      runWith(constantFetch(200, { tx: {}, tx_response: { txhash: HYBRID_TX, events, code, codespace: "sdk" } }),
        "get_transaction", { hash: HYBRID_TX });
    const empty = { ...evm, attributes: [{ ...marker, value: " " }] };
    expect(await read([empty, { ...evm, type: "message" }])).toMatchObject({ output: { success: true, failure: null } });
    const failed = await read([empty, evm]);
    expect(failed).toMatchObject({ output: { success: false, failure: { codespace: "evm" } } });
    expect(JSON.stringify(failed)).not.toContain(marker.value);
    expect(await read([evm, refused])).toMatchObject({ output: { failure: { codespace: "abstractaccount" } } });
    expect(await read([evm, refused], 5)).toMatchObject({ output: { failure: { codespace: "sdk", code: 5 } } });
  });

  it("get_transaction reports a failed transaction with our own message", async () => {
    const r = await runScenario("tx-failed", "get_transaction", { network: "testnet", hash: "EC5C56690AD2D00D1ABD0BAAB7884257CA990D037A2F2223419500E242CB0BA4" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.output.success).toBe(false);
    expect(r.output.failure).toMatchObject({ codespace: "erc20", code: 4, message: expect.stringContaining("codespace \"erc20\"") });
  });

  it("get_transaction returns NOT_FOUND for an unknown hash", async () => {
    const r = await runScenario("tx-missing", "get_transaction", { network: "testnet", hash: "0".repeat(64) });
    expect(r).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
  });

  it("get_pq_status verifies the ML-DSA-87 layer of a hybrid transaction", async () => {
    const r = await runScenario("pq-tx-hybrid", "get_pq_status", { network: "testnet", target: HYBRID_TX });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const t = r.output.transaction_status as Record<string, unknown>;
    expect(t).toMatchObject({ tier: "pqc", has_exactly_one_pqc_layer: true, signer: FAUCET_ACCOUNT, signer_source: "public_key" });
    expect(t.verification).toEqual({ checked: true, verified: true, sign_bytes_version: "v2", reason: null });
  });

  it("get_pq_status reads the registered key and EVM window of an address", async () => {
    const r = await runScenario("pq-address", "get_pq_status", { network: "testnet", target: FAUCET_ACCOUNT });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.output.address_status).toMatchObject({ registered: true, algorithm: "ML-DSA-87", algorithm_id: 1, key_type: "hybrid" });
  });

  it("get_pq_status explains that EVM-lane transactions carry no layer", async () => {
    const r = await runScenario("pq-tx-evm", "get_pq_status", { network: "testnet", target: EVM_TX_HASH });
    expect(r.ok && (r.output.transaction_status as { verification: { reason: string } }).verification.reason).toBe("evm_lane");
  });

  it("get_block lists transaction hashes", async () => {
    const r = await runScenario("block-testnet", "get_block", { network: "testnet", height: BLOCK_WITH_TX });
    expect(r.ok && r.output.tx_hashes).toEqual([HYBRID_TX]);
  });

  it("get_block reports a pruned height with the lowest available one", async () => {
    const r = await runScenario("block-pruned-testnet", "get_block", { network: "testnet", height: "5" });
    expect(r).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
  });

  it("read_contract decodes the PQC key status precompile on testnet", async () => {
    const r = await runScenario("read-contract-precompile", "read_contract", SCENARIOS.find((s) => s.id === "read-contract-precompile")!.input);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const decoded = r.output.decoded as unknown[];
    expect(decoded[0]).toBe(true);
    expect(decoded[1]).toBe("1");
  });

  it("estimate_fee includes the ML-DSA-87 layer and prices at the minimum gas price", async () => {
    const r = await runScenario("estimate-fee-transfer", "estimate_fee", SCENARIOS.find((s) => s.id === "estimate-fee-transfer")!.input);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.output).toMatchObject({ ok: true, includes_pqc_layer: true, exact_simulation: true, min_gas_price: "0.1" });
    const gas = BigInt(r.output.gas_limit as string);
    expect(BigInt((r.output.fee as { amount: string }).amount)).toBe((gas + 9n) / 10n);
  });

  it("prepare_transfer returns an unsigned SignDoc and never a signature", async () => {
    const r = await runScenario("prepare-transfer", "prepare_transfer", SCENARIOS.find((s) => s.id === "prepare-transfer")!.input);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.output.sign_mode).toBe("SIGN_MODE_DIRECT");
    expect(r.output.readable).toMatchObject({ from_address: FAUCET_ACCOUNT, amount: { amount: "1500000", display: "1.5 QOR" }, memo: "test" });
    expect(JSON.stringify(r.output)).not.toMatch(/"signature"/);
  });

  it("prepare_transfer warns when mainnet funds do not cover the transfer", async () => {
    const r = await runScenario("prepare-transfer-mainnet-insufficient", "prepare_transfer", SCENARIOS.find((s) => s.id === "prepare-transfer-mainnet-insufficient")!.input);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const warnings = r.output.warnings as string[];
    expect(warnings.some((w) => w.includes("mainnet"))).toBe(true);
    expect(warnings.some((w) => w.includes("refuse") || w.includes("does not cover"))).toBe(true);
  });

  it("search routes heights, hashes and addresses", async () => {
    const h = await runScenario("search-height", "search", { network: "testnet", query: BLOCK_WITH_TX });
    expect(h.ok && h.output.kind).toBe("block");
    const t = await runScenario("search-hash", "search", { network: "testnet", query: HYBRID_TX });
    expect(t.ok && t.output.kind).toBe("transaction");
    const a = await runScenario("search-address", "search", SCENARIOS.find((s) => s.id === "search-address")!.input);
    expect(a.ok && a.output.kind).toBe("address");
  });

  it("the unavailable tools answer NOT_AVAILABLE_ON_CHAIN without any request", async () => {
    const noFetch = async () => {
      throw new Error("no request expected");
    };
    const { runWith } = await import("./helpers/run.js");
    const a = await runWith(noFetch, "get_token_holders", { network: "mainnet" });
    expect(a).toMatchObject({ ok: false, error: { code: "NOT_AVAILABLE_ON_CHAIN" } });
    const b = await runWith(noFetch, "request_faucet", { address: FAUCET_ACCOUNT });
    expect(b).toMatchObject({ ok: false, error: { code: "NOT_AVAILABLE_ON_CHAIN", details: { faucet_url: "https://dashboard.qorechain.io/faucet" } } });
  });
});
