# SPDX-License-Identifier: Apache-2.0
"""Simulation the way QoreSign's simulateTx does it, with an optional placeholder
ML-DSA-87 layer so the gas includes the layer the wallet adds when signing."""

from __future__ import annotations

import re
from typing import Any

from .chain import fee_for, fetch_applied_plan_height, fetch_min_gas_price
from .errors import UNAVAILABLE, ToolError
from .fmt import b64, to_display_amount
from .networks import Network
from .proto import (
    ALGORITHM_ML_DSA_87,
    ML_DSA_87_SIGNATURE_LENGTH,
    PQC_HYBRID_TYPE_URL,
    Malformed,
    append_extension,
    encode_pqc_hybrid_signature,
    encode_tx_raw,
    pqc_layers,
    require_tx,
)
from .refusals import classify_refusal
from .upstream import Upstream, as_dict, as_list, as_str, dumps


def suggest_gas_limit(gas_used: int, exact: bool) -> int:
    if exact:
        return (gas_used * 102 + 99) // 100 + 2000
    return ((gas_used + 40_000) * 140 + 99) // 100


def with_placeholders(tx: bytes, add_layer: bool) -> tuple[bytes, bool, int]:
    body, auth, sigs = require_tx(tx)
    if not body or not auth:
        raise ToolError("INVALID_INPUT", "The transaction bytes are not an encoded TxRaw (body or auth info missing).")
    try:
        layers = len(pqc_layers(body))
    except (Malformed, UnicodeDecodeError):
        raise ToolError("INVALID_INPUT", "The transaction body could not be decoded.") from None
    added = False
    if add_layer and layers == 0:
        body = append_extension(body, PQC_HYBRID_TYPE_URL, encode_pqc_hybrid_signature(ALGORITHM_ML_DSA_87, bytes(ML_DSA_87_SIGNATURE_LENGTH)))
        added = True
    signatures = [bytes(64)] if not sigs else [s if s else bytes(64) for s in sigs]
    return encode_tx_raw(body, auth, signatures), added, layers


def _balance_deltas(events: list[dict[str, Any]]) -> list[dict[str, str]]:
    out: dict[str, dict[str, int]] = {}

    def add(addr: str, amounts: str, sign: int) -> None:
        for part in amounts.split(","):
            m = re.fullmatch(r"(\d+)(.+)", part.strip())
            if not m:
                continue
            out.setdefault(addr, {})
            out[addr][m.group(2)] = out[addr].get(m.group(2), 0) + sign * int(m.group(1))

    for ev in events:
        attrs = {}
        for a in as_list(ev.get("attributes")):
            k = as_str(as_dict(a).get("key"))
            if k not in attrs:
                attrs[k] = as_str(as_dict(a).get("value"))
        if ev.get("type") == "coin_spent" and attrs.get("spender") and attrs.get("amount"):
            add(attrs["spender"], attrs["amount"], -1)
        elif ev.get("type") == "coin_received" and attrs.get("receiver") and attrs.get("amount"):
            add(attrs["receiver"], attrs["amount"], 1)
    return [{"address": a, "denom": d, "delta": str(v)} for a, by in out.items() for d, v in by.items() if v != 0][:100]


async def simulate(up: Upstream, net: Network, tx: bytes, add_layer: bool) -> dict[str, Any]:
    prepared, added, layers = with_placeholders(tx, add_layer)
    exact = (await fetch_applied_plan_height(up, net, "v3.2.5")) != "0"
    base = {"exact_simulation": exact, "placeholder_added": added, "pqc_layer_count": layers}
    try:
        status, body = await up.request(f"{net.rest}/cosmos/tx/v1beta1/simulate", "POST", dumps({"tx_bytes": b64(prepared)}))
    except ToolError:
        raise ToolError("UPSTREAM_UNAVAILABLE", UNAVAILABLE) from None
    b = as_dict(body)
    if not 200 <= status < 300:
        log = b["message"] if isinstance(b.get("message"), str) else dumps(b)
        m = re.search(r"codespace[:= ]+(\w+)\s+code[:= ]+(\d+)", log, re.I)
        try:
            code = int(m.group(2)) if m else int(b.get("code") or 0)
        except (TypeError, ValueError):
            code = 0
        return {**base, "ok": False, "gas_used": 0, "suggested_gas_limit": 0, "balance_deltas": [], "event_types": [], "refusal": classify_refusal(log, code)}
    try:
        gas_used = int(str(as_dict(b.get("gas_info")).get("gas_used", "0")))
    except ValueError:
        raise ToolError("UPSTREAM_UNAVAILABLE", UNAVAILABLE) from None
    events = [as_dict(e) for e in as_list(as_dict(b.get("result")).get("events"))]
    types: list[str] = []
    for e in events:
        t = e.get("type")
        if t not in types:
            types.append(t)  # type: ignore[arg-type]
    return {
        **base,
        "ok": True,
        "gas_used": gas_used,
        "suggested_gas_limit": suggest_gas_limit(gas_used, exact),
        "balance_deltas": _balance_deltas(events),
        "event_types": types[:50],
        "refusal": None,
    }


async def quote_fee(up: Upstream, net: Network, gas_limit: int) -> dict[str, Any]:
    price, denom = await fetch_min_gas_price(up, net)
    return {"gas_limit": gas_limit, "min_gas_price": price, "fee_amount": fee_for(gas_limit, price), "denom": denom}


def display_fee(amount: int, denom: str) -> str:
    d = to_display_amount(str(amount), denom)
    return f"{amount}{denom}" if d is None else f"{d} QOR"
