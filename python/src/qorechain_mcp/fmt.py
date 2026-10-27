# SPDX-License-Identifier: Apache-2.0

from __future__ import annotations

import base64
import binascii
import re
from typing import Any

from .errors import ToolError
from .keys import parse_address
from .networks import BASE_DENOM, DISPLAY_EXPONENT

_ADDR = re.compile(r"^(qor1[02-9ac-hj-np-z]{38}|0x[0-9a-fA-F]{40})$")


def to_display_amount(amount: str, denom: str) -> str | None:
    if denom != BASE_DENOM or not re.fullmatch(r"\d+", amount):
        return None
    s = amount.rjust(DISPLAY_EXPONENT + 1, "0")
    whole = s[:-DISPLAY_EXPONENT].lstrip("0") or "0"
    frac = s[-DISPLAY_EXPONENT:].rstrip("0")
    return f"{whole}.{frac}" if frac else whole


def parse_amount(text: str) -> int:
    m = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*(qor|uqor)?\s*", text, re.IGNORECASE)
    if not m:
        raise ToolError("INVALID_INPUT", 'amount must look like "1.5", "1.5 QOR" or "1500000uqor".')
    value = m.group(1)
    unit = (m.group(2) or "qor").lower()
    if unit == "uqor":
        if "." in value:
            raise ToolError("INVALID_INPUT", "uqor amounts are whole numbers.")
        base = int(value)
    else:
        whole, _, frac = value.partition(".")
        if len(frac) > DISPLAY_EXPONENT:
            raise ToolError("INVALID_INPUT", "QOR has at most 6 decimals.")
        base = int(whole) * 10**DISPLAY_EXPONENT + int(frac.ljust(DISPLAY_EXPONENT, "0") or "0")
    if base <= 0:
        raise ToolError("INVALID_INPUT", "amount must be greater than zero.")
    return base


def normalize_address(text: str, field: str = "address") -> dict[str, str]:
    s = text.strip()
    if not _ADDR.match(s):
        raise ToolError("INVALID_INPUT", f"{field} must be a qor1... account address or a 0x... address (40 hex characters).")
    try:
        return parse_address(s)
    except ValueError:
        raise ToolError("INVALID_INPUT", f"{field} is not a valid QoreChain address (bad checksum).") from None


def normalize_tx_hash(text: str) -> str:
    s = text.strip()
    if not re.fullmatch(r"(0x)?[0-9a-fA-F]{64}", s):
        raise ToolError("INVALID_INPUT", "hash must be 64 hex characters (a 0x prefix is accepted).")
    return re.sub(r"^0x", "", s, flags=re.IGNORECASE).upper()


def decode_base64_input(text: str, field: str) -> bytes:
    s = text.strip()
    if not re.fullmatch(r"[A-Za-z0-9+/]+={0,2}", s) or len(s) % 4 != 0:
        raise ToolError("INVALID_INPUT", f"{field} must be standard base64.")
    try:
        return base64.b64decode(s, validate=True)
    except (binascii.Error, ValueError):
        raise ToolError("INVALID_INPUT", f"{field} must be standard base64.") from None


def b64(b: bytes) -> str:
    return base64.b64encode(b).decode()


def coin_list(v: Any) -> list[dict[str, str]]:
    if not isinstance(v, list):
        return []
    out = []
    for c in v:
        r = c if isinstance(c, dict) else {}
        denom = r.get("denom") if isinstance(r.get("denom"), str) else ""
        amount = r.get("amount") if isinstance(r.get("amount"), str) else ""
        if not denom:
            continue
        display = to_display_amount(amount, denom)
        out.append({"denom": denom, "amount": amount} if display is None else {"denom": denom, "amount": amount, "display": f"{display} QOR"})
    return out


def js_upper_hex(b: bytes) -> str:
    return b.hex().upper()
