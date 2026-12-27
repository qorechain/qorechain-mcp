// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { securityTier, TIER_DESCRIPTIONS } from "../classify.js";
import { normalizeTxHash } from "../format.js";
import { explorerTxUrl } from "../networks.js";
import { describeRefusal } from "../refusals.js";
import { contextNetwork, defineTool, networkField, READ_ONLY, type ToolContext } from "../tool.js";
import { fetchCommittedTx, signersOf, summarizeMessage } from "../tx.js";

const coin = z.object({ denom: z.string(), amount: z.string(), display: z.string().optional() });

export const transactionOutput = z.object({
  network: z.string(),
  hash: z.string(),
  evm_hash: z.string().nullable(),
  height: z.string(),
  time: z.string(),
  success: z.boolean(),
  failure: z.object({ codespace: z.string(), code: z.number(), message: z.string() }).nullable(),
  execution_failures: z.array(
    z.object({ msg_index: z.number().nullable(), lane: z.string(), nonce: z.string(), reason: z.string() }),
  ),
  gas_used: z.string(),
  gas_wanted: z.string(),
  fee: z.array(coin),
  memo: z.string(),
  message_count: z.number(),
  messages: z.array(z.object({ type_url: z.string(), fields: z.record(z.string(), z.union([z.string(), z.array(coin)])) })),
  signers: z.array(z.object({ public_key_type: z.string(), address: z.string().nullable() })),
  security: z.object({
    tier: z.enum(["pqc", "enrollment", "shake", "classical"]),
    description: z.string(),
    pqc_layer_count: z.number(),
  }),
  explorer_url: z.string(),
});

export type TransactionOutput = z.infer<typeof transactionOutput>;

const MAX_MESSAGES = 50;

export async function readTransaction(ctx: ToolContext, network: "mainnet" | "testnet" | undefined, hashInput: string): Promise<TransactionOutput> {
  const net = contextNetwork(ctx, network);
  const hash = normalizeTxHash(hashInput);
  const tx = await fetchCommittedTx(ctx.upstream, net, hash, /^0x/i.test(hashInput.trim()));
  const tier = securityTier({ pqcLayerCount: tx.pqcLayers.length, messageTypeUrls: tx.messageTypeUrls });
  const executionFailures = authenticatorExecutionFailures(tx.events);
  let failure: TransactionOutput["failure"] = null;
  if (tx.code !== 0) {
    failure = { codespace: tx.codespace, code: tx.code, message: describeRefusal(tx.codespace, tx.code) };
  } else if (executionFailures.length > 0) {
    failure = {
      codespace: "abstractaccount",
      code: 0,
      message:
        "The transaction was included, but the linked-key execution in it was refused: " +
        executionFailures.map((f) => f.reason).join("; ") +
        ". Its nonce is consumed, so the same signature cannot be relayed again.",
    };
  } else if (tx.events.some((e) =>
    e.type === "ethereum_tx" && e.attributes.some((a) => a.key === "ethereumTxFailed" && a.value.trim() !== ""),
  )) {
    // The failure may follow a hash-only event. Do not relay arbitrary VM error text.
    failure = { codespace: "evm", code: 0, message: "The transaction was included, but EVM execution failed." };
  }
  return {
    network: net.name,
    hash: tx.hash,
    evm_hash: tx.evmHash ?? null,
    height: tx.height,
    time: tx.time,
    success: failure === null,
    failure,
    execution_failures: executionFailures,
    gas_used: tx.gasUsed,
    gas_wanted: tx.gasWanted,
    fee: tx.fee,
    memo: tx.memo,
    message_count: tx.messages.length,
    messages: tx.messages.slice(0, MAX_MESSAGES).map((m) => ({
      type_url: typeof m["@type"] === "string" ? m["@type"] : "",
      fields: summarizeMessage(m, tx.evmHash),
    })),
    signers: signersOf(tx),
    security: { tier, description: TIER_DESCRIPTIONS[tier], pqc_layer_count: tx.pqcLayers.length },
    explorer_url: explorerTxUrl(net, tx.hash),
  };
}

/**
 * Linked-key executions (MsgExecuteEVM / MsgExecuteCosmos) that the chain
 * refused inside a transaction that itself succeeded (code 0). From chain
 * v3.2.8 such a refusal consumes the nonce and is reported only by the
 * abstractaccount_execution_failed event.
 */
export function authenticatorExecutionFailures(
  events: { type: string; attributes: { key: string; value: string }[] }[],
): { msg_index: number | null; lane: string; nonce: string; reason: string }[] {
  return events
    .filter((e) => e.type === "abstractaccount_execution_failed")
    .map((e) => {
      const a = (k: string) => e.attributes.find((x) => x.key === k)?.value ?? "";
      const idx = a("msg_index");
      return { msg_index: idx === "" ? null : Number(idx), lane: a("lane"), nonce: a("nonce"), reason: a("reason") };
    });
}

export const getTransaction = defineTool({
  name: "get_transaction",
  title: "Transaction",
  description:
    "Read a committed QoreChain transaction (mainnet or testnet) by its native hash, or by its EVM hash (0x prefix). Returns " +
    "status (success is false for a failed transaction, a failed EVM call, or a refused linked-key execution). Only linked-key refusals are " +
    "listed in execution_failures. Also returns fee, memo, gas, up to 50 messages with their main fields, the signers, and the signature tier: \"pqc\" (hybrid " +
    "secp256k1 + ML-DSA-87 (FIPS 204) signature), \"enrollment\" (registers an ML-DSA-87 key), \"shake\" (native lane without " +
    "the ML-DSA-87 layer) or \"classical\" (EVM lane). To check that the ML-DSA-87 layer verifies, use get_pq_status. Read-only.",
  inputShape: {
    network: networkField,
    hash: z.string().max(80).describe("Transaction hash: 64 hex characters, or 0x + 64 hex for an EVM transaction hash."),
  },
  hashFields: ["hash"],
  outputSchema: transactionOutput,
  annotations: { ...READ_ONLY, title: "Transaction" },
  handler: (input, ctx) => readTransaction(ctx, input.network, input.hash),
});
