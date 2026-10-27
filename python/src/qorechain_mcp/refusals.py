# SPDX-License-Identifier: Apache-2.0
"""Readable text for common chain refusal codes. The chain's own log is never forwarded."""

from __future__ import annotations

import re

_SDK = {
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
}

_PQC = {21: "The ML-DSA-87 layer did not verify: wrong key, wrong sign-bytes version, or the body changed after signing."}

_PHRASES = [
    (re.compile(r"insufficient funds", re.I), ("sdk", 5)),
    (re.compile(r"out of gas", re.I), ("sdk", 11)),
    (re.compile(r"account sequence mismatch", re.I), ("sdk", 3)),
    (re.compile(r"insufficient fee", re.I), ("sdk", 13)),
    (re.compile(r"invalid coins", re.I), ("sdk", 10)),
    (re.compile(r"invalid address", re.I), ("sdk", 7)),
    (re.compile(r"memo too large", re.I), ("sdk", 12)),
    (re.compile(r"tx too large", re.I), ("sdk", 21)),
    (re.compile(r"account .* not found|does not exist", re.I), ("sdk", 9)),
]


def describe_refusal(codespace: str, code: int) -> str:
    text = _SDK.get(code) if codespace == "sdk" else _PQC.get(code) if codespace == "pqc" else None
    return text or f'The network refused the transaction (codespace "{codespace or "unknown"}", code {code}).'


def classify_refusal(log: str, fallback_code: int = 0) -> dict[str, object]:
    m = re.search(r"codespace[:= ]+([a-z0-9_]+)\s+code[:= ]+(\d+)", log, re.I)
    if m:
        codespace, code = m.group(1), int(m.group(2))
    else:
        codespace, code = "", fallback_code
        for rx, hit in _PHRASES:
            if rx.search(log):
                codespace, code = hit
                break
    return {"codespace": codespace, "code": code, "message": describe_refusal(codespace, code)}
