# SPDX-License-Identifier: Apache-2.0
"""Addresses: bech32 (qor1...), EIP-55 hex, and derivation from secp256k1 keys."""

from __future__ import annotations

from .hashing import keccak256, ripemd160, sha256

PREFIX = "qor"
_CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"
_GEN = [0x3B6A57B2, 0x26508E6D, 0x1EA119FA, 0x3D4233DD, 0x2A1462B3]


def _polymod(values: list[int]) -> int:
    chk = 1
    for v in values:
        b = chk >> 25
        chk = ((chk & 0x1FFFFFF) << 5) ^ v
        for i in range(5):
            if (b >> i) & 1:
                chk ^= _GEN[i]
    return chk


def _hrp_expand(hrp: str) -> list[int]:
    return [ord(c) >> 5 for c in hrp] + [0] + [ord(c) & 31 for c in hrp]


def _convertbits(data: bytes | list[int], frombits: int, tobits: int, pad: bool) -> list[int] | None:
    acc = 0
    bits = 0
    out: list[int] = []
    maxv = (1 << tobits) - 1
    for v in data:
        acc = (acc << frombits) | v
        bits += frombits
        while bits >= tobits:
            bits -= tobits
            out.append((acc >> bits) & maxv)
    if pad:
        if bits:
            out.append((acc << (tobits - bits)) & maxv)
    elif bits >= frombits or ((acc << (tobits - bits)) & maxv):
        return None
    return out


def bech32_encode(hrp: str, data: bytes) -> str:
    words = _convertbits(data, 8, 5, True) or []
    polymod = _polymod(_hrp_expand(hrp) + words + [0] * 6) ^ 1
    checksum = [(polymod >> 5 * (5 - i)) & 31 for i in range(6)]
    return hrp + "1" + "".join(_CHARSET[d] for d in words + checksum)


def bech32_decode(s: str) -> tuple[str, bytes]:
    if s.lower() != s and s.upper() != s:
        raise ValueError("mixed case")
    s = s.lower()
    pos = s.rfind("1")
    if pos < 1 or pos + 7 > len(s):
        raise ValueError("bad separator")
    hrp, data = s[:pos], s[pos + 1 :]
    try:
        values = [_CHARSET.index(c) for c in data]
    except ValueError:
        raise ValueError("bad character") from None
    if _polymod(_hrp_expand(hrp) + values) != 1:
        raise ValueError("bad checksum")
    decoded = _convertbits(values[:-6], 5, 8, False)
    if decoded is None:
        raise ValueError("bad padding")
    return hrp, bytes(decoded)


def checksum_hex(b: bytes) -> str:
    h = b.hex()
    digest = keccak256(h.encode()).hex()
    return "0x" + "".join(c.upper() if c.isalpha() and int(digest[i], 16) >= 8 else c for i, c in enumerate(h))


def address_from_bytes(b: bytes) -> dict[str, str]:
    if len(b) != 20:
        raise ValueError("address must be 20 bytes")
    return {"bech32": bech32_encode(PREFIX, b), "hex": checksum_hex(b)}


def parse_address(s: str) -> dict[str, str]:
    if s.startswith("0x") and len(s) == 42:
        return address_from_bytes(bytes.fromhex(s[2:]))
    hrp, data = bech32_decode(s)
    if hrp != PREFIX or len(data) != 20:
        raise ValueError("not a qor account address")
    return address_from_bytes(data)


_P = 2**256 - 2**32 - 977


def _decompress(pub: bytes) -> bytes:
    if len(pub) == 65 and pub[0] == 4:
        return pub
    if len(pub) != 33 or pub[0] not in (2, 3):
        raise ValueError("bad public key")
    x = int.from_bytes(pub[1:], "big")
    y = pow((pow(x, 3, _P) + 7) % _P, (_P + 1) // 4, _P)
    if (y * y - (pow(x, 3, _P) + 7)) % _P != 0:
        raise ValueError("not on curve")
    if (y & 1) != (pub[0] & 1):
        y = _P - y
    return b"\x04" + x.to_bytes(32, "big") + y.to_bytes(32, "big")


def _compress(pub: bytes) -> bytes:
    full = _decompress(pub)
    y = int.from_bytes(full[33:], "big")
    return bytes([2 + (y & 1)]) + full[1:33]


def address_from_public_key(pub: bytes, key_type: str) -> dict[str, str]:
    if key_type == "secp256k1":
        return address_from_bytes(ripemd160(sha256(_compress(pub))))
    return address_from_bytes(keccak256(_decompress(pub)[1:])[12:])
