# SPDX-License-Identifier: Apache-2.0
"""Minimal protobuf wire handling for TxRaw, TxBody, AuthInfo, Any, SignDoc and
the PQC hybrid signature extension (same encoding as QoreSign)."""

from __future__ import annotations

from dataclasses import dataclass

from .errors import ToolError

PQC_HYBRID_TYPE_URL = "/qorechain.pqc.v1.PQCHybridSignature"
TXBODY_EXTENSION_OPTIONS = 1023
ALGORITHM_ML_DSA_87 = 1
ML_DSA_87_SIGNATURE_LENGTH = 4627
ML_DSA_87_PUBLIC_KEY_LENGTH = 2592
SIGN_MODE_DIRECT = 1
MSG_SEND_TYPE_URL = "/cosmos.bank.v1beta1.MsgSend"


class Malformed(Exception):
    pass


@dataclass
class Field:
    field: int
    wire: int
    raw: bytes
    data: bytes | None = None
    varint: int | None = None


def _read_varint(buf: bytes, pos: int) -> tuple[int, int]:
    result = 0
    shift = 0
    for _ in range(10):
        if pos >= len(buf):
            raise Malformed("truncated varint")
        b = buf[pos]
        pos += 1
        result |= (b & 0x7F) << shift
        if not b & 0x80:
            return result, pos
        shift += 7
    raise Malformed("varint too long")


def read_fields(buf: bytes) -> list[Field]:
    out: list[Field] = []
    pos = 0
    while pos < len(buf):
        start = pos
        tag, pos = _read_varint(buf, pos)
        field, wire = tag >> 3, tag & 7
        if field == 0:
            raise Malformed("field 0")
        f = Field(field, wire, b"")
        if wire == 0:
            f.varint, pos = _read_varint(buf, pos)
        elif wire == 1:
            pos += 8
        elif wire == 2:
            ln, pos = _read_varint(buf, pos)
            if pos + ln > len(buf):
                raise Malformed("truncated")
            f.data = bytes(buf[pos : pos + ln])
            pos += ln
        elif wire == 5:
            pos += 4
        else:
            raise Malformed("wire type")
        if pos > len(buf):
            raise Malformed("truncated")
        f.raw = bytes(buf[start:pos])
        out.append(f)
    return out


def varint(v: int) -> bytes:
    out = bytearray()
    while v > 0x7F:
        out.append((v & 0x7F) | 0x80)
        v >>= 7
    out.append(v)
    return bytes(out)


def tag(field: int, wire: int) -> bytes:
    return varint((field << 3) | wire)


def bytes_field(field: int, value: bytes) -> bytes:
    """Length-delimited field, written even when empty."""
    return tag(field, 2) + varint(len(value)) + value


def len_field(field: int, value: bytes) -> bytes:
    """Length-delimited field, omitted when empty (proto3, as QoreSign writes it)."""
    return bytes_field(field, value) if value else b""


def string_field(field: int, value: str) -> bytes:
    return len_field(field, value.encode())


def uint_field(field: int, value: int) -> bytes:
    return tag(field, 0) + varint(value) if value else b""


def encode_any(type_url: str, value: bytes) -> bytes:
    return string_field(1, type_url) + len_field(2, value)


def decode_any(buf: bytes) -> tuple[str, bytes]:
    type_url, value = "", b""
    for f in read_fields(buf):
        if f.wire == 2 and f.data is not None:
            if f.field == 1:
                type_url = f.data.decode("utf-8")
            elif f.field == 2:
                value = f.data
    return type_url, value


def decode_tx_raw(buf: bytes) -> tuple[bytes, bytes, list[bytes]]:
    body, auth, sigs = b"", b"", []
    for f in read_fields(buf):
        if f.wire != 2 or f.data is None:
            continue
        if f.field == 1:
            body = f.data
        elif f.field == 2:
            auth = f.data
        elif f.field == 3:
            sigs.append(f.data)
    return body, auth, sigs


def encode_tx_raw(body: bytes, auth: bytes, sigs: list[bytes]) -> bytes:
    return len_field(1, body) + len_field(2, auth) + b"".join(tag(3, 2) + varint(len(s)) + s for s in sigs)


def encode_sign_doc(body: bytes, auth: bytes, chain_id: str, account_number: int) -> bytes:
    return len_field(1, body) + len_field(2, auth) + string_field(3, chain_id) + uint_field(4, account_number)


def body_extensions(body: bytes) -> list[tuple[str, bytes]]:
    return [decode_any(f.data) for f in read_fields(body) if f.field == TXBODY_EXTENSION_OPTIONS and f.wire == 2 and f.data is not None]


def strip_extension(body: bytes, type_url: str) -> bytes:
    kept = [f for f in read_fields(body) if not (f.field == TXBODY_EXTENSION_OPTIONS and f.wire == 2 and f.data is not None and decode_any(f.data)[0] == type_url)]
    return b"".join(f.raw for f in kept)


def append_extension(body: bytes, type_url: str, value: bytes) -> bytes:
    fields = read_fields(body)
    encoded = len_field(TXBODY_EXTENSION_OPTIONS, encode_any(type_url, value))
    at = next((i for i, f in enumerate(fields) if f.field > TXBODY_EXTENSION_OPTIONS), None)
    before = fields if at is None else fields[:at]
    after = [] if at is None else fields[at:]
    return b"".join(f.raw for f in before) + encoded + b"".join(f.raw for f in after)


@dataclass
class PqcLayer:
    algorithm_id: int
    signature: bytes
    public_key: bytes | None


def encode_pqc_hybrid_signature(algorithm_id: int, signature: bytes, public_key: bytes | None = None) -> bytes:
    return uint_field(1, algorithm_id) + len_field(2, signature) + (len_field(3, public_key) if public_key else b"")


def pqc_layers(body: bytes) -> list[PqcLayer]:
    out = []
    for type_url, value in body_extensions(body):
        if type_url != PQC_HYBRID_TYPE_URL:
            continue
        layer = PqcLayer(0, b"", None)
        for f in read_fields(value):
            if f.field == 1 and f.wire == 0:
                layer.algorithm_id = f.varint or 0
            elif f.field == 2 and f.wire == 2:
                layer.signature = f.data or b""
            elif f.field == 3 and f.wire == 2:
                layer.public_key = f.data
        out.append(layer)
    return out


def encode_msg_send(from_address: str, to_address: str, amount: list[tuple[str, str]]) -> bytes:
    return string_field(1, from_address) + string_field(2, to_address) + b"".join(bytes_field(3, string_field(1, d) + string_field(2, a)) for d, a in amount)


def encode_tx_body(messages: list[tuple[str, bytes]], memo: str = "") -> bytes:
    return b"".join(bytes_field(1, encode_any(t, v)) for t, v in messages) + string_field(2, memo)


def encode_auth_info(public_key: tuple[str, bytes] | None, sequence: int, fee: list[tuple[str, str]], gas_limit: int) -> bytes:
    pk = bytes_field(1, encode_any(public_key[0], bytes_field(1, public_key[1]))) if public_key else b""
    mode_info = bytes_field(2, bytes_field(1, uint_field(1, SIGN_MODE_DIRECT)))
    signer_info = pk + mode_info + uint_field(3, sequence)
    fee_bytes = b"".join(bytes_field(1, string_field(1, d) + string_field(2, a)) for d, a in fee) + uint_field(2, gas_limit)
    return bytes_field(1, signer_info) + bytes_field(2, fee_bytes)


def require_tx(buf: bytes) -> tuple[bytes, bytes, list[bytes]]:
    try:
        body, auth, sigs = decode_tx_raw(buf)
    except (Malformed, UnicodeDecodeError):
        raise ToolError("INVALID_INPUT", "The transaction bytes are not an encoded TxRaw.") from None
    return body, auth, sigs
