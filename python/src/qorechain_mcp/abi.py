# SPDX-License-Identifier: Apache-2.0
"""Minimal Solidity ABI encoding and decoding: static types plus string and bytes."""

from __future__ import annotations

import re
from typing import Any

from .errors import ToolError
from .hashing import keccak256

_TYPE = re.compile(
    r"^(address|bool|string|bytes|bytes([1-9]|[12]\d|3[0-2])|u?int(8|16|24|32|40|48|56|64|72|80|88|96|104|112|120|128|136|144|152|160|168|176|184|192|200|208|216|224|232|240|248|256)?)$"
)
_SIG = re.compile(r"^\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*\(([^()]*)\)\s*$")


def _from_hex(s: str, what: str) -> bytes:
    clean = s[2:] if s[:2] in ("0x", "0X") else s
    if len(clean) % 2 or not re.fullmatch(r"[0-9a-fA-F]*", clean):
        raise ToolError("INVALID_INPUT", f"{what} must be hex.")
    return bytes.fromhex(clean)


def canonical_type(t: str) -> str:
    c = "uint256" if t == "uint" else "int256" if t == "int" else t
    if not _TYPE.match(c):
        raise ToolError("INVALID_INPUT", f'ABI type "{t[:40]}" is not supported here; pass raw calldata in "data" instead.')
    return c


def parse_signature(sig: str) -> tuple[str, list[str]]:
    m = _SIG.match(sig)
    if not m:
        raise ToolError("INVALID_INPUT", 'function must look like "balanceOf(address)".')
    inner = m.group(2).strip()
    return m.group(1), [] if inner == "" else [canonical_type(t.strip()) for t in m.group(2).split(",")]


def _word(n: int) -> str:
    return format(n & ((1 << 256) - 1), "064x")


def _pad_right(b: bytes) -> str:
    h = b.hex()
    return h.ljust(((len(b) + 31) // 32) * 64, "0")


def _js_bigint(value: Any) -> int:
    if isinstance(value, bool):
        raise ValueError
    if isinstance(value, (int, float)):
        return int(value)
    s = str(value).strip()
    if s == "":
        return 0
    if re.fullmatch(r"0[xX][0-9a-fA-F]+", s):
        return int(s, 16)
    if re.fullmatch(r"[+-]?\d+", s):
        return int(s)
    raise ValueError


def _encode_static(t: str, value: Any) -> str:
    if t == "address":
        if not isinstance(value, str) or not re.fullmatch(r"0x[0-9a-fA-F]{40}", value):
            raise ToolError("INVALID_INPUT", "address arguments must be 0x followed by 40 hex characters.")
        return value[2:].lower().rjust(64, "0")
    if t == "bool":
        if value is True or value == "true":
            return _word(1)
        if value is False or value == "false":
            return _word(0)
        raise ToolError("INVALID_INPUT", "bool arguments must be true or false.")
    if t.startswith("bytes"):
        size = int(t[5:])
        b = _from_hex(value if isinstance(value, str) else str(value), f"{t} argument")
        if len(b) != size:
            raise ToolError("INVALID_INPUT", f"{t} arguments must be exactly {size} bytes.")
        return _pad_right(b)
    bits = int(re.sub(r"^u?int", "", t) or "256")
    try:
        n = _js_bigint(value)
    except ValueError:
        raise ToolError("INVALID_INPUT", f"{t} arguments must be integers (decimal or 0x hex string).") from None
    if t.startswith("u"):
        if n < 0 or n >= 1 << bits:
            raise ToolError("INVALID_INPUT", f"{t} argument out of range.")
    elif n < -(1 << (bits - 1)) or n >= 1 << (bits - 1):
        raise ToolError("INVALID_INPUT", f"{t} argument out of range.")
    return _word(n)


def encode_call(sig: str, args: list[Any]) -> str:
    name, types = parse_signature(sig)
    if len(args) != len(types):
        raise ToolError("INVALID_INPUT", f"{name} takes {len(types)} argument(s), got {len(args)}.")
    head: list[str] = []
    tail: list[str] = []
    offset = len(types) * 32
    for t, a in zip(types, args, strict=True):
        if t in ("string", "bytes"):
            b = str(a).encode() if t == "string" else _from_hex(str(a), "bytes argument")
            head.append(_word(offset))
            chunk = _word(len(b)) + _pad_right(b)
            tail.append(chunk)
            offset += len(chunk) // 2
        else:
            head.append(_encode_static(t, a))
    selector = keccak256(f"{name}({','.join(types)})".encode())[:4].hex()
    return "0x" + selector + "".join(head) + "".join(tail)


def decode_result(types: list[str], data: str) -> list[str | bool]:
    b = _from_hex(data, "return data")
    ct = [canonical_type(t) for t in types]
    if len(b) < len(ct) * 32:
        raise ToolError("INVALID_INPUT", "The return data is shorter than the declared return types.")

    def word(off: int) -> bytes:
        if off + 32 > len(b):
            raise ToolError("INVALID_INPUT", "The return data does not match the declared return types.")
        return b[off : off + 32]

    out: list[str | bool] = []
    for i, t in enumerate(ct):
        w = word(i * 32)
        n = int.from_bytes(w, "big")
        if t == "address":
            out.append("0x" + w[12:].hex())
        elif t == "bool":
            out.append(n != 0)
        elif t in ("string", "bytes"):
            off = n
            ln = int.from_bytes(word(off), "big")
            if off + 32 + ln > len(b):
                raise ToolError("INVALID_INPUT", "The return data does not match the declared return types.")
            body = b[off + 32 : off + 32 + ln]
            out.append(body.decode("utf-8", "replace") if t == "string" else "0x" + body.hex())
        elif t.startswith("bytes"):
            out.append("0x" + w[: int(t[5:])].hex())
        else:
            if t.startswith("int"):
                bits = int(t[3:] or "256")
                n &= (1 << bits) - 1
                if n >= 1 << (bits - 1):
                    n -= 1 << bits
            out.append(str(n))
    return out
