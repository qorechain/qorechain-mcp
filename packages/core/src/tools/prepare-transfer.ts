// SPDX-License-Identifier: Apache-2.0

import { z } from "zod";
import { toBase64 } from "@qorechain/qoresign";
import { toDisplayAmount } from "../format.js";
import { BASE_DENOM } from "../networks.js";
import { displayFee } from "../simulate.js";
import { contextNetwork, defineTool, networkField } from "../tool.js";
import { buildTransfer, MAX_MEMO_LENGTH } from "../transfer.js";

const coin = z.object({ denom: z.string(), amount: z.string(), display: z.string() });

const output = z.object({
  network: z.string(),
  chain_id: z.string(),
  sign_mode: z.literal("SIGN_MODE_DIRECT"),
  sign_doc: z.object({
    chain_id: z.string(),
    account_number: z.string(),
    body_bytes: z.string().describe("TxBody, base64, without the ML-DSA-87 layer (the signing wallet adds it)."),
    auth_info_bytes: z.string().describe("AuthInfo, base64."),
  }),
  sign_doc_bytes: z.string().describe("Encoded SignDoc, base64."),
  unsigned_tx_base64: z.string().describe("TxRaw with an empty signature, for simulate_tx. Not broadcastable."),
  readable: z.object({
    message_type: z.string(),
    from_address: z.string(),
    to_address: z.string(),
    amount: coin,
    memo: z.string(),
    fee: coin,
    gas_limit: z.string(),
    sequence: z.string(),
    account_number: z.string(),
  }),
  checks: z.object({
    public_key_known: z.boolean().describe("False when the sender has never signed: the wallet must set its public key in auth_info."),
    pq_key_registered: z.boolean(),
    spendable_uqor: z.string().nullable(),
    covers_amount_and_fee: z.boolean().nullable(),
    simulated: z.boolean(),
    simulation_ok: z.boolean().nullable(),
    refusal: z.object({ codespace: z.string(), code: z.number(), message: z.string() }).nullable(),
  }),
  warnings: z.array(z.string()),
  next_steps: z.array(z.string()),
});

export const prepareTransfer = defineTool({
  name: "prepare_transfer",
  title: "Prepare transfer",
  description:
    "Build an UNSIGNED QoreChain native-lane transfer (MsgSend of uqor) for the sender's own wallet to review and sign. Default " +
    "network: testnet; pass network \"mainnet\" explicitly for mainnet. Reads the sender's account number, sequence and public " +
    "key, simulates to set the gas limit (including the hybrid ML-DSA-87 (FIPS 204) layer), and returns the SignDoc, a readable " +
    "summary and checks. The server never signs, never holds keys and never broadcasts.",
  inputShape: {
    network: networkField,
    from: z.string().max(512).describe("Sender, qor1... or 0x..."),
    to: z.string().max(512).describe("Recipient, qor1... or 0x..."),
    amount: z.string().max(64).describe('"1.5" or "1.5 QOR" (QOR, up to 6 decimals) or "1500000uqor".'),
    memo: z.string().max(512).optional().describe(`Optional memo, at most ${MAX_MEMO_LENGTH} characters. Never put secrets in a memo: it is public.`),
    gas_limit: z.number().int().optional().describe("Override the simulated gas limit (50000 to 10000000)."),
  },
  outputSchema: output,
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true, title: "Prepare transfer" },
  handler: async (input, ctx) => {
    const net = contextNetwork(ctx, input.network);
    const b = await buildTransfer(ctx, net, { from: input.from, to: input.to, amount: input.amount, memo: input.memo, gasLimit: input.gas_limit });
    const total = b.amountBase + (b.feeDenom === BASE_DENOM ? b.feeAmount : 0n);
    const warnings: string[] = [];
    if (net.name === "mainnet") warnings.push("This is a mainnet transfer of real QOR. Check the recipient and amount before signing.");
    if (!b.pqKeyRegistered) {
      warnings.push("The sender has no ML-DSA-87 key registered. The network requires the hybrid signature by default, so register a key first (MsgRegisterPQCKeyV2) or the transfer will be refused.");
    }
    if (!b.publicKeyKnown) warnings.push("The sender has never signed a transaction, so auth_info carries no public key; the signing wallet must set it.");
    if (b.spendable !== undefined && b.spendable < total) warnings.push("The spendable balance does not cover the amount plus the fee.");
    if (b.simulation && !b.simulation.ok && b.simulation.refusal) {
      warnings.push(`The network would refuse this transfer now: ${b.simulation.refusal.message}`);
    }
    if (b.to === b.from) warnings.push("Sender and recipient are the same address.");
    return {
      network: net.name,
      chain_id: net.chainId,
      sign_mode: "SIGN_MODE_DIRECT" as const,
      sign_doc: {
        chain_id: net.chainId,
        account_number: b.accountNumber,
        body_bytes: toBase64(b.bodyBytes),
        auth_info_bytes: toBase64(b.authInfoBytes),
      },
      sign_doc_bytes: toBase64(b.signDocBytes),
      unsigned_tx_base64: toBase64(b.unsignedTxBytes),
      readable: {
        message_type: "/cosmos.bank.v1beta1.MsgSend",
        from_address: b.from,
        to_address: b.to,
        amount: { denom: BASE_DENOM, amount: b.amountBase.toString(), display: `${toDisplayAmount(b.amountBase.toString(), BASE_DENOM)} QOR` },
        memo: b.memo,
        fee: { denom: b.feeDenom, amount: b.feeAmount.toString(), display: displayFee(b.feeAmount, b.feeDenom) },
        gas_limit: b.gasLimit.toString(),
        sequence: b.sequence,
        account_number: b.accountNumber,
      },
      checks: {
        public_key_known: b.publicKeyKnown,
        pq_key_registered: b.pqKeyRegistered,
        spendable_uqor: b.spendable === undefined ? null : b.spendable.toString(),
        covers_amount_and_fee: b.spendable === undefined ? null : b.spendable >= total,
        simulated: b.simulation !== undefined,
        simulation_ok: b.simulation ? b.simulation.ok : null,
        refusal: b.simulation?.refusal ?? null,
      },
      warnings,
      next_steps: [
        "Show the readable summary to the account owner and let them confirm it.",
        "With the QoreX wallet: pass the MsgSend from readable to window.qorex.native.signAndBroadcast; QoreX builds, signs with both keys and broadcasts, and sets its own fee.",
        "With QoreSign (a wallet or backend holding the owner's keys): signHybrid with this body_bytes, auth_info_bytes, chain_id and account_number adds the ML-DSA-87 layer and the secp256k1 signature; then broadcast the TxRaw with POST " +
          `${net.rest}/cosmos/tx/v1beta1/txs.`,
        "Then read the result with get_transaction.",
      ],
    };
  },
});
