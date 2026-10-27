// SPDX-License-Identifier: Apache-2.0
//
// Unsigned native-lane transfer (MsgSend). Nothing here signs.

import { encodeSignDoc, encodeTxRaw, fromBase64, toBase64 } from "@qorechain/qoresign";
import { fetchPqKeyStatus } from "@qorechain/qoresign/network";
import { asRecord, asString, fetchAccount, qoresignFetch } from "./chain.js";
import { ToolError } from "./errors.js";
import { normalizeAddress, parseAmount } from "./format.js";
import { BASE_DENOM, type NetworkConfig } from "./networks.js";
import { encodeAuthInfo, encodeMsgSend, encodeTxBody, MSG_SEND_TYPE_URL } from "./proto.js";
import { quoteFee, simulate, type SimulationOutcome } from "./simulate.js";
import type { ToolContext } from "./tool.js";

export const DEFAULT_TRANSFER_GAS = 300_000n;
export const MAX_MEMO_LENGTH = 256;

export interface TransferRequest {
  from: string;
  to: string;
  amount: string;
  memo?: string;
  gasLimit?: number;
}

export interface BuiltTransfer {
  from: string;
  to: string;
  amountBase: bigint;
  memo: string;
  accountNumber: string;
  sequence: string;
  publicKeyKnown: boolean;
  pqKeyRegistered: boolean;
  spendable: bigint | undefined;
  bodyBytes: Uint8Array;
  authInfoBytes: Uint8Array;
  gasLimit: bigint;
  feeAmount: bigint;
  feeDenom: string;
  minGasPrice: string;
  simulation: SimulationOutcome | undefined;
  signDocBytes: Uint8Array;
  unsignedTxBytes: Uint8Array;
}

export async function buildTransfer(ctx: ToolContext, net: NetworkConfig, req: TransferRequest): Promise<BuiltTransfer> {
  const from = normalizeAddress(req.from, "from").bech32;
  const to = normalizeAddress(req.to, "to").bech32;
  const amountBase = parseAmount(req.amount);
  const memo = req.memo ?? "";
  if (memo.length > MAX_MEMO_LENGTH) throw new ToolError("INVALID_INPUT", `memo is limited to ${MAX_MEMO_LENGTH} characters.`);
  if (req.gasLimit !== undefined && (!Number.isInteger(req.gasLimit) || req.gasLimit < 50_000 || req.gasLimit > 10_000_000)) {
    throw new ToolError("INVALID_INPUT", "gas_limit must be a whole number between 50000 and 10000000.");
  }
  const up = ctx.upstream;
  const [account, pq, spendableRes] = await Promise.all([
    fetchAccount(up, net, from),
    fetchPqKeyStatus({ rest: net.rest, address: from, fetch: qoresignFetch(up) }).catch(() => {
      throw new ToolError("UPSTREAM_UNAVAILABLE", "The network endpoint is unavailable. Try again later.");
    }),
    up.getJson(`${net.rest}/cosmos/bank/v1beta1/spendable_balances/${from}/by_denom?denom=${BASE_DENOM}`, [404, 501]),
  ]);
  if (!account.exists) {
    throw new ToolError("NOT_FOUND", "The sending account does not exist on this network yet: it must receive funds first.");
  }
  const spendRaw = asString(asRecord(asRecord(spendableRes.body).balance).amount);
  const spendable = spendableRes.status === 200 && /^\d+$/.test(spendRaw) ? BigInt(spendRaw) : undefined;

  const bodyBytes = encodeTxBody({
    messages: [{ typeUrl: MSG_SEND_TYPE_URL, value: encodeMsgSend({ fromAddress: from, toAddress: to, amount: [{ denom: BASE_DENOM, amount: amountBase.toString() }] }) }],
    memo,
  });
  const publicKey = account.publicKey ? { typeUrl: account.publicKey.typeUrl, key: fromBase64(account.publicKey.key) } : undefined;
  const sequence = BigInt(account.sequence || "0");
  const authInfoFor = (gasLimit: bigint, feeAmount: bigint, denom: string) =>
    encodeAuthInfo({ publicKey, sequence, fee: { amount: feeAmount > 0n ? [{ denom, amount: feeAmount.toString() }] : [], gasLimit } });

  let simulation: SimulationOutcome | undefined;
  let gasLimit: bigint;
  if (req.gasLimit !== undefined) {
    gasLimit = BigInt(req.gasLimit);
  } else {
    const probe = encodeTxRaw({ bodyBytes, authInfoBytes: authInfoFor(0n, 0n, BASE_DENOM), signatures: [new Uint8Array()] });
    simulation = await simulate(ctx, net, probe, true);
    gasLimit = simulation.ok ? simulation.suggestedGasLimit : DEFAULT_TRANSFER_GAS;
  }
  const quote = await quoteFee(ctx, net, gasLimit);
  const authInfoBytes = authInfoFor(gasLimit, quote.feeAmount, quote.denom);
  const accountNumber = account.accountNumber || "0";
  return {
    from,
    to,
    amountBase,
    memo,
    accountNumber,
    sequence: sequence.toString(),
    publicKeyKnown: publicKey !== undefined,
    pqKeyRegistered: pq.registered,
    spendable,
    bodyBytes,
    authInfoBytes,
    gasLimit,
    feeAmount: quote.feeAmount,
    feeDenom: quote.denom,
    minGasPrice: quote.minGasPrice,
    simulation,
    signDocBytes: encodeSignDoc({ bodyBytes, authInfoBytes, chainId: net.chainId, accountNumber: BigInt(accountNumber) }),
    unsignedTxBytes: encodeTxRaw({ bodyBytes, authInfoBytes, signatures: [new Uint8Array()] }),
  };
}

export { toBase64 };
