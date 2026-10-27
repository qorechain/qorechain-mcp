# SPDX-License-Identifier: Apache-2.0
"""Hybrid ML-DSA-87 (FIPS 204) layer checks, the way the network and QoreSign do them."""

from __future__ import annotations

import struct

from .proto import ALGORITHM_ML_DSA_87, ML_DSA_87_PUBLIC_KEY_LENGTH, ML_DSA_87_SIGNATURE_LENGTH, PQC_HYBRID_TYPE_URL, pqc_layers, strip_extension

V2_DOMAIN = b"qorechain-pqc-hybrid-v2"


def hybrid_sign_bytes(version: str, chain_id: str, body: bytes, auth: bytes) -> bytes:
    b0 = strip_extension(body, PQC_HYBRID_TYPE_URL)
    if version == "v1":
        return struct.pack(">I", len(b0)) + b0 + struct.pack(">I", len(auth)) + auth
    cid = chain_id.encode()
    return V2_DOMAIN + struct.pack(">Q", len(cid)) + cid + struct.pack(">I", len(b0)) + b0 + struct.pack(">I", len(auth)) + auth


def ml_dsa_87_verify(public_key: bytes, message: bytes, signature: bytes) -> bool:
    if len(public_key) != ML_DSA_87_PUBLIC_KEY_LENGTH or len(signature) != ML_DSA_87_SIGNATURE_LENGTH:
        return False
    from dilithium_py.ml_dsa import ML_DSA_87

    try:
        return bool(ML_DSA_87.verify(public_key, message, signature))
    except Exception:
        return False


def verify_pq_layer(chain_id: str, body: bytes, auth: bytes, public_key: bytes) -> tuple[bool, str | None, str | None]:
    """(valid, sign_bytes_version, reason); accepts v2 or v1 sign-bytes."""
    layers = pqc_layers(body)
    if not layers:
        return False, None, "missing"
    if len(layers) > 1:
        return False, None, "duplicated"
    layer = layers[0]
    if layer.algorithm_id != ALGORITHM_ML_DSA_87:
        return False, None, "unsupported_algorithm"
    if layer.public_key and layer.public_key != public_key:
        return False, None, "embedded_key_mismatch"
    for version in ("v2", "v1"):
        if ml_dsa_87_verify(public_key, hybrid_sign_bytes(version, chain_id, body, auth), layer.signature):
            return True, version, None
    return False, None, "invalid_signature"
