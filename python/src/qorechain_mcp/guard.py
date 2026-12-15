# SPDX-License-Identifier: Apache-2.0
"""Refuse input that looks like a secret, before anything is sent anywhere."""

from __future__ import annotations

import hashlib
import re
from importlib.resources import files
from typing import Any

from .errors import ToolError

_WORDLIST = files(__package__).joinpath("bip39_english.txt").read_text().split()
_INDEX = {w: i for i, w in enumerate(_WORDLIST)}
# A whole value that is exactly 32 bytes of hex, with or without 0x / 0X.
_HEX64_EXACT = re.compile(r"^(?:0x)?[0-9a-f]{64}$", re.IGNORECASE)
# 32 bytes of hex anywhere in the text, not part of a longer hex run.
_HEX64_ANYWHERE = re.compile(r"(?<![0-9a-f])(?:0x)?[0-9a-f]{64}(?![0-9a-f])", re.IGNORECASE)
# In a memo: any hex run of 32 bytes or more, or a base64 run of 32 bytes or more.
_LONG_HEX = re.compile(r"[0-9a-f]{64,}", re.IGNORECASE)
_LONG_BASE64 = re.compile(r"[A-Za-z0-9+/_-]{43,}={0,2}")

_MAX_FILLER = 2
_MAX_FILLER_CHECKSUM = 4
_PHRASE_LENGTHS = (24, 21, 18, 15, 12)

# Fields that carry encoded bytes (calldata, a base64 transaction).
ENCODED_FIELDS: tuple[str, ...] = ("data", "tx_base64")
# Free-text fields that end up on chain, checked with the stricter memo rule.
MEMO_FIELDS: tuple[str, ...] = ("memo",)

SECRET_WARNING = (
    "This input looks like a recovery phrase or a private key, so it was refused and not sent anywhere. "
    "No QoreChain tool needs one. Never paste a recovery phrase or private key into a tool, chat or website; "
    "if this was a real one, move the funds to a new wallet."
)


def _tokens(s: str) -> list[str]:
    return [w for w in re.split(r"[^a-z]+", s.lower()) if w]


def _positions(words: list[str]) -> list[int]:
    return [i for i, w in enumerate(words) if w in _INDEX]


def _runs(positions: list[int], max_filler: int) -> list[list[int]]:
    out: list[list[int]] = []
    cur: list[int] = []
    for p in positions:
        if cur and p - cur[-1] - 1 > max_filler:
            out.append(cur)
            cur = []
        cur.append(p)
    if cur:
        out.append(cur)
    return out


def _valid_checksum(words: list[str]) -> bool:
    bits = "".join(format(_INDEX[w], "011b") for w in words)
    cs = len(bits) // 33
    entropy = int(bits[: len(bits) - cs], 2).to_bytes((len(bits) - cs) // 8, "big")
    digest = format(hashlib.sha256(entropy).digest()[0], "08b")
    return bits[len(bits) - cs :] == digest[:cs]


def count_wordlist_words(s: str) -> int:
    return len(_positions(_tokens(s)))


def looks_like_mnemonic(s: str) -> bool:
    """12+ BIP-39 words with at most two other words between neighbours, or
    12 to 24 BIP-39 words with a valid phrase checksum and at most four."""
    words = _tokens(s)
    positions = _positions(words)
    if len(positions) < 12:
        return False
    if any(len(r) >= 12 for r in _runs(positions, _MAX_FILLER)):
        return True
    for r in _runs(positions, _MAX_FILLER_CHECKSUM):
        for n in _PHRASE_LENGTHS:
            for i in range(len(r) - n + 1):
                if _valid_checksum([words[p] for p in r[i : i + n]]):
                    return True
    return False


def looks_like_private_key_hex(s: str) -> bool:
    """32 bytes of hex (0x or 0X optional), alone or inside other text."""
    return bool(_HEX64_ANYWHERE.search(s))


def memo_looks_like_secret(s: str) -> bool:
    if _LONG_HEX.search(s):
        return True
    for m in _LONG_BASE64.findall(s):
        if re.search(r"[A-Z]", m) and re.search(r"[a-z]", m) and re.search(r"[0-9]", m):
            return True
    words = _tokens(s)
    hits = len(_positions(words))
    return hits >= 12 and hits * 2 >= len(words)


def _string_looks_like_secret(v: str, key: str | None, hash_fields: tuple[str, ...]) -> bool:
    if looks_like_mnemonic(v):
        return True
    if key in ENCODED_FIELDS:
        return bool(_HEX64_EXACT.match(v.strip()))
    if key in MEMO_FIELDS:
        return looks_like_private_key_hex(v) or memo_looks_like_secret(v)
    if count_wordlist_words(v) >= 12:
        return True
    if key is not None and key in hash_fields and _HEX64_EXACT.match(v.strip()):
        return False
    return looks_like_private_key_hex(v)


def refuse_secrets(value: Any, hash_fields: tuple[str, ...] = (), key: str | None = None, depth: int = 0) -> None:
    if depth > 8:
        return
    if isinstance(value, str):
        if _string_looks_like_secret(value, key, hash_fields):
            raise ToolError("INVALID_INPUT", SECRET_WARNING)
    elif isinstance(value, list):
        for item in value:
            refuse_secrets(item, hash_fields, key, depth + 1)
    elif isinstance(value, dict):
        for k, item in value.items():
            refuse_secrets(item, hash_fields, str(k), depth + 1)
