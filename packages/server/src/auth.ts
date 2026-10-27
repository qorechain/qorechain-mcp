// SPDX-License-Identifier: Apache-2.0
//
// API keys are configured as SHA-256 hashes. A presented key is hashed and
// looked up; plaintext keys are never stored, logged or kept after the check.

const HEX64 = /^[0-9a-f]{64}$/;

export async function sha256Hex(text: string): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Normalise a configured hash: lowercase hex, optional `sha256:` prefix. Throws on anything else. */
export function normalizeKeyHash(entry: string): string {
  const h = entry.trim().replace(/^sha256:/i, "").toLowerCase();
  if (!HEX64.test(h)) throw new Error("API key hashes must be 64 hex characters (SHA-256 of the key).");
  return h;
}

/**
 * Parse the contents of an API keys file: one SHA-256 hash per line, `#`
 * starts a comment, blank lines are ignored.
 */
export function parseKeyHashes(contents: string): string[] {
  return contents
    .split(/\r?\n/)
    .map((l) => l.replace(/#.*/, "").trim())
    .filter(Boolean)
    .map(normalizeKeyHash);
}

/** The Bearer token of an Authorization header, or undefined. */
export function bearerToken(header: string | null): string | undefined {
  if (!header) return undefined;
  const m = /^Bearer\s+(\S{1,512})\s*$/i.exec(header);
  return m ? m[1] : undefined;
}
