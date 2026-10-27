// SPDX-License-Identifier: Apache-2.0
//
// Simulation through QoreSign, with an optional placeholder ML-DSA-87 layer so
// the gas includes the cost of the layer the wallet adds when it signs.

import {
  appendExtension,
  decodeTxRaw,
  encodePqcHybridSignature,
  encodeTxRaw,
  isQoreSignError,
  ML_DSA_87_SIGNATURE_LENGTH,
  ALGORITHM_ML_DSA_87,
  PQC_HYBRID_TYPE_URL,
  pqcLayers,
} from "@qorechain/qoresign";
import { simulateTx, suggestGasLimit } from "@qorechain/qoresign/network";
import { fetchAppliedPlanHeight, fetchMinGasPrice, feeFor, qoresignFetch } from "./chain.js";
import { ToolError } from "./errors.js";
import { toDisplayAmount } from "./format.js";
import type { NetworkConfig } from "./networks.js";
import { classifyRefusal, type Refusal } from "./refusals.js";
import type { ToolContext } from "./tool.js";

const CLASSICAL_SIGNATURE_LENGTH = 64;

export interface SimulationOutcome {
  ok: boolean;
  gasUsed: bigint;
  suggestedGasLimit: bigint;
  exactSimulation: boolean;
  placeholderAdded: boolean;
  pqcLayerCount: number;
  balanceDeltas: { address: string; denom: string; delta: string }[];
  eventTypes: string[];
  refusal?: Refusal;
}

/** Add size-correct placeholders where the transaction has no signatures yet. */
export function withPlaceholders(txBytes: Uint8Array, addPqcLayer: boolean): { txBytes: Uint8Array; placeholderAdded: boolean; pqcLayerCount: number } {
  let parts;
  try {
    parts = decodeTxRaw(txBytes);
  } catch {
    throw new ToolError("INVALID_INPUT", "The transaction bytes are not an encoded TxRaw.");
  }
  if (parts.bodyBytes.length === 0 || parts.authInfoBytes.length === 0) {
    throw new ToolError("INVALID_INPUT", "The transaction bytes are not an encoded TxRaw (body or auth info missing).");
  }
  let layers: number;
  try {
    layers = pqcLayers(parts.bodyBytes).length;
  } catch {
    throw new ToolError("INVALID_INPUT", "The transaction body could not be decoded.");
  }
  let body = parts.bodyBytes;
  let added = false;
  if (addPqcLayer && layers === 0) {
    body = appendExtension(body, {
      typeUrl: PQC_HYBRID_TYPE_URL,
      value: encodePqcHybridSignature({ algorithmId: ALGORITHM_ML_DSA_87, signature: new Uint8Array(ML_DSA_87_SIGNATURE_LENGTH) }),
    });
    added = true;
  }
  const signatures = parts.signatures.length === 0 ? [new Uint8Array(CLASSICAL_SIGNATURE_LENGTH)] : parts.signatures.map((s) => (s.length === 0 ? new Uint8Array(CLASSICAL_SIGNATURE_LENGTH) : s));
  return { txBytes: encodeTxRaw({ bodyBytes: body, authInfoBytes: parts.authInfoBytes, signatures }), placeholderAdded: added, pqcLayerCount: layers };
}

export async function simulate(ctx: ToolContext, net: NetworkConfig, txBytes: Uint8Array, addPqcLayer: boolean): Promise<SimulationOutcome> {
  const prepared = withPlaceholders(txBytes, addPqcLayer);
  const exact = (await fetchAppliedPlanHeight(ctx.upstream, net, "v3.2.5")) !== "0";
  try {
    const r = await simulateTx({ rest: net.rest, txBytes: prepared.txBytes, exactSimulation: exact, fetch: qoresignFetch(ctx.upstream) });
    const deltas: SimulationOutcome["balanceDeltas"] = [];
    for (const [address, byDenom] of Object.entries(r.balanceDeltas)) {
      for (const [denom, delta] of Object.entries(byDenom)) {
        if (delta !== 0n) deltas.push({ address, denom, delta: delta.toString() });
      }
    }
    return {
      ok: true,
      gasUsed: r.gasUsed,
      suggestedGasLimit: r.suggestedGasLimit,
      exactSimulation: exact,
      placeholderAdded: prepared.placeholderAdded,
      pqcLayerCount: prepared.pqcLayerCount,
      balanceDeltas: deltas.slice(0, 100),
      eventTypes: [...new Set(r.events.map((e) => e.type))].slice(0, 50),
    };
  } catch (err) {
    if (isQoreSignError(err) && err.code === "SIMULATION_FAILED") {
      const d = (err.details ?? {}) as Record<string, unknown>;
      const log = typeof d.log === "string" ? d.log : "";
      const code = typeof d.code === "number" ? d.code : 0;
      return {
        ok: false,
        gasUsed: 0n,
        suggestedGasLimit: 0n,
        exactSimulation: exact,
        placeholderAdded: prepared.placeholderAdded,
        pqcLayerCount: prepared.pqcLayerCount,
        balanceDeltas: [],
        eventTypes: [],
        refusal: classifyRefusal(log, code),
      };
    }
    throw new ToolError("UPSTREAM_UNAVAILABLE", "The network endpoint is unavailable. Try again later.");
  }
}

export interface FeeQuote {
  gasLimit: bigint;
  minGasPrice: string;
  feeAmount: bigint;
  denom: string;
}

export async function quoteFee(ctx: ToolContext, net: NetworkConfig, gasLimit: bigint): Promise<FeeQuote> {
  const price = await fetchMinGasPrice(ctx.upstream, net);
  return { gasLimit, minGasPrice: price.amount, feeAmount: feeFor(gasLimit, price.amount), denom: price.denom };
}

export function displayFee(amount: bigint, denom: string): string {
  const d = toDisplayAmount(amount.toString(), denom);
  return d === undefined ? `${amount}${denom}` : `${d} QOR`;
}

export { suggestGasLimit };
