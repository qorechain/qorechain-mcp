// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { asArray, asRecord, asString, fetchAppliedPlanHeight, fetchMinGasPrice, fetchStatus } from "../chain.js";
import { BASE_DENOM, DISPLAY_DENOM, DISPLAY_EXPONENT, PQC_PRECOMPILES } from "../networks.js";
import { contextNetwork, defineTool, networkField, READ_ONLY } from "../tool.js";

const output = z.object({
  network: z.string(),
  chain_id: z.string(),
  evm_chain_id: z.number(),
  latest_block: z.object({ height: z.string(), time: z.string() }),
  earliest_available_height: z.string().describe("Lowest height this node still serves (older blocks are pruned)."),
  catching_up: z.boolean(),
  denom: z.object({ base: z.string(), display: z.string(), exponent: z.number() }),
  min_gas_price: z.string().describe("Minimum gas price in uqor, e.g. \"0.1\"."),
  sign_bytes_version: z.enum(["v1", "v2"]).describe("Sign-bytes version the ML-DSA-87 layer must be signed over."),
  exact_gas_simulation: z.boolean().describe("True when simulation already includes the ML-DSA-87 verification cost (chain v3.2.5 and later)."),
  pending_upgrade: z.object({ name: z.string(), height: z.string() }).nullable(),
  protocol_features: z.array(z.object({ name: z.string(), enabled: z.boolean() })),
  evm: z.object({
    chain_id: z.number(),
    active_precompiles: z.array(z.string()),
    pqc_precompiles_active: z.boolean().describe("Whether 0x...0A01 (verify) and 0x...0A02 (key status) are active."),
  }),
  endpoints: z.object({ rest: z.string(), rpc: z.string(), evm: z.string(), explorer: z.string() }),
});

export const getChainInfo = defineTool({
  name: "get_chain_info",
  title: "Chain info",
  description:
    "Read the current state of a QoreChain network (mainnet or testnet): chain ids, latest and earliest available block, " +
    "minimum gas price, the sign-bytes version for the hybrid ML-DSA-87 (FIPS 204) signature layer, protocol feature switches, " +
    "a pending upgrade if one is scheduled, and the active EVM precompiles. The PQC precompiles 0x...0A01 and 0x...0A02 are " +
    "active on testnet only. Read-only; uses the public REST, RPC and EVM endpoints.",
  inputShape: { network: networkField },
  outputSchema: output,
  annotations: { ...READ_ONLY, title: "Chain info" },
  handler: async (input, ctx): Promise<z.infer<typeof output>> => {
    const net = contextNetwork(ctx, input.network);
    const up = ctx.upstream;
    const [status, gas, features, plan, evmParams, v325] = await Promise.all([
      fetchStatus(up, net),
      fetchMinGasPrice(up, net),
      up.getJson(`${net.rest}/qorechain/pqc/v1/protocol_features`, [404, 501]),
      up.getJson(`${net.rest}/cosmos/upgrade/v1beta1/current_plan`, [404, 501]),
      up.getJson(`${net.rest}/cosmos/evm/vm/v1/params`, [404, 501]),
      fetchAppliedPlanHeight(up, net, "v3.2.5"),
    ]);
    const featureList =
      features.status === 200
        ? asArray(asRecord(features.body).features).map((f) => {
            const r = asRecord(f);
            return { name: asString(r.name), enabled: r.enabled === true };
          }).filter((f) => f.name !== "")
        : [];
    const p = asRecord(asRecord(plan.body).plan);
    const pending = plan.status === 200 && asString(p.name) ? { name: asString(p.name), height: asString(p.height) } : null;
    const precompiles =
      evmParams.status === 200
        ? asArray(asRecord(asRecord(evmParams.body).params).active_static_precompiles).map(asString).filter(Boolean)
        : [];
    const lower = precompiles.map((a) => a.toLowerCase());
    const pqcActive =
      lower.includes(PQC_PRECOMPILES.verify.toLowerCase()) && lower.includes(PQC_PRECOMPILES.keyStatus.toLowerCase());
    const v2 = featureList.find((f) => f.name === "pqc-sign-bytes-v2");
    return {
      network: net.name,
      chain_id: status.chainId || net.chainId,
      evm_chain_id: net.evmChainId,
      latest_block: { height: status.latestHeight, time: status.latestTime },
      earliest_available_height: status.earliestHeight,
      catching_up: status.catchingUp,
      denom: { base: BASE_DENOM, display: DISPLAY_DENOM, exponent: DISPLAY_EXPONENT },
      min_gas_price: gas.amount,
      sign_bytes_version: v2?.enabled ? "v2" : "v1",
      exact_gas_simulation: v325 !== "0",
      pending_upgrade: pending,
      protocol_features: featureList,
      evm: { chain_id: net.evmChainId, active_precompiles: precompiles, pqc_precompiles_active: pqcActive },
      endpoints: { rest: net.rest, rpc: net.rpc, evm: net.evm, explorer: net.explorer },
    };
  },
});
