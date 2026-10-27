// SPDX-License-Identifier: Apache-2.0
//
// Refuse input that looks like a secret. No tool needs a recovery phrase or a
// private key, so such input is rejected before anything is sent anywhere.

import { wordlist } from "@scure/bip39/wordlists/english.js";
import { ToolError } from "./errors.js";

const BIP39 = new Set(wordlist);
const HEX64 = /^(0x)?[0-9a-fA-F]{64}$/;

export const SECRET_WARNING =
  "This input looks like a recovery phrase or a private key, so it was refused and not sent anywhere. " +
  "No QoreChain tool needs one. Never paste a recovery phrase or private key into a tool, chat or website; " +
  "if this was a real one, move the funds to a new wallet.";

/** True when `s` contains 12 or more consecutive BIP-39 English words. */
export function looksLikeMnemonic(s: string): boolean {
  const words = s.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  if (words.length < 12) return false;
  let run = 0;
  for (const w of words) {
    run = BIP39.has(w) ? run + 1 : 0;
    if (run >= 12) return true;
  }
  return false;
}

/** True when `s` is a bare 32-byte hex value (with or without 0x). */
export function looksLikePrivateKeyHex(s: string): boolean {
  return HEX64.test(s.trim());
}

/**
 * Walk every string in `input` and throw INVALID_INPUT when one looks like a
 * secret. `hashFields` lists the keys whose value is a 32-byte hash (a
 * transaction hash), where 64 hex characters are expected.
 */
export function refuseSecrets(input: unknown, hashFields: readonly string[] = []): void {
  const visit = (v: unknown, key: string | undefined, depth: number): void => {
    if (depth > 8) return;
    if (typeof v === "string") {
      if (looksLikeMnemonic(v)) throw new ToolError("INVALID_INPUT", SECRET_WARNING);
      if (looksLikePrivateKeyHex(v) && !(key !== undefined && hashFields.includes(key))) {
        throw new ToolError("INVALID_INPUT", SECRET_WARNING);
      }
      return;
    }
    if (Array.isArray(v)) {
      for (const item of v) visit(item, key, depth + 1);
      return;
    }
    if (v !== null && typeof v === "object") {
      for (const [k, item] of Object.entries(v as Record<string, unknown>)) visit(item, k, depth + 1);
    }
  };
  visit(input, undefined, 0);
}
