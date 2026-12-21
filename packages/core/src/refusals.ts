// SPDX-License-Identifier: Apache-2.0
//
// Readable text for the chain refusal codes an agent meets most. The chain's
// own log is never forwarded; unknown codes get a generic sentence.

const SDK: Record<number, string> = {
  2: "The transaction could not be decoded.",
  3: "Account sequence mismatch: read the account again and rebuild the transaction.",
  4: "Unauthorized: the signature or signer does not match.",
  5: "Insufficient funds for the transfer or the fee.",
  7: "Invalid address.",
  8: "Invalid public key.",
  9: "Unknown address: the account does not exist on chain yet.",
  10: "Invalid coin amount or denomination.",
  11: "Out of gas: raise the gas limit.",
  12: "The memo is too large.",
  13: "Insufficient fee: the fee is below the minimum gas price.",
  15: "The transaction has no signatures.",
  18: "Invalid request.",
  19: "The transaction is already in the mempool.",
  21: "The transaction is too large.",
  25: "Invalid gas limit.",
  30: "The transaction timeout height has passed.",
};

const PQC: Record<number, string> = {
  8: "Classical-only transactions are not accepted from an account without an ML-DSA-87 key: register a hybrid key first (the registration itself is accepted with a classical signature).",
  20: "A hybrid signature is required: this account has a registered ML-DSA-87 key, so every transaction must carry the ML-DSA-87 layer next to the secp256k1 signature.",
  21: "The ML-DSA-87 layer did not verify: wrong key, wrong sign-bytes version, or the body changed after signing.",
  231:
    "Proof of possession missing or invalid: registering an ML-DSA-87 key needs a proof signed with that key (refused before a block, no fee). Proving a key that is already proven also fails with this code, inside a block, so the fee is charged: check possession_proven first.",
};

export function describeRefusal(codespace: string, code: number): string {
  const text = codespace === "sdk" ? SDK[code] : codespace === "pqc" ? PQC[code] : undefined;
  return text ?? `The network refused the transaction (codespace "${codespace || "unknown"}", code ${code}).`;
}

/** Codespace and code from a chain refusal log, e.g. "... codespace sdk code 5 ...". */
export function parseRefusalCodes(log: string, fallbackCode = 0): { codespace: string; code: number } {
  const m = /codespace[:= ]+([a-z0-9_]+)\s+code[:= ]+(\d+)/i.exec(log);
  if (m) return { codespace: m[1]!, code: Number(m[2]) };
  return { codespace: "", code: fallbackCode };
}

// Phrases the chain uses in refusal logs, for logs that carry no codespace.
const PHRASES: [RegExp, { codespace: string; code: number }][] = [
  [/classical fallback not allowed/i, { codespace: "pqc", code: 8 }],
  [/hybrid PQC signature required/i, { codespace: "pqc", code: 20 }],
  [/proof of possession/i, { codespace: "pqc", code: 231 }],
  [/insufficient funds/i, { codespace: "sdk", code: 5 }],
  [/out of gas/i, { codespace: "sdk", code: 11 }],
  [/account sequence mismatch/i, { codespace: "sdk", code: 3 }],
  [/insufficient fee/i, { codespace: "sdk", code: 13 }],
  [/invalid coins/i, { codespace: "sdk", code: 10 }],
  [/invalid address/i, { codespace: "sdk", code: 7 }],
  [/memo too large/i, { codespace: "sdk", code: 12 }],
  [/tx too large/i, { codespace: "sdk", code: 21 }],
  [/account .* not found|does not exist/i, { codespace: "sdk", code: 9 }],
];

export interface Refusal {
  codespace: string;
  code: number;
  message: string;
}

/** Turn a refusal log into stable fields and our own sentence. */
export function classifyRefusal(log: string, fallbackCode = 0): Refusal {
  let { codespace, code } = parseRefusalCodes(log, fallbackCode);
  if (!codespace) {
    const hit = PHRASES.find(([re]) => re.test(log));
    if (hit) ({ codespace, code } = hit[1]);
  }
  return { codespace, code, message: describeRefusal(codespace, code) };
}
