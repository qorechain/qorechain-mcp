// SPDX-License-Identifier: Apache-2.0
//
// Refuse input that looks like a secret. No tool needs a recovery phrase or a
// private key, so such input is rejected before anything is sent anywhere.

import { validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { ToolError } from "./errors.js";

const BIP39 = new Set(wordlist);
/** A whole value that is exactly 32 bytes of hex, with or without 0x / 0X. */
const HEX64_EXACT = /^(?:0x)?[0-9a-f]{64}$/i;
/** 32 bytes of hex anywhere in the text, not part of a longer hex run. */
const HEX64_ANYWHERE = /(?<![0-9a-f])(?:0x)?[0-9a-f]{64}(?![0-9a-f])/i;
/** In a memo: any hex run of 32 bytes or more. */
const LONG_HEX = /[0-9a-f]{64,}/i;
/** In a memo: a base64 run of 32 bytes or more (43+ characters). */
const LONG_BASE64 = /[A-Za-z0-9+/_-]{43,}={0,2}/g;

/** Wordlist words that may sit between neighbours of one phrase run. */
const MAX_FILLER = 2;
/** Wider gap allowed when the words also carry a valid phrase checksum. */
const MAX_FILLER_CHECKSUM = 4;
const PHRASE_LENGTHS = [24, 21, 18, 15, 12] as const;

/** Fields that carry encoded bytes (calldata, a base64 transaction), where long hex or base64 runs are expected. */
export const ENCODED_FIELDS: readonly string[] = ["data", "tx_base64"];
/** Free-text fields that end up on chain, checked with the stricter memo rule. */
export const MEMO_FIELDS: readonly string[] = ["memo"];

export const SECRET_WARNING =
  "This input looks like a recovery phrase or a private key, so it was refused and not sent anywhere. " +
  "No QoreChain tool needs one. Never paste a recovery phrase or private key into a tool, chat or website; " +
  "if this was a real one, move the funds to a new wallet.";

function tokens(s: string): string[] {
  return s.toLowerCase().split(/[^a-z]+/).filter(Boolean);
}

/** Positions of the BIP-39 words among the words of `s`. */
function wordlistPositions(words: readonly string[]): number[] {
  const out: number[] = [];
  words.forEach((w, i) => {
    if (BIP39.has(w)) out.push(i);
  });
  return out;
}

/** Split the BIP-39 word positions into runs whose neighbours have at most `maxFiller` other words between them. */
function runs(positions: readonly number[], maxFiller: number): number[][] {
  const out: number[][] = [];
  let cur: number[] = [];
  for (const p of positions) {
    if (cur.length > 0 && p - cur[cur.length - 1]! - 1 > maxFiller) {
      out.push(cur);
      cur = [];
    }
    cur.push(p);
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

/** Number of BIP-39 English words in `s`, wherever they are. */
export function countWordlistWords(s: string): number {
  return wordlistPositions(tokens(s)).length;
}

/**
 * True when `s` holds a recovery phrase: 12 or more BIP-39 words with at most
 * two other words between neighbours, or 12 to 24 BIP-39 words with a valid
 * phrase checksum and at most four other words between neighbours.
 */
export function looksLikeMnemonic(s: string): boolean {
  const words = tokens(s);
  const positions = wordlistPositions(words);
  if (positions.length < 12) return false;
  if (runs(positions, MAX_FILLER).some((r) => r.length >= 12)) return true;
  for (const r of runs(positions, MAX_FILLER_CHECKSUM)) {
    for (const n of PHRASE_LENGTHS) {
      for (let i = 0; i + n <= r.length; i++) {
        const phrase = r.slice(i, i + n).map((p) => words[p]!).join(" ");
        if (validateMnemonic(phrase, wordlist)) return true;
      }
    }
  }
  return false;
}

/** True when `s` contains 32 bytes of hex (0x or 0X optional), alone or inside other text. */
export function looksLikePrivateKeyHex(s: string): boolean {
  return HEX64_ANYWHERE.test(s);
}

/**
 * True when a memo carries something a memo should not: a hex run of 32 bytes
 * or more, a base64 run of 32 bytes or more, or 12 or more BIP-39 words that
 * make up at least half of its words.
 */
export function memoLooksLikeSecret(s: string): boolean {
  if (LONG_HEX.test(s)) return true;
  for (const m of s.match(LONG_BASE64) ?? []) {
    // bech32 addresses are single-case; key material in base64 mixes case and digits.
    if (/[A-Z]/.test(m) && /[a-z]/.test(m) && /[0-9]/.test(m)) return true;
  }
  const words = tokens(s);
  const hits = wordlistPositions(words).length;
  return hits >= 12 && hits * 2 >= words.length;
}

function stringLooksLikeSecret(v: string, key: string | undefined, hashFields: readonly string[]): boolean {
  if (looksLikeMnemonic(v)) return true;
  if (key !== undefined && ENCODED_FIELDS.includes(key)) return HEX64_EXACT.test(v.trim());
  if (key !== undefined && MEMO_FIELDS.includes(key)) {
    return looksLikePrivateKeyHex(v) || memoLooksLikeSecret(v);
  }
  // Other fields hold addresses, hashes, amounts or queries: 12 wordlist words never belong there.
  if (countWordlistWords(v) >= 12) return true;
  if (key !== undefined && hashFields.includes(key) && HEX64_EXACT.test(v.trim())) return false;
  return looksLikePrivateKeyHex(v);
}

/**
 * Walk every string in `input` and throw INVALID_INPUT when one looks like a
 * secret. `hashFields` lists the keys whose value may be a 32-byte hash (a
 * transaction hash or a bytes32 argument), where exactly 64 hex characters are
 * expected.
 */
export function refuseSecrets(input: unknown, hashFields: readonly string[] = []): void {
  const visit = (v: unknown, key: string | undefined, depth: number): void => {
    if (depth > 8) return;
    if (typeof v === "string") {
      if (stringLooksLikeSecret(v, key, hashFields)) throw new ToolError("INVALID_INPUT", SECRET_WARNING);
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
