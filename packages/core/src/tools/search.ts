// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { asRecord } from "../chain.js";
import { ToolError } from "../errors.js";
import { contextNetwork, defineTool, networkField, READ_ONLY } from "../tool.js";
import { readAddress } from "./address.js";
import { readBlock } from "./block.js";
import { readTransaction } from "./transaction.js";
import { toValidatorItem } from "./validators.js";

const output = z.object({
  network: z.string(),
  kind: z.enum(["block", "transaction", "address", "validator"]),
  result: z.record(z.string(), z.unknown()).describe("Same shape as the output of the tool named in follow_up."),
  follow_up: z.object({ tool: z.string(), arguments: z.record(z.string(), z.unknown()) }),
});

export const search = defineTool({
  name: "search",
  title: "Search",
  description:
    "Look up anything on a QoreChain network (mainnet or testnet) from one string: a block height, a transaction hash (native, or " +
    "0x + 64 hex for an EVM hash), a qor1... or 0x... address, or a qorvaloper1... validator. Detects the kind, reads it, and " +
    "names the tool that returns the same data. Read-only.",
  inputShape: {
    network: networkField,
    query: z.string().max(512).describe("Block height, transaction hash, address or validator operator address."),
  },
  hashFields: ["query"],
  outputSchema: output,
  annotations: { ...READ_ONLY, title: "Search" },
  handler: async (input, ctx) => {
    const net = contextNetwork(ctx, input.network);
    const q = input.query.trim();
    const network = net.name;
    if (/^\d{1,19}$/.test(q)) {
      if (BigInt(q) === 0n) throw new ToolError("INVALID_INPUT", "Block heights start at 1.");
      const height = BigInt(q).toString();
      const r = await readBlock(ctx, network, height);
      return { network, kind: "block" as const, result: r, follow_up: { tool: "get_block", arguments: { network, height } } };
    }
    if (/^(0x)?[0-9a-fA-F]{64}$/.test(q)) {
      const r = await readTransaction(ctx, network, q);
      return { network, kind: "transaction" as const, result: r, follow_up: { tool: "get_transaction", arguments: { network, hash: q } } };
    }
    if (/^qorvaloper1[02-9ac-hj-np-z]{38}$/.test(q)) {
      const [res, pool] = await Promise.all([
        ctx.upstream.getJson(`${net.rest}/cosmos/staking/v1beta1/validators/${q}`, [404]),
        ctx.upstream.getJson(`${net.rest}/cosmos/staking/v1beta1/pool`),
      ]);
      if (res.status === 404) throw new ToolError("NOT_FOUND", "No validator with this operator address on this network.");
      const total = String(asRecord(asRecord(pool.body).pool).bonded_tokens ?? "0");
      const r = toValidatorItem(asRecord(asRecord(res.body).validator), total);
      return { network, kind: "validator" as const, result: r, follow_up: { tool: "get_validators", arguments: { network, status: "all" } } };
    }
    if (/^(qor1|0x)/i.test(q)) {
      const r = await readAddress(ctx, network, q);
      return { network, kind: "address" as const, result: r, follow_up: { tool: "get_address_info", arguments: { network, address: q } } };
    }
    throw new ToolError("INVALID_INPUT", "query must be a block height, a transaction hash, a qor1.../0x... address or a qorvaloper1... address.");
  },
});
