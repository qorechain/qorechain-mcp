# SPDX-License-Identifier: Apache-2.0
"""Signature classification: same classification as qorechain-explorer
(https://github.com/qorechain/qorechain-explorer, lib/chain.ts, txSecurityTier)."""

from __future__ import annotations

PQC_KEY_MGMT_TYPES = (
    "/qorechain.pqc.v1.MsgRegisterPQCKey",
    "/qorechain.pqc.v1.MsgRegisterPQCKeyV2",
    "/qorechain.pqc.v1.MsgRotatePQCKey",
)

TIER_DESCRIPTIONS = {
    "pqc": "Hybrid secp256k1 + ML-DSA-87 (FIPS 204) signature.",
    "enrollment": "Registers or rotates an ML-DSA-87 key; signed classically because the account has no key yet.",
    "shake": "Native-lane secp256k1 signature over SHAKE-256 hashed sign-bytes, without an ML-DSA-87 layer.",
    "classical": "EVM-lane transaction: keccak-256 and secp256k1, no ML-DSA-87 layer.",
}


def security_tier(pqc_layer_count: int, message_type_urls: list[str]) -> str:
    if pqc_layer_count > 0:
        return "pqc"
    if any(t in PQC_KEY_MGMT_TYPES for t in message_type_urls):
        return "enrollment"
    return "classical" if any(t.endswith("MsgEthereumTx") for t in message_type_urls) else "shake"
