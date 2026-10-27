// SPDX-License-Identifier: Apache-2.0
//
// Reading a committed transaction by its native hash or its EVM hash.

import { addressFromBytes, fromBase64 } from "@qorechain/qoresign";
import { addressOfPublicKey, asArray, asRecord, asString, publicKeyKind, type CoinOut } from "./chain.js";
import { PQC_HYBRID_SIG_TYPE } from "./classify.js";
import { ToolError } from "./errors.js";
import { coinList } from "./format.js";
import type { Upstream } from "./http.js";
import type { NetworkConfig } from "./networks.js";

export interface CommittedTx {
  hash: string;
  height: string;
  time: string;
  code: number;
  codespace: string;
  gasUsed: string;
  gasWanted: string;
  fee: CoinOut[];
  memo: string;
  messages: Record<string, unknown>[];
  messageTypeUrls: string[];
  pqcLayers: { algorithmId: string }[];
  signerInfos: { typeUrl: string; key: string; sequence: string }[];
  events: { type: string; attributes: { key: string; value: string }[] }[];
  evmHash?: string;
}

function parseTx(body: unknown): CommittedTx {
  const b = asRecord(body);
  const tx = asRecord(b.tx);
  const resp = asRecord(b.tx_response);
  const txBody = asRecord(tx.body);
  const auth = asRecord(tx.auth_info);
  const messages = asArray(txBody.messages).map(asRecord);
  const events = asArray(resp.events).map((e) => {
    const r = asRecord(e);
    return {
      type: asString(r.type),
      attributes: asArray(r.attributes).map((a) => ({ key: asString(asRecord(a).key), value: asString(asRecord(a).value) })),
    };
  });
  const evmHash = events
    .filter((e) => e.type === "ethereum_tx")
    .flatMap((e) => e.attributes)
    .find((a) => a.key === "ethereumTxHash")?.value;
  return {
    hash: asString(resp.txhash),
    height: asString(resp.height),
    time: asString(resp.timestamp),
    code: Number(resp.code ?? 0) || 0,
    codespace: asString(resp.codespace),
    gasUsed: asString(resp.gas_used),
    gasWanted: asString(resp.gas_wanted),
    fee: coinList(asRecord(auth.fee).amount),
    memo: asString(txBody.memo),
    messages,
    messageTypeUrls: messages.map((m) => asString(m["@type"])),
    pqcLayers: asArray(txBody.extension_options)
      .map(asRecord)
      .filter((e) => e["@type"] === PQC_HYBRID_SIG_TYPE)
      .map((e) => ({ algorithmId: asString(e.algorithm_id) })),
    signerInfos: asArray(auth.signer_infos).map((s) => {
      const r = asRecord(s);
      const pk = asRecord(r.public_key);
      return { typeUrl: asString(pk["@type"]), key: asString(pk.key), sequence: asString(r.sequence) };
    }),
    events,
    evmHash: evmHash || undefined,
  };
}

/**
 * Fetch a committed transaction. `hash` is 64 hex characters; when the input
 * had a 0x prefix and no native transaction has that hash, it is looked up as
 * an EVM transaction hash.
 */
export async function fetchCommittedTx(up: Upstream, net: NetworkConfig, hash: string, evmCandidate: boolean): Promise<CommittedTx> {
  const res = await up.getJson(`${net.rest}/cosmos/tx/v1beta1/txs/${hash}`, [404]);
  if (res.status === 200) return parseTx(res.body);
  if (evmCandidate) {
    const q = encodeURIComponent(`ethereum_tx.ethereumTxHash='0x${hash.toLowerCase()}'`);
    const list = await up.getJson(`${net.rest}/cosmos/tx/v1beta1/txs?query=${q}&limit=1`, [404]);
    const b = asRecord(list.body);
    const txs = asArray(b.txs);
    const resps = asArray(b.tx_responses);
    if (list.status === 200 && txs.length > 0 && resps.length > 0) return parseTx({ tx: txs[0], tx_response: resps[0] });
  }
  throw new ToolError("NOT_FOUND", "No transaction with this hash on this network.");
}

const STRING_FIELDS = [
  "from_address",
  "to_address",
  "delegator_address",
  "validator_address",
  "validator_src_address",
  "validator_dst_address",
  "sender",
  "receiver",
  "signer",
  "creator",
  "voter",
  "proposal_id",
  "option",
  "contract",
  "source_port",
  "source_channel",
  "admin",
  "granter",
  "grantee",
];

const COIN_FIELDS = ["amount", "token", "funds", "value"];

export type MessageSummary = Record<string, string | CoinOut[]>;

/** A few well-known fields of a message, picked one by one. Other fields are not returned. */
export function summarizeMessage(m: Record<string, unknown>, evmHash?: string): MessageSummary {
  const out: MessageSummary = {};
  const type = asString(m["@type"]);
  for (const k of STRING_FIELDS) {
    const v = m[k];
    if (typeof v === "string" && v.length > 0 && v.length <= 128) out[k] = v;
  }
  for (const k of COIN_FIELDS) {
    const v = m[k];
    const coins = Array.isArray(v) ? coinList(v) : v && typeof v === "object" ? coinList([v]) : [];
    if (coins.length > 0) out[k] = coins.slice(0, 20);
  }
  if (type.endsWith("MsgEthereumTx")) {
    const from = asString(m.from);
    try {
      const bytes = fromBase64(from);
      if (bytes.length === 20) {
        const a = addressFromBytes(bytes);
        out.from_address = a.bech32;
        out.from_evm_address = a.hex;
      }
    } catch {
      // not a 20-byte address
    }
    if (evmHash) out.evm_hash = evmHash;
  }
  return out;
}

export interface SignerOut {
  public_key_type: string;
  address: string | null;
}

export function signersOf(tx: CommittedTx): SignerOut[] {
  if (tx.signerInfos.length === 0) {
    const evm = tx.messages.find((m) => asString(m["@type"]).endsWith("MsgEthereumTx"));
    if (evm) {
      const s = summarizeMessage(evm);
      return [{ public_key_type: "eth_secp256k1", address: typeof s.from_address === "string" ? s.from_address : null }];
    }
  }
  return tx.signerInfos.map((s) => ({
    public_key_type: publicKeyKind(s.typeUrl),
    address: s.key ? (addressOfPublicKey(s.typeUrl, s.key) ?? null) : null,
  }));
}

/** The address the chain verified the ML-DSA-87 layer for (`pqc_verify` event), if any. */
export function pqcVerifyEventAddress(tx: CommittedTx): string | undefined {
  return tx.events
    .filter((e) => e.type === "pqc_verify")
    .flatMap((e) => e.attributes)
    .find((a) => a.key === "address")?.value;
}
