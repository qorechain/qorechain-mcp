// SPDX-License-Identifier: Apache-2.0

import type { ToolDefinition } from "../tool.js";
import { getAddressInfo } from "./address.js";
import { getBlock } from "./block.js";
import { getChainInfo } from "./chain-info.js";
import { estimateFee, simulateTxTool } from "./fees.js";
import { prepareTransfer } from "./prepare-transfer.js";
import { getPqStatus } from "./pq-status.js";
import { readContract } from "./read-contract.js";
import { search } from "./search.js";
import { getStakingTiers } from "./staking-tiers.js";
import { getTransaction } from "./transaction.js";
import { getTokenHolders, requestFaucet } from "./unavailable.js";
import { getValidators } from "./validators.js";

export {
  estimateFee,
  getAddressInfo,
  getBlock,
  getChainInfo,
  getPqStatus,
  getStakingTiers,
  getTokenHolders,
  getTransaction,
  getValidators,
  prepareTransfer,
  readContract,
  requestFaucet,
  search,
  simulateTxTool as simulateTx,
};

/** Every tool, in the order clients list them. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const TOOLS: readonly ToolDefinition<any, any>[] = [
  getChainInfo,
  getBlock,
  getTransaction,
  getAddressInfo,
  getPqStatus,
  getValidators,
  getStakingTiers,
  search,
  readContract,
  estimateFee,
  simulateTxTool,
  prepareTransfer,
  getTokenHolders,
  requestFaucet,
];

export function findTool(name: string): ToolDefinition | undefined {
  return TOOLS.find((t) => t.name === name) as ToolDefinition | undefined;
}
