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
  return {
    network: net.name,
    hash: tx.hash,
    evm_hash: tx.evmHash ?? null,
    height: tx.height,
    time: tx.time,
    success: tx.code === 0,
    failure: tx.code === 0 ? null : { codespace: tx.codespace, code: tx.code, message: describeRefusal(tx.codespace, tx.code) },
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

export const getTransaction = defineTool({
  name: "get_transaction",
  title: "Transaction",
  description:
    "Read a committed QoreChain transaction (mainnet or testnet) by its native hash, or by its EVM hash (0x prefix). Returns " +
    "status, fee, memo, gas, up to 50 messages with their main fields, the signers, and the signature tier: \"pqc\" (hybrid " +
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
