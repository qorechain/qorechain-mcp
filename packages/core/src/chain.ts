// SPDX-License-Identifier: Apache-2.0
//
// Reads shared by several tools. Each returns fields picked one by one from
// the upstream answer.

import { addressFromPublicKey, fromBase64 } from "@qorechain/qoresign";
import type { FetchLike } from "@qorechain/qoresign/network";
import { ToolError } from "./errors.js";
import { asArray, asRecord, asString, type Upstream } from "./http.js";
import type { NetworkConfig } from "./networks.js";

export interface NodeStatus {
  chainId: string;
  latestHeight: string;
  latestTime: string;
  earliestHeight: string;
  catchingUp: boolean;
}

export async function fetchStatus(up: Upstream, net: NetworkConfig): Promise<NodeStatus> {
  const res = await up.getJson(`${net.rpc}/status`);
  const result = asRecord(asRecord(res.body).result);
  const sync = asRecord(result.sync_info);
  const nodeInfo = asRecord(result.node_info);
  const latestHeight = asString(sync.latest_block_height);
  if (!latestHeight) throw new ToolError("UPSTREAM_UNAVAILABLE", "The network endpoint returned an unexpected answer.");
  return {
    chainId: asString(nodeInfo.network),
    latestHeight,
    latestTime: asString(sync.latest_block_time),
    earliestHeight: asString(sync.earliest_block_height),
    catchingUp: sync.catching_up === true,
  };
}

export interface AccountInfo {
  exists: boolean;
  type: string;
  accountNumber: string;
  sequence: string;
  publicKey?: { typeUrl: string; key: string };
}

const ACCOUNT_TYPES: Record<string, string> = {
  "/cosmos.auth.v1beta1.BaseAccount": "base",
  "/cosmos.auth.v1beta1.ModuleAccount": "module",
  "/cosmos.vesting.v1beta1.ContinuousVestingAccount": "continuous_vesting",
  "/cosmos.vesting.v1beta1.DelayedVestingAccount": "delayed_vesting",
  "/cosmos.vesting.v1beta1.PeriodicVestingAccount": "periodic_vesting",
  "/cosmos.vesting.v1beta1.PermanentLockedAccount": "permanent_locked",
};

/** Find the BaseAccount fields inside module and vesting account wrappers. */
function baseAccountOf(acc: Record<string, unknown>): Record<string, unknown> {
  if (acc.account_number !== undefined) return acc;
  const inner = asRecord(acc.base_account);
  if (inner.account_number !== undefined) return inner;
  const vest = asRecord(asRecord(acc.base_vesting_account).base_account);
  return vest;
}

export async function fetchAccount(up: Upstream, net: NetworkConfig, bech32: string): Promise<AccountInfo> {
  const res = await up.getJson(`${net.rest}/cosmos/auth/v1beta1/accounts/${bech32}`, [404]);
  if (res.status === 404) return { exists: false, type: "none", accountNumber: "", sequence: "" };
  const acc = asRecord(asRecord(res.body).account);
  const typeUrl = asString(acc["@type"]);
  const base = baseAccountOf(acc);
  const pk = asRecord(base.pub_key);
  const pkType = asString(pk["@type"]);
  const pkKey = asString(pk.key);
  return {
    exists: true,
    type: ACCOUNT_TYPES[typeUrl] ?? (typeUrl ? typeUrl.split(".").pop()!.replace(/Account$/, "").toLowerCase() || "other" : "other"),
    accountNumber: asString(base.account_number) || "0",
    sequence: asString(base.sequence) || "0",
    publicKey: pkType && pkKey ? { typeUrl: pkType, key: pkKey } : undefined,
  };
}

/** Address of a signer public key, or undefined when the key type is not a secp256k1 variant. */
export function addressOfPublicKey(typeUrl: string, keyB64: string): string | undefined {
  try {
    const key = fromBase64(keyB64);
    if (typeUrl === "/cosmos.crypto.secp256k1.PubKey") return addressFromPublicKey(key, "secp256k1").bech32;
    if (typeUrl.endsWith("ethsecp256k1.PubKey")) return addressFromPublicKey(key, "eth_secp256k1").bech32;
  } catch {
    return undefined;
  }
  return undefined;
}

/** Shorten a public key type URL for display (`/cosmos.crypto.secp256k1.PubKey` -> `secp256k1`). */
export function publicKeyKind(typeUrl: string): string {
  if (!typeUrl) return "none";
  if (typeUrl.endsWith("ethsecp256k1.PubKey")) return "eth_secp256k1";
  if (typeUrl === "/cosmos.crypto.secp256k1.PubKey") return "secp256k1";
  if (typeUrl.includes("multisig")) return "multisig";
  if (typeUrl.includes("ed25519")) return "ed25519";
  return typeUrl.split(".").slice(-2).join(".");
}

export async function fetchMinGasPrice(up: Upstream, net: NetworkConfig): Promise<{ amount: string; denom: string }> {
  const res = await up.getJson(`${net.rest}/cosmos/base/node/v1beta1/config`, [404, 501]);
  const raw = asString(asRecord(res.body).minimum_gas_price);
  const m = /^(\d+(?:\.\d+)?)([a-z][a-z0-9/]*)$/i.exec(raw.split(",")[0]?.trim() ?? "");
  if (res.status !== 200 || !m) return { amount: "0.1", denom: "uqor" };
  const amount = m[1]!.includes(".") ? m[1]!.replace(/0+$/, "").replace(/\.$/, "") : m[1]!;
  return { amount, denom: m[2]! };
}

/** ceil(gas * price) for a decimal price string. */
export function feeFor(gasLimit: bigint, price: string): bigint {
  const [whole, frac = ""] = price.split(".");
  const scale = 10n ** BigInt(frac.length);
  const num = BigInt(whole || "0") * scale + BigInt(frac || "0");
  return (gasLimit * num + scale - 1n) / scale;
}

export async function fetchAppliedPlanHeight(up: Upstream, net: NetworkConfig, name: string): Promise<string> {
  const res = await up.getJson(`${net.rest}/cosmos/upgrade/v1beta1/applied_plan/${encodeURIComponent(name)}`, [404, 501]);
  if (res.status !== 200) return "0";
  return asString(asRecord(res.body).height) || "0";
}

/** QoreSign's FetchLike, backed by the same timeouts and size limits. */
export function qoresignFetch(up: Upstream): FetchLike {
  return async (url, init) => {
    const res = await up.request(url, { method: init?.method, body: init?.body });
    return {
      ok: res.status >= 200 && res.status < 300,
      status: res.status,
      json: async () => {
        if (res.body === undefined) throw new Error("not json");
        return res.body;
      },
    };
  };
}

export interface CoinOut {
  denom: string;
  amount: string;
  display?: string;
}

export function pickString(r: Record<string, unknown>, key: string): string | undefined {
  const v = r[key];
  return typeof v === "string" || typeof v === "number" ? String(v) : undefined;
}

export { asArray, asRecord, asString };
