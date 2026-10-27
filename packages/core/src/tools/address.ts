// SPDX-License-Identifier: Apache-2.0

import { fetchPqKeyStatus } from "@qorechain/qoresign/network";
import { z } from "zod";
import { asArray, asRecord, asString, fetchAccount, publicKeyKind, qoresignFetch } from "../chain.js";
import { ToolError } from "../errors.js";
import { coinList, normalizeAddress, toDisplayAmount } from "../format.js";
import { BASE_DENOM, explorerAddressUrl } from "../networks.js";
import { contextNetwork, defineTool, networkField, READ_ONLY, type ToolContext } from "../tool.js";

const MAX_BALANCES = 100;
const coin = z.object({ denom: z.string(), amount: z.string(), display: z.string().optional() });

export const addressOutput = z.object({
  network: z.string(),
  address: z.object({ bech32: z.string(), hex: z.string() }),
  exists: z.boolean().describe("False until the account has received funds or sent a transaction."),
  account_type: z.string(),
  account_number: z.string(),
  sequence: z.string(),
  public_key_type: z.string().describe("\"none\" until the account has signed a transaction."),
  balances: z.array(coin),
  balances_truncated: z.boolean(),
  staked: z.object({ amount: z.string(), display: z.string(), delegation_count: z.number() }),
  pq_key_registered: z.boolean().describe("Whether an ML-DSA-87 key is registered. Details: get_pq_status."),
  is_contract: z.boolean().describe("Whether EVM bytecode is deployed at this address."),
  explorer_url: z.string(),
});

export type AddressOutput = z.infer<typeof addressOutput>;

export async function readAddress(ctx: ToolContext, network: "mainnet" | "testnet" | undefined, input: string): Promise<AddressOutput> {
  const net = contextNetwork(ctx, network);
  const addr = normalizeAddress(input);
  const up = ctx.upstream;
  const [account, balances, delegations, pq, code] = await Promise.all([
    fetchAccount(up, net, addr.bech32),
    up.getJson(`${net.rest}/cosmos/bank/v1beta1/balances/${addr.bech32}?pagination.limit=${MAX_BALANCES + 1}`),
    up.getJson(`${net.rest}/cosmos/staking/v1beta1/delegations/${addr.bech32}?pagination.limit=200`, [404]),
    fetchPqKeyStatus({ rest: net.rest, address: addr.bech32, fetch: qoresignFetch(up) }).catch(() => {
      throw new ToolError("UPSTREAM_UNAVAILABLE", "The network endpoint is unavailable. Try again later.");
    }),
    up.jsonRpc(net.evm, "eth_getCode", [addr.hex, "latest"]).catch(() => "0x"),
  ]);
  const coins = coinList(asRecord(balances.body).balances);
  let staked = 0n;
  const dels = delegations.status === 200 ? asArray(asRecord(delegations.body).delegation_responses) : [];
  for (const d of dels) {
    const bal = asRecord(asRecord(d).balance);
    if (asString(bal.denom) === BASE_DENOM && /^\d+$/.test(asString(bal.amount))) staked += BigInt(asString(bal.amount));
  }
  return {
    network: net.name,
    address: addr,
    exists: account.exists,
    account_type: account.type,
    account_number: account.accountNumber,
    sequence: account.sequence,
    public_key_type: publicKeyKind(account.publicKey?.typeUrl ?? ""),
    balances: coins.slice(0, MAX_BALANCES),
    balances_truncated: coins.length > MAX_BALANCES,
    staked: { amount: staked.toString(), display: `${toDisplayAmount(staked.toString(), BASE_DENOM)} QOR`, delegation_count: dels.length },
    pq_key_registered: pq.registered,
    is_contract: typeof code === "string" && code !== "0x" && code.length > 2,
    explorer_url: explorerAddressUrl(net, addr.bech32),
  };
}

export const getAddressInfo = defineTool({
  name: "get_address_info",
  title: "Address",
  description:
    "Read a QoreChain account (mainnet or testnet) from a qor1... or 0x... address: both address forms, whether the account " +
    `exists, account number and sequence, up to ${MAX_BALANCES} balances (uqor shown in QOR too, 1 QOR = 10^6 uqor), staked ` +
    "amount, whether an ML-DSA-87 key is registered, and whether EVM bytecode is deployed there. Read-only.",
  inputShape: {
    network: networkField,
    address: z.string().max(512).describe("qor1... account address or 0x... address (40 hex characters)."),
  },
  outputSchema: addressOutput,
  annotations: { ...READ_ONLY, title: "Address" },
  handler: (input, ctx) => readAddress(ctx, input.network, input.address),
});
