# SPDX-License-Identifier: Apache-2.0
"""Committed transactions, by native hash or EVM hash."""

from __future__ import annotations

import base64
from typing import Any

from .chain import address_of_public_key, enc, public_key_kind
from .errors import ToolError
from .fmt import coin_list
from .keys import address_from_bytes
from .networks import Network
from .proto import PQC_HYBRID_TYPE_URL
from .upstream import Upstream, as_dict, as_list, as_str


def _parse(body: Any) -> dict[str, Any]:
    b = as_dict(body)
    tx = as_dict(b.get("tx"))
    resp = as_dict(b.get("tx_response"))
    tx_body = as_dict(tx.get("body"))
    auth = as_dict(tx.get("auth_info"))
    messages = [as_dict(m) for m in as_list(tx_body.get("messages"))]
    events = []
    for e in as_list(resp.get("events")):
        r = as_dict(e)
        events.append(
            {
                "type": as_str(r.get("type")),
                "attributes": [{"key": as_str(as_dict(a).get("key")), "value": as_str(as_dict(a).get("value"))} for a in as_list(r.get("attributes"))],
            }
        )
    evm_hash = next((a["value"] for e in events if e["type"] == "ethereum_tx" for a in e["attributes"] if a["key"] == "ethereumTxHash"), None)
    code = resp.get("code", 0)
    try:
        code_n = int(code) if not isinstance(code, bool) and code is not None else 0
    except (TypeError, ValueError):
        code_n = 0
    signer_infos = []
    for s in as_list(auth.get("signer_infos")):
        r = as_dict(s)
        pk = as_dict(r.get("public_key"))
        signer_infos.append({"type_url": as_str(pk.get("@type")), "key": as_str(pk.get("key")), "sequence": as_str(r.get("sequence"))})
    return {
        "hash": as_str(resp.get("txhash")),
        "height": as_str(resp.get("height")),
        "time": as_str(resp.get("timestamp")),
        "code": code_n,
        "codespace": as_str(resp.get("codespace")),
        "gas_used": as_str(resp.get("gas_used")),
        "gas_wanted": as_str(resp.get("gas_wanted")),
        "fee": coin_list(as_dict(auth.get("fee")).get("amount")),
        "memo": as_str(tx_body.get("memo")),
        "messages": messages,
        "message_type_urls": [as_str(m.get("@type")) for m in messages],
        "pqc_layers": [as_dict(e) for e in as_list(tx_body.get("extension_options")) if as_dict(e).get("@type") == PQC_HYBRID_TYPE_URL],
        "signer_infos": signer_infos,
        "events": events,
        "evm_hash": evm_hash or None,
    }


async def fetch_committed_tx(up: Upstream, net: Network, h: str, evm_candidate: bool) -> dict[str, Any]:
    status, body = await up.get_json(f"{net.rest}/cosmos/tx/v1beta1/txs/{h}", (404,))
    if status == 200:
        return _parse(body)
    if evm_candidate:
        q = enc(f"ethereum_tx.ethereumTxHash='0x{h.lower()}'")
        s2, b2 = await up.get_json(f"{net.rest}/cosmos/tx/v1beta1/txs?query={q}&limit=1", (404,))
        b = as_dict(b2)
        txs, resps = as_list(b.get("txs")), as_list(b.get("tx_responses"))
        if s2 == 200 and txs and resps:
            return _parse({"tx": txs[0], "tx_response": resps[0]})
    raise ToolError("NOT_FOUND", "No transaction with this hash on this network.")


_STRING_FIELDS = (
    "from_address",
    "to_address",
    "delegator_address",
    "validator_address",
    "validator_src_address",
    "validator_dst_address",
    "sender",
    "receiver",
    "signer",
    "creator",
    "voter",
    "proposal_id",
    "option",
    "contract",
    "source_port",
    "source_channel",
    "admin",
    "granter",
    "grantee",
)
_COIN_FIELDS = ("amount", "token", "funds", "value")


def summarize_message(m: dict[str, Any], evm_hash: str | None = None) -> dict[str, Any]:
    out: dict[str, Any] = {}
    t = as_str(m.get("@type"))
    for k in _STRING_FIELDS:
        v = m.get(k)
        if isinstance(v, str) and 0 < len(v) <= 128:
            out[k] = v
    for k in _COIN_FIELDS:
        v = m.get(k)
        coins = coin_list(v) if isinstance(v, list) else coin_list([v]) if isinstance(v, dict) else []
        if coins:
            out[k] = coins[:20]
    if t.endswith("MsgEthereumTx"):
        try:
            raw = base64.b64decode(as_str(m.get("from")), validate=True)
            if len(raw) == 20:
                a = address_from_bytes(raw)
                out["from_address"] = a["bech32"]
                out["from_evm_address"] = a["hex"]
        except Exception:
            pass
        if evm_hash:
            out["evm_hash"] = evm_hash
    return out


def signers_of(tx: dict[str, Any]) -> list[dict[str, Any]]:
    if not tx["signer_infos"]:
        evm = next((m for m in tx["messages"] if as_str(m.get("@type")).endswith("MsgEthereumTx")), None)
        if evm is not None:
            s = summarize_message(evm)
            return [{"public_key_type": "eth_secp256k1", "address": s["from_address"] if isinstance(s.get("from_address"), str) else None}]
    return [{"public_key_type": public_key_kind(s["type_url"]), "address": (address_of_public_key(s["type_url"], s["key"]) if s["key"] else None)} for s in tx["signer_infos"]]


def pqc_verify_event_address(tx: dict[str, Any]) -> str | None:
    return next((a["value"] for e in tx["events"] if e["type"] == "pqc_verify" for a in e["attributes"] if a["key"] == "address"), None)
