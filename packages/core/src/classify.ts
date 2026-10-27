// SPDX-License-Identifier: Apache-2.0
//
// Signature classification of a committed transaction: same classification as
// qorechain-explorer (https://github.com/qorechain/qorechain-explorer,
// lib/chain.ts, txSecurityTier).
//
//  - "pqc":        the body carries a /qorechain.pqc.v1.PQCHybridSignature layer
//                  (hybrid secp256k1 + ML-DSA-87 (FIPS 204) signature).
//  - "enrollment": no layer, but the transaction registers or rotates an
//                  ML-DSA-87 key (a first registration is signed classically).
//  - "shake":      native-lane secp256k1 signature over sign-bytes hashed with SHAKE-256.
//  - "classical":  EVM-lane transaction (keccak-256 + secp256k1).

export type SecurityTier = "pqc" | "enrollment" | "shake" | "classical";

export const PQC_HYBRID_SIG_TYPE = "/qorechain.pqc.v1.PQCHybridSignature";

export const PQC_KEY_MGMT_TYPES: readonly string[] = [
  "/qorechain.pqc.v1.MsgRegisterPQCKey",
  "/qorechain.pqc.v1.MsgRegisterPQCKeyV2",
  "/qorechain.pqc.v1.MsgRotatePQCKey",
];

export function securityTier(args: { pqcLayerCount: number; messageTypeUrls: readonly string[] }): SecurityTier {
  if (args.pqcLayerCount > 0) return "pqc";
  if (args.messageTypeUrls.some((t) => PQC_KEY_MGMT_TYPES.includes(t))) return "enrollment";
  return args.messageTypeUrls.some((t) => t.endsWith("MsgEthereumTx")) ? "classical" : "shake";
}

export const TIER_DESCRIPTIONS: Readonly<Record<SecurityTier, string>> = {
  pqc: "Hybrid secp256k1 + ML-DSA-87 (FIPS 204) signature.",
  enrollment: "Registers or rotates an ML-DSA-87 key; signed classically because the account has no key yet.",
  shake: "Native-lane secp256k1 signature over SHAKE-256 hashed sign-bytes, without an ML-DSA-87 layer.",
  classical: "EVM-lane transaction: keccak-256 and secp256k1, no ML-DSA-87 layer.",
};
