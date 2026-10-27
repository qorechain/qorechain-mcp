// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { decodeResult, encodeCall } from "../abi.js";
import { ToolError } from "../errors.js";
import { normalizeAddress } from "../format.js";
import { RpcError } from "../http.js";
import { PQC_PRECOMPILES } from "../networks.js";
import { contextNetwork, defineTool, networkField, READ_ONLY } from "../tool.js";

const MAX_CALLDATA_HEX = 65_536;
const MAX_RESULT_HEX = 131_072;

const output = z.object({
  network: z.string(),
  to: z.string(),
  block: z.string(),
  calldata: z.string(),
  reverted: z.boolean(),
  revert_reason: z.string().nullable().describe("Decoded Error(string) reason, when the contract gave one."),
  result: z.string().describe("Raw return data, hex."),
  result_truncated: z.boolean(),
  decoded: z.array(z.union([z.string(), z.boolean()])).nullable(),
  notes: z.array(z.string()),
});

function decodeRevert(data: string): string | null {
  if (!/^0x08c379a0[0-9a-fA-F]*$/.test(data)) return null;
  try {
    const [reason] = decodeResult(["string"], `0x${data.slice(10)}`);
    return typeof reason === "string" ? reason.slice(0, 500) : null;
  } catch {
    return null;
  }
}

export const readContract = defineTool({
  name: "read_contract",
  title: "Read contract (eth_call)",
  description:
    "Call a view function of an EVM contract on QoreChain (mainnet chain id 9801 or testnet 9800) with eth_call only: nothing " +
    "is signed or sent and no state can change. Pass raw calldata in data, or a function signature such as " +
    "\"balanceOf(address)\" with args; add returns such as [\"uint256\"] to decode the result (static types, string and bytes). " +
    "The PQC precompiles 0x...0A01 (ML-DSA-87 verify) and 0x...0A02 (key status) are active on testnet only; on mainnet they " +
    "return empty data.",
  inputShape: {
    network: networkField,
    to: z.string().max(512).describe("Contract address, 0x... (a qor1... address is converted)."),
    data: z.string().max(MAX_CALLDATA_HEX).optional().describe("Raw calldata, 0x-prefixed hex."),
    function: z.string().max(256).optional().describe('Function signature, e.g. "balanceOf(address)".'),
    args: z.array(z.union([z.string().max(4096), z.number(), z.boolean()])).max(16).optional().describe("Arguments for function. Integers as decimal strings."),
    returns: z.array(z.string().max(16)).max(16).optional().describe('Return types to decode, e.g. ["uint256"].'),
    from: z.string().max(512).optional().describe("Optional caller address (msg.sender for the call)."),
    block: z.union([z.literal("latest"), z.number().int().nonnegative()]).optional().describe('Block number, or "latest" (default).'),
  },
  hashFields: ["args"],
  outputSchema: output,
  annotations: { ...READ_ONLY, title: "Read contract (eth_call)" },
  handler: async (input, ctx) => {
    const net = contextNetwork(ctx, input.network);
    const to = normalizeAddress(input.to, "to").hex;
    if ((input.data === undefined) === (input.function === undefined)) {
      throw new ToolError("INVALID_INPUT", "Pass exactly one of data (raw calldata) or function (with args).");
    }
    let calldata: string;
    if (input.data !== undefined) {
      if (!/^0x([0-9a-fA-F]{2})*$/.test(input.data)) throw new ToolError("INVALID_INPUT", "data must be 0x-prefixed hex with an even number of digits.");
      calldata = input.data.toLowerCase();
    } else {
      calldata = encodeCall(input.function!, input.args ?? []);
    }
    const block = input.block === undefined || input.block === "latest" ? "latest" : `0x${input.block.toString(16)}`;
    const call: Record<string, string> = { to, data: calldata };
    if (input.from) call.from = normalizeAddress(input.from, "from").hex;

    const notes: string[] = [];
    const lowerTo = to.toLowerCase();
    if (lowerTo === PQC_PRECOMPILES.verify.toLowerCase() || lowerTo === PQC_PRECOMPILES.keyStatus.toLowerCase()) {
      notes.push(
        net.name === "testnet"
          ? "This is a PQC precompile; it is active on testnet."
          : "This is a PQC precompile; it is active on testnet only, so on mainnet the call returns empty data.",
      );
    }

    let result: string;
    let reverted = false;
    let revertReason: string | null = null;
    try {
      const r = await ctx.upstream.jsonRpc(net.evm, "eth_call", [call, block]);
      result = typeof r === "string" && /^0x[0-9a-fA-F]*$/.test(r) ? r : "0x";
    } catch (err) {
      if (!(err instanceof RpcError)) throw err;
      if (err.rpcCode === 3 || /revert/i.test(err.rpcMessage)) {
        reverted = true;
        result = "0x";
        revertReason = decodeRevert(err.rpcData ?? "");
      } else {
        throw new ToolError("INVALID_INPUT", "The EVM endpoint rejected the call.");
      }
    }
    if (reverted) notes.push("The call reverted.");
    if (!reverted && result === "0x") notes.push("Empty return data: the address may have no contract code, or the function returns nothing.");

    let decoded: (string | boolean)[] | null = null;
    if (input.returns && input.returns.length > 0 && !reverted && result !== "0x") {
      try {
        decoded = decodeResult(input.returns, result);
      } catch (err) {
        if (err instanceof ToolError) notes.push(err.message);
        else throw err;
      }
    }
    return {
      network: net.name,
      to,
      block,
      calldata,
      reverted,
      revert_reason: revertReason,
      result: result.slice(0, MAX_RESULT_HEX),
      result_truncated: result.length > MAX_RESULT_HEX,
      decoded,
      notes,
    };
  },
});
