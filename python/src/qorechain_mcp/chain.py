# SPDX-License-Identifier: Apache-2.0
"""Reads shared by several tools; fields picked one by one."""

from __future__ import annotations

import base64
import re
from typing import Any
from urllib.parse import quote

from .errors import UNAVAILABLE, UNEXPECTED, ToolError
from .keys import address_from_public_key
from .networks import Network
from .upstream import Upstream, as_dict, as_list, as_str


def enc(s: str) -> str:
    """encodeURIComponent."""
    return quote(s, safe="-_.!~*'()")


async def fetch_status(up: Upstream, net: Network) -> dict[str, Any]:
    _, body = await up.get_json(f"{net.rpc}/status")
    result = as_dict(as_dict(body).get("result"))
    sync = as_dict(result.get("sync_info"))
    node_info = as_dict(result.get("node_info"))
    latest = as_str(sync.get("latest_block_height"))
    if not latest:
        raise ToolError("UPSTREAM_UNAVAILABLE", UNEXPECTED)
    return {
        "chain_id": as_str(node_info.get("network")),
        "latest_height": latest,
        "latest_time": as_str(sync.get("latest_block_time")),
        "earliest_height": as_str(sync.get("earliest_block_height")),
        "catching_up": sync.get("catching_up") is True,
    }


_ACCOUNT_TYPES = {
    "/cosmos.auth.v1beta1.BaseAccount": "base",
    "/cosmos.auth.v1beta1.ModuleAccount": "module",
    "/cosmos.vesting.v1beta1.ContinuousVestingAccount": "continuous_vesting",
    "/cosmos.vesting.v1beta1.DelayedVestingAccount": "delayed_vesting",
    "/cosmos.vesting.v1beta1.PeriodicVestingAccount": "periodic_vesting",
    "/cosmos.vesting.v1beta1.PermanentLockedAccount": "permanent_locked",
}


def _base_account(acc: dict[str, Any]) -> dict[str, Any]:
    if acc.get("account_number") is not None:
        return acc
    inner = as_dict(acc.get("base_account"))
    if inner.get("account_number") is not None:
        return inner
    return as_dict(as_dict(acc.get("base_vesting_account")).get("base_account"))


async def fetch_account(up: Upstream, net: Network, bech32: str) -> dict[str, Any]:
    status, body = await up.get_json(f"{net.rest}/cosmos/auth/v1beta1/accounts/{bech32}", (404,))
    if status == 404:
        return {"exists": False, "type": "none", "account_number": "", "sequence": "", "public_key": None}
    acc = as_dict(as_dict(body).get("account"))
    type_url = as_str(acc.get("@type"))
    base = _base_account(acc)
    pk = as_dict(base.get("pub_key"))
    pk_type, pk_key = as_str(pk.get("@type")), as_str(pk.get("key"))
    if type_url in _ACCOUNT_TYPES:
        kind = _ACCOUNT_TYPES[type_url]
    elif type_url:
        kind = re.sub(r"Account$", "", type_url.split(".")[-1]).lower() or "other"
    else:
        kind = "other"
    return {
        "exists": True,
        "type": kind,
        "account_number": as_str(base.get("account_number")) or "0",
        "sequence": as_str(base.get("sequence")) or "0",
        "public_key": (pk_type, pk_key) if pk_type and pk_key else None,
    }


def address_of_public_key(type_url: str, key_b64: str) -> str | None:
    try:
        key = base64.b64decode(key_b64)
        if type_url == "/cosmos.crypto.secp256k1.PubKey":
            return address_from_public_key(key, "secp256k1")["bech32"]
        if type_url.endswith("ethsecp256k1.PubKey"):
            return address_from_public_key(key, "eth_secp256k1")["bech32"]
    except Exception:
        return None
    return None


def public_key_kind(type_url: str) -> str:
    if not type_url:
        return "none"
    if type_url.endswith("ethsecp256k1.PubKey"):
        return "eth_secp256k1"
    if type_url == "/cosmos.crypto.secp256k1.PubKey":
        return "secp256k1"
    if "multisig" in type_url:
        return "multisig"
    if "ed25519" in type_url:
        return "ed25519"
    return ".".join(type_url.split(".")[-2:])


async def fetch_min_gas_price(up: Upstream, net: Network) -> tuple[str, str]:
    status, body = await up.get_json(f"{net.rest}/cosmos/base/node/v1beta1/config", (404, 501))
    raw = as_str(as_dict(body).get("minimum_gas_price"))
    first = raw.split(",")[0].strip()
    m = re.fullmatch(r"(\d+(?:\.\d+)?)([a-zA-Z][a-zA-Z0-9/]*)", first)
    if status != 200 or not m:
        return "0.1", "uqor"
    amount = m.group(1)
    if "." in amount:
        amount = re.sub(r"\.$", "", re.sub(r"0+$", "", amount))
    return amount, m.group(2)


def fee_for(gas_limit: int, price: str) -> int:
    whole, _, frac = price.partition(".")
    scale = 10 ** len(frac)
    num = int(whole or "0") * scale + int(frac or "0")
    return (gas_limit * num + scale - 1) // scale


async def fetch_applied_plan_height(up: Upstream, net: Network, name: str) -> str:
    status, body = await up.get_json(f"{net.rest}/cosmos/upgrade/v1beta1/applied_plan/{enc(name)}", (404, 501))
    if status != 200:
        return "0"
    return as_str(as_dict(body).get("height")) or "0"


async def fetch_pq_key_status(up: Upstream, net: Network, address: str) -> dict[str, Any]:
    """Same answer as QoreSign's fetchPqKeyStatus."""
    try:
        status, body = await up.request(f"{net.rest}/qorechain/pqc/v1/account/{enc(address)}")
    except ToolError:
        raise ToolError("UPSTREAM_UNAVAILABLE", UNAVAILABLE) from None
    b = as_dict(body)
    if body is None and 200 <= status < 300:
        raise ToolError("UPSTREAM_UNAVAILABLE", UNAVAILABLE)
    if b.get("found") is False or status == 404:
        return {"registered": False}
    acc = b.get("account")
    if status >= 400 or b.get("found") is not True or not isinstance(acc, dict):
        raise ToolError("UPSTREAM_UNAVAILABLE", UNAVAILABLE)
    pk_b64 = acc.get("public_key")
    pk = None
    if isinstance(pk_b64, str) and pk_b64:
        try:
            pk = base64.b64decode(pk_b64, validate=True)
        except Exception:
            raise ToolError("UPSTREAM_UNAVAILABLE", UNAVAILABLE) from None
    alg = acc.get("algorithm_id")
    try:
        alg_id: float | int | None = int(alg) if isinstance(alg, (int, str)) and str(alg).strip().lstrip("-").isdigit() else (float("nan") if alg is not None else None)
    except ValueError:
        alg_id = float("nan")
    return {
        "registered": pk is not None,
        "algorithm_id": alg_id,
        "public_key": pk,
        "key_type": acc["key_type"] if isinstance(acc.get("key_type"), str) else None,
        "possession_proven": acc.get("possession_proven") is True,
    }


__all__ = ["as_dict", "as_list", "as_str"]
