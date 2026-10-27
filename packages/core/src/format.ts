// SPDX-License-Identifier: Apache-2.0

import { parseAddress, toHex, fromBase64, toBase64 } from "@qorechain/qoresign";
import { BASE_DENOM, DISPLAY_EXPONENT } from "./networks.js";
import { ToolError } from "./errors.js";

export { toHex, fromBase64, toBase64 };

/** `1234567` uqor as `"1.234567"`. Other denoms return `undefined`. */
export function toDisplayAmount(amount: string, denom: string): string | undefined {
  if (denom !== BASE_DENOM || !/^\d+$/.test(amount)) return undefined;
  const s = amount.padStart(DISPLAY_EXPONENT + 1, "0");
  const whole = s.slice(0, -DISPLAY_EXPONENT).replace(/^0+(?=\d)/, "");
  const frac = s.slice(-DISPLAY_EXPONENT).replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole;
}

/**
 * Parse an amount: `"1.5"` or `"1.5 QOR"` (QOR, up to 6 decimals) or
 * `"1500000uqor"` (base units). Returns base units.
 */
export function parseAmount(input: string): bigint {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(qor|uqor)?\s*$/i.exec(input);
  if (!m) throw new ToolError("INVALID_INPUT", 'amount must look like "1.5", "1.5 QOR" or "1500000uqor".');
  const value = m[1]!;
  const unit = (m[2] ?? "qor").toLowerCase();
  let base: bigint;
  if (unit === "uqor") {
    if (value.includes(".")) throw new ToolError("INVALID_INPUT", "uqor amounts are whole numbers.");
    base = BigInt(value);
  } else {
    const [whole, frac = ""] = value.split(".");
    if (frac.length > DISPLAY_EXPONENT) throw new ToolError("INVALID_INPUT", "QOR has at most 6 decimals.");
    base = BigInt(whole!) * 10n ** BigInt(DISPLAY_EXPONENT) + BigInt(frac.padEnd(DISPLAY_EXPONENT, "0") || "0");
  }
  if (base <= 0n) throw new ToolError("INVALID_INPUT", "amount must be greater than zero.");
  return base;
}

export interface BothAddresses {
  bech32: string;
  hex: string;
}

/** Accept `qor1...` or `0x...` (40 hex) and return both forms. */
export function normalizeAddress(input: string, field = "address"): BothAddresses {
  const s = input.trim();
  if (!/^(qor1[02-9ac-hj-np-z]{38}|0x[0-9a-fA-F]{40})$/.test(s)) {
    throw new ToolError("INVALID_INPUT", `${field} must be a qor1... account address or a 0x... address (40 hex characters).`);
  }
  try {
    const a = parseAddress(s);
    return { bech32: a.bech32, hex: a.hex };
  } catch {
    throw new ToolError("INVALID_INPUT", `${field} is not a valid QoreChain address (bad checksum).`);
  }
}

/** Uppercase hex of a base64 value (block and validator hashes). */
export function base64ToHex(b64: string): string {
  if (!b64) return "";
  try {
    return toHex(fromBase64(b64)).toUpperCase();
  } catch {
    return "";
  }
}

/** Normalise a transaction hash to 64 uppercase hex characters (accepts 0x). */
export function normalizeTxHash(input: string): string {
  const s = input.trim();
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(s)) {
    throw new ToolError("INVALID_INPUT", "hash must be 64 hex characters (a 0x prefix is accepted).");
  }
  return s.replace(/^0x/i, "").toUpperCase();
}

export function decodeBase64Input(input: string, field: string): Uint8Array {
  const s = input.trim();
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(s) || s.length % 4 !== 0) {
    throw new ToolError("INVALID_INPUT", `${field} must be standard base64.`);
  }
  try {
    return fromBase64(s);
  } catch {
    throw new ToolError("INVALID_INPUT", `${field} must be standard base64.`);
  }
}

export function coinList(v: unknown): { denom: string; amount: string; display?: string }[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((c) => {
      const r = (c ?? {}) as Record<string, unknown>;
      const denom = typeof r.denom === "string" ? r.denom : "";
      const amount = typeof r.amount === "string" ? r.amount : "";
      const display = toDisplayAmount(amount, denom);
      return display === undefined ? { denom, amount } : { denom, amount, display: `${display} QOR` };
    })
    .filter((c) => c.denom !== "");
}
