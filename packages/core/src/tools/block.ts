// SPDX-License-Identifier: Apache-2.0

import { sha256 } from "@noble/hashes/sha2.js";
import { z } from "zod";
import { asArray, asRecord, asString, fetchStatus } from "../chain.js";
import { ToolError } from "../errors.js";
import { fromBase64, toHex } from "../format.js";
import { explorerBlockUrl } from "../networks.js";
import { contextNetwork, defineTool, networkField, READ_ONLY, type ToolContext } from "../tool.js";

const MAX_HASHES = 100;

const hexOrEmpty = (s: string) => (/^[0-9A-Fa-f]*$/.test(s) ? s.toUpperCase() : "");

export const blockOutput = z.object({
  network: z.string(),
  height: z.string(),
  hash: z.string(),
  time: z.string(),
  chain_id: z.string(),
  proposer_address: z.string().describe("Consensus address of the proposer, hex."),
  tx_count: z.number(),
  tx_hashes: z.array(z.string()).describe(`Transaction hashes, at most ${MAX_HASHES}.`),
  tx_hashes_truncated: z.boolean(),
  explorer_url: z.string(),
});

export type BlockOutput = z.infer<typeof blockOutput>;

export async function readBlock(ctx: ToolContext, network: "mainnet" | "testnet" | undefined, height?: string): Promise<BlockOutput> {
  const net = contextNetwork(ctx, network);
  const status = await fetchStatus(ctx.upstream, net);
  if (height !== undefined) {
    if (BigInt(height) > BigInt(status.latestHeight)) {
      throw new ToolError("NOT_FOUND", `Height ${height} is above the latest block (${status.latestHeight}).`);
    }
    if (status.earliestHeight && BigInt(height) < BigInt(status.earliestHeight)) {
      throw new ToolError("NOT_FOUND", `Height ${height} is pruned on this node; the lowest available height is ${status.earliestHeight}.`, {
        earliest_available_height: status.earliestHeight,
      });
    }
  }
  const res = await ctx.upstream.getJson(`${net.rpc}/block${height === undefined ? "" : `?height=${height}`}`);
  const result = asRecord(asRecord(res.body).result);
  const block = asRecord(result.block);
  const header = asRecord(block.header);
  const txs = asArray(asRecord(block.data).txs).map(asString);
  const hashes = txs.slice(0, MAX_HASHES).map((t) => {
    try {
      return toHex(sha256(fromBase64(t))).toUpperCase();
    } catch {
      return "";
    }
  });
  const h = asString(header.height);
  return {
    network: net.name,
    height: h,
    hash: hexOrEmpty(asString(asRecord(result.block_id).hash)),
    time: asString(header.time),
    chain_id: asString(header.chain_id),
    proposer_address: hexOrEmpty(asString(header.proposer_address)),
    tx_count: txs.length,
    tx_hashes: hashes.filter(Boolean),
    tx_hashes_truncated: txs.length > MAX_HASHES,
    explorer_url: explorerBlockUrl(net, h),
  };
}

export const getBlock = defineTool({
  name: "get_block",
  title: "Block",
  description:
    "Read one block of a QoreChain network (mainnet or testnet) by height, or the latest block: hash, time, proposer, " +
    `transaction count and up to ${MAX_HASHES} transaction hashes. Testnet nodes prune old blocks; a pruned height returns ` +
    "NOT_FOUND with the lowest available height. Read-only.",
  inputShape: {
    network: networkField,
    height: z
      .union([z.string().max(20), z.number().int().nonnegative()])
      .optional()
      .describe("Block height. Omit for the latest block."),
  },
  outputSchema: blockOutput,
  annotations: { ...READ_ONLY, title: "Block" },
  handler: async (input, ctx) => {
    let height: string | undefined;
    if (input.height !== undefined) {
      height = String(input.height).trim();
      if (!/^\d{1,19}$/.test(height) || BigInt(height) === 0n) throw new ToolError("INVALID_INPUT", "height must be a positive whole number.");
      height = BigInt(height).toString();
    }
    return readBlock(ctx, input.network, height);
  },
});
