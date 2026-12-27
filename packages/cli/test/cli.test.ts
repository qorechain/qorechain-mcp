// SPDX-License-Identifier: Apache-2.0

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { run, type Io } from "../src/cli.js";
import { REVERTED_EVM_TX } from "../../core/test/helpers/scenarios.js";
import { loadFixture, replayFetch } from "../../core/test/helpers/fixtures.js";

const HYBRID_TX = "F642F59F2A2FEDA2B3A61A3CF49F8B5F792D65985027997004FEBB22A6F42152";
const FAUCET = "qor178nscfyp0cq2ac5x7un4u98xrj4ayp6pt0kw08";
const golden = (id: string) =>
  JSON.parse(readFileSync(new URL(`../../core/test/fixtures/expected/${id}.json`, import.meta.url), "utf8")) as { output: Record<string, unknown> };

function io(scenario?: string, files: Record<string, string> = {}): Io & { stdout: string; stderr: string } {
  const state = { stdout: "", stderr: "" };
  return Object.assign(state, {
    out: (s: string) => {
      state.stdout += s;
    },
    err: (s: string) => {
      state.stderr += s;
    },
    readFile: (p: string) => files[p]!,
    fileExists: (p: string) => p in files,
    fetch: scenario
      ? replayFetch(loadFixture(scenario))
      : async () => {
          throw new Error("no request expected");
        },
  });
}

describe("qore", () => {
  it("--json prints exactly the MCP tool output", async () => {
    const t = io("tx-hybrid");
    expect(await run(["tx", "get", HYBRID_TX, "--json"], t)).toBe(0);
    expect(JSON.parse(t.stdout)).toEqual(golden("tx-hybrid").output);
  });

  it("reports an EVM failure without treating the lookup as a CLI error", async () => {
    const tx = io("tx-evm-reverted");
    expect(await run(["tx", "get", REVERTED_EVM_TX, "--json"], tx)).toBe(0);
    expect(JSON.parse(tx.stdout)).toMatchObject({ success: false, failure: { codespace: "evm", code: 0 } });

    const search = io("tx-evm-reverted");
    expect(await run(["search", REVERTED_EVM_TX], search)).toBe(0);
    expect(search.stdout).toContain("success: false");
  });

  it("prints human output by default", async () => {
    const t = io("pq-tx-hybrid");
    expect(await run(["pq", "status", HYBRID_TX], t)).toBe(0);
    expect(t.stdout).toMatch(/tier: pqc/);
    expect(t.stdout).toMatch(/verified: true/);
  });

  it("covers account, block, validators, staking tiers, search and features", async () => {
    const cases: [string, string[], string][] = [
      ["address-bech32", ["account", FAUCET, "--json"], "address-bech32"],
      ["block-testnet", ["block", "8972405", "--json"], "block-testnet"],
      ["validators-mainnet", ["validators", "--network", "mainnet", "--limit", "5", "--json"], "validators-mainnet"],
      ["staking-tiers-mainnet", ["staking-tiers", "--network", "mainnet", "--holder", FAUCET, "--json"], "staking-tiers-mainnet"],
      ["search-height", ["search", "8972405", "--json"], "search-height"],
      ["chain-info-mainnet", ["features", "--network", "mainnet", "--json"], "chain-info-mainnet"],
    ];
    for (const [scenario, argv, id] of cases) {
      const t = io(scenario);
      expect(await run(argv, t), argv.join(" ")).toBe(0);
      expect(JSON.parse(t.stdout)).toEqual(golden(id).output);
    }
  });

  it("prepare-transfer and simulate round trip through a JSON file", async () => {
    const p = io("prepare-transfer");
    expect(await run(["prepare-transfer", "--from", FAUCET, "--to", "qor15erfwy90xguwulf43tuhhms2drwu7un6c977nw", "--amount", "1.5", "--memo", "test", "--json"], p)).toBe(0);
    expect(JSON.parse(p.stdout)).toEqual(golden("prepare-transfer").output);
    const s = io("simulate-prepared", { "tx.json": p.stdout });
    expect(await run(["simulate", "tx.json", "--json"], s)).toBe(0);
    expect(JSON.parse(s.stdout)).toEqual(golden("simulate-prepared").output);
  });

  it("returns 1 with a stable error object", async () => {
    const t = io();
    expect(await run(["account", "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about", "--json"], t)).toBe(1);
    expect(JSON.parse(t.stdout).error.code).toBe("INVALID_INPUT");
    const f = io();
    expect(await run(["account", "nope"], f)).toBe(1);
    expect(f.stderr).toMatch(/^error \[INVALID_INPUT\]/);
  });

  it("returns 2 on usage errors", async () => {
    for (const argv of [[], ["frobnicate"], ["tx"], ["block", "--network", "devnet"], ["prepare-transfer", "--from", FAUCET], ["--bogus"]]) {
      const t = io();
      expect(await run(argv, t), argv.join(" ")).toBe(2);
    }
  });

  it("prints help and version", async () => {
    const t = io();
    expect(await run(["--help"], t)).toBe(0);
    expect(t.stdout).toMatch(/prepare-transfer/);
    const v = io();
    expect(await run(["--version"], v)).toBe(0);
  });
});
