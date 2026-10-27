// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { ToolError } from "../errors.js";
import { decodeBase64Input } from "../format.js";
import { displayFee, quoteFee, simulate } from "../simulate.js";
import { contextNetwork, defineTool, networkField, READ_ONLY } from "../tool.js";
import { buildTransfer } from "../transfer.js";

const refusal = z.object({ codespace: z.string(), code: z.number(), message: z.string() });

const MAX_TX_BASE64 = 262_144;

const txField = z
  .string()
  .max(MAX_TX_BASE64)
  .describe("Encoded TxRaw in base64 (signed or unsigned), e.g. unsigned_tx_base64 from prepare_transfer.");

const placeholderField = z
  .boolean()
  .optional()
  .describe(
    "Default true: when the body has no ML-DSA-87 layer, simulate with a placeholder layer of the right size so the gas includes the layer the wallet adds when signing. The placeholder is never broadcast.",
  );

const simulateOutput = z.object({
  network: z.string(),
  ok: z.boolean().describe("False when the network would refuse the transaction; see refusal."),
  refusal: refusal.nullable(),
  gas_used: z.string(),
  suggested_gas_limit: z.string(),
  exact_simulation: z.boolean(),
  pqc_layer_present: z.boolean(),
  pqc_placeholder_added: z.boolean(),
  balance_deltas: z.array(z.object({ address: z.string(), denom: z.string(), delta: z.string() })).describe("Net balance change per address and denom (negative = spent)."),
  event_types: z.array(z.string()),
});

export const simulateTxTool = defineTool({
  name: "simulate_tx",
  title: "Simulate transaction",
  description:
    "Simulate an encoded QoreChain native-lane transaction (mainnet or testnet) without broadcasting it. Returns gas used, the " +
    "gas limit to sign with (exact rule from chain v3.2.5, with a margin on older chains), the balance change per address, and a " +
    "decoded refusal when the network would reject it. Nothing is signed or broadcast.",
  inputShape: { network: networkField, tx_base64: txField, assume_pqc_layer: placeholderField },
  outputSchema: simulateOutput,
  annotations: { ...READ_ONLY, title: "Simulate transaction" },
  handler: async (input, ctx) => {
    const net = contextNetwork(ctx, input.network);
    const bytes = decodeBase64Input(input.tx_base64, "tx_base64");
    const r = await simulate(ctx, net, bytes, input.assume_pqc_layer ?? true);
    return {
      network: net.name,
      ok: r.ok,
      refusal: r.refusal ?? null,
      gas_used: r.gasUsed.toString(),
      suggested_gas_limit: r.suggestedGasLimit.toString(),
      exact_simulation: r.exactSimulation,
      pqc_layer_present: r.pqcLayerCount > 0,
      pqc_placeholder_added: r.placeholderAdded,
      balance_deltas: r.balanceDeltas,
      event_types: r.eventTypes,
    };
  },
});

const feeOutput = z.object({
  network: z.string(),
  ok: z.boolean(),
  refusal: refusal.nullable(),
  gas_used: z.string(),
  gas_limit: z.string(),
  min_gas_price: z.string().describe("uqor per gas unit."),
  fee: z.object({ denom: z.string(), amount: z.string(), display: z.string() }),
  exact_simulation: z.boolean(),
  includes_pqc_layer: z.boolean(),
});

export const estimateFee = defineTool({
  name: "estimate_fee",
  title: "Estimate fee",
  description:
    "Estimate the fee of a QoreChain native-lane transaction (mainnet or testnet): simulate it, take the suggested gas limit and " +
    "multiply by the network's minimum gas price (fee = gas limit x price, in uqor). Pass either an encoded transaction or a " +
    "simple transfer. The estimate includes the hybrid ML-DSA-87 (FIPS 204) layer. Nothing is signed or broadcast.",
  inputShape: {
    network: networkField,
    tx_base64: txField.optional(),
    transfer: z
      .object({
        from: z.string().max(512),
        to: z.string().max(512),
        amount: z.string().max(64).describe('"1.5" or "1.5 QOR" (QOR) or "1500000uqor".'),
      })
      .optional()
      .describe("A transfer to estimate instead of tx_base64."),
  },
  outputSchema: feeOutput,
  annotations: { ...READ_ONLY, title: "Estimate fee" },
  handler: async (input, ctx) => {
    const net = contextNetwork(ctx, input.network);
    if ((input.tx_base64 === undefined) === (input.transfer === undefined)) {
      throw new ToolError("INVALID_INPUT", "Pass exactly one of tx_base64 or transfer.");
    }
    let sim;
    if (input.tx_base64 !== undefined) {
      sim = await simulate(ctx, net, decodeBase64Input(input.tx_base64, "tx_base64"), true);
    } else {
      const built = await buildTransfer(ctx, net, input.transfer!);
      sim = built.simulation!;
    }
    const gasLimit = sim.ok ? sim.suggestedGasLimit : 0n;
    const quote = await quoteFee(ctx, net, gasLimit);
    return {
      network: net.name,
      ok: sim.ok,
      refusal: sim.refusal ?? null,
      gas_used: sim.gasUsed.toString(),
      gas_limit: gasLimit.toString(),
      min_gas_price: quote.minGasPrice,
      fee: { denom: quote.denom, amount: quote.feeAmount.toString(), display: displayFee(quote.feeAmount, quote.denom) },
      exact_simulation: sim.exactSimulation,
      includes_pqc_layer: sim.placeholderAdded || sim.pqcLayerCount > 0,
    };
  },
});
