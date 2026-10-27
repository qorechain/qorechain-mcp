# SPDX-License-Identifier: Apache-2.0
"""Refuse input that looks like a secret, before anything is sent anywhere."""

from __future__ import annotations

import re
from importlib.resources import files
from typing import Any

from .errors import ToolError

_BIP39 = frozenset(files(__package__).joinpath("bip39_english.txt").read_text().split())
_HEX64 = re.compile(r"^(0x)?[0-9a-fA-F]{64}$")

SECRET_WARNING = (
    "This input looks like a recovery phrase or a private key, so it was refused and not sent anywhere. "
    "No QoreChain tool needs one. Never paste a recovery phrase or private key into a tool, chat or website; "
    "if this was a real one, move the funds to a new wallet."
)


def looks_like_mnemonic(s: str) -> bool:
    words = [w for w in re.split(r"[^a-z]+", s.lower()) if w]
    if len(words) < 12:
        return False
    run = 0
    for w in words:
        run = run + 1 if w in _BIP39 else 0
        if run >= 12:
            return True
    return False


def looks_like_private_key_hex(s: str) -> bool:
    return bool(_HEX64.match(s.strip()))


def refuse_secrets(value: Any, hash_fields: tuple[str, ...] = (), key: str | None = None, depth: int = 0) -> None:
    if depth > 8:
        return
    if isinstance(value, str):
        if looks_like_mnemonic(value):
            raise ToolError("INVALID_INPUT", SECRET_WARNING)
        if looks_like_private_key_hex(value) and not (key is not None and key in hash_fields):
            raise ToolError("INVALID_INPUT", SECRET_WARNING)
    elif isinstance(value, list):
        for item in value:
            refuse_secrets(item, hash_fields, key, depth + 1)
    elif isinstance(value, dict):
        for k, item in value.items():
            refuse_secrets(item, hash_fields, str(k), depth + 1)
