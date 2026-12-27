# SPDX-License-Identifier: Apache-2.0
"""The QoreChain tools. Same names, inputs, outputs and error codes as the
TypeScript server (@qorechain/mcp); both are tested against the same recorded
fixtures and golden outputs."""

from __future__ import annotations

import base64
import json
import re
from dataclasses import dataclass, field
from importlib.resources import files
from typing import Any, Awaitable, Callable

from .abi import decode_result, encode_call
from .chain import (
    enc,
    fetch_account,
    fetch_applied_plan_height,
    fetch_min_gas_price,
    fetch_pq_key_status,
    fetch_status,
    public_key_kind,
)
from .classify import TIER_DESCRIPTIONS, security_tier
from .errors import ToolError
from .fmt import b64, coin_list, decode_base64_input, normalize_address, normalize_tx_hash, parse_amount, to_display_amount
from .guard import refuse_secrets
from .hashing import sha256
from .networks import (
    BASE_DENOM,
    DISPLAY_DENOM,
    DISPLAY_EXPONENT,
    FAUCET_DOCS_URL,
    FAUCET_URL,
    NETWORKS,
    PQC_PRECOMPILE_KEY_STATUS,
    PQC_PRECOMPILE_VERIFY,
    Network,
    explorer_address_url,
    explorer_block_url,
    explorer_tx_url,
    resolve_network,
)
from .pq import verify_pq_layer
from .proto import MSG_SEND_TYPE_URL, decode_tx_raw, encode_auth_info, encode_msg_send, encode_sign_doc, encode_tx_body, encode_tx_raw, pqc_layers
from .refusals import describe_refusal
from .simulate import display_fee, quote_fee, simulate
from .tx import fetch_committed_tx, pqc_verify_event_address, signers_of, summarize_message
from .upstream import RpcError, Upstream, as_dict, as_list, as_str
from .validate import validate_input

SPEC: dict[str, Any] = json.loads(files(__package__).joinpath("tools.json").read_text())
TOOL_SPECS: dict[str, dict[str, Any]] = {t["name"]: t for t in SPEC["tools"]}


@dataclass
class Context:
    upstream: Upstream = field(default_factory=Upstream)
    default_network: str = "testnet"
    endpoints: dict[str, dict[str, object]] | None = None

    def network(self, name: str | None) -> Network:
        return resolve_network(name, self.default_network, self.endpoints)


Handler = Callable[[dict[str, Any], Context], Awaitable[dict[str, Any]]]
HANDLERS: dict[str, Handler] = {}
HASH_FIELDS: dict[str, tuple[str, ...]] = {
    "get_transaction": ("hash",),
    "get_pq_status": ("target",),
    "search": ("query",),
    "read_contract": ("args",),
}


def tool(name: str) -> Callable[[Handler], Handler]:
    def deco(fn: Handler) -> Handler:
        HANDLERS[name] = fn
        return fn

    return deco


async def run_tool(name: str, args: Any, ctx: Context) -> dict[str, Any]:
    if name not in HANDLERS:
        raise ToolError("INVALID_INPUT", f"Unknown tool {name[:64]}.")
    refuse_secrets(args, HASH_FIELDS.get(name, ()))
    data = validate_input(TOOL_SPECS[name]["inputSchema"], args)
    return await HANDLERS[name](data, ctx)


def _digits(v: Any) -> str:
    s = as_str(v)
    return s if re.fullmatch(r"\d+", s) else "0"


# get_chain_info -------------------------------------------------------------


@tool("get_chain_info")
async def get_chain_info(a: dict[str, Any], ctx: Context) -> dict[str, Any]:
    net = ctx.network(a.get("network"))
    up = ctx.upstream
    status = await fetch_status(up, net)
    price, _ = await fetch_min_gas_price(up, net)
    fs, fb = await up.get_json(f"{net.rest}/qorechain/pqc/v1/protocol_features", (404, 501))
    ps, pb = await up.get_json(f"{net.rest}/cosmos/upgrade/v1beta1/current_plan", (404, 501))
    es, eb = await up.get_json(f"{net.rest}/cosmos/evm/vm/v1/params", (404, 501))
    v325 = await fetch_applied_plan_height(up, net, "v3.2.5")
    features = []
    if fs == 200:
        for f in as_list(as_dict(fb).get("features")):
            r = as_dict(f)
            if as_str(r.get("name")):
                features.append({"name": as_str(r.get("name")), "enabled": r.get("enabled") is True})
    plan = as_dict(as_dict(pb).get("plan"))
    pending = {"name": as_str(plan.get("name")), "height": as_str(plan.get("height"))} if ps == 200 and as_str(plan.get("name")) else None
    precompiles = [p for p in (as_str(x) for x in as_list(as_dict(as_dict(eb).get("params")).get("active_static_precompiles"))) if p] if es == 200 else []
    lower = [p.lower() for p in precompiles]
    v2 = next((f for f in features if f["name"] == "pqc-sign-bytes-v2"), None)
    return {
        "network": net.name,
        "chain_id": status["chain_id"] or net.chain_id,
        "evm_chain_id": net.evm_chain_id,
        "latest_block": {"height": status["latest_height"], "time": status["latest_time"]},
        "earliest_available_height": status["earliest_height"],
        "catching_up": status["catching_up"],
        "denom": {"base": BASE_DENOM, "display": DISPLAY_DENOM, "exponent": DISPLAY_EXPONENT},
        "min_gas_price": price,
        "sign_bytes_version": "v2" if v2 and v2["enabled"] else "v1",
        "exact_gas_simulation": v325 != "0",
        "pending_upgrade": pending,
        "protocol_features": features,
        "evm": {
            "chain_id": net.evm_chain_id,
            "active_precompiles": precompiles,
            "pqc_precompiles_active": PQC_PRECOMPILE_VERIFY.lower() in lower and PQC_PRECOMPILE_KEY_STATUS.lower() in lower,
        },
        "endpoints": {"rest": net.rest, "rpc": net.rpc, "evm": net.evm, "explorer": net.explorer},
    }


# get_block ------------------------------------------------------------------

MAX_HASHES = 100


async def read_block(ctx: Context, network: str | None, height: str | None) -> dict[str, Any]:
    net = ctx.network(network)
    status = await fetch_status(ctx.upstream, net)
    if height is not None:
        if int(height) > int(status["latest_height"]):
            raise ToolError("NOT_FOUND", f"Height {height} is above the latest block ({status['latest_height']}).")
        if status["earliest_height"] and int(height) < int(status["earliest_height"]):
            raise ToolError(
                "NOT_FOUND",
                f"Height {height} is pruned on this node; the lowest available height is {status['earliest_height']}.",
                {"earliest_available_height": status["earliest_height"]},
            )
    _, body = await ctx.upstream.get_json(f"{net.rpc}/block" + ("" if height is None else f"?height={height}"))
    result = as_dict(as_dict(body).get("result"))
    block = as_dict(result.get("block"))
    header = as_dict(block.get("header"))
    txs = [as_str(t) for t in as_list(as_dict(block.get("data")).get("txs"))]
    hashes = []
    for t in txs[:MAX_HASHES]:
        try:
            hashes.append(sha256(base64.b64decode(t, validate=True)).hex().upper())
        except Exception:
            pass

    def hx(s: str) -> str:
        return s.upper() if re.fullmatch(r"[0-9A-Fa-f]*", s) else ""

    h = as_str(header.get("height"))
    return {
        "network": net.name,
        "height": h,
        "hash": hx(as_str(as_dict(result.get("block_id")).get("hash"))),
        "time": as_str(header.get("time")),
        "chain_id": as_str(header.get("chain_id")),
        "proposer_address": hx(as_str(header.get("proposer_address"))),
        "tx_count": len(txs),
        "tx_hashes": [x for x in hashes if x],
        "tx_hashes_truncated": len(txs) > MAX_HASHES,
        "explorer_url": explorer_block_url(net, h),
    }


@tool("get_block")
async def get_block(a: dict[str, Any], ctx: Context) -> dict[str, Any]:
    height = None
    if a.get("height") is not None:
        raw = a["height"]
        height = (str(int(raw)) if isinstance(raw, (int, float)) else str(raw)).strip()
        if not re.fullmatch(r"\d{1,19}", height) or int(height) == 0:
            raise ToolError("INVALID_INPUT", "height must be a positive whole number.")
        height = str(int(height))
    return await read_block(ctx, a.get("network"), height)


# get_transaction ------------------------------------------------------------


async def read_transaction(ctx: Context, network: str | None, hash_input: str) -> dict[str, Any]:
    net = ctx.network(network)
    h = normalize_tx_hash(hash_input)
    tx = await fetch_committed_tx(ctx.upstream, net, h, bool(re.match(r"^0x", hash_input.strip(), re.I)))
    tier = security_tier(len(tx["pqc_layers"]), tx["message_type_urls"])
    execution_failures = authenticator_execution_failures(tx["events"])
    if tx["code"] != 0:
        failure: dict[str, Any] | None = {"codespace": tx["codespace"], "code": tx["code"], "message": describe_refusal(tx["codespace"], tx["code"])}
    elif execution_failures:
        failure = {
            "codespace": "abstractaccount",
            "code": 0,
            "message": "The transaction was included, but the linked-key execution in it was refused: "
            + "; ".join(f["reason"] for f in execution_failures)
            + ". Its nonce is consumed, so the same signature cannot be relayed again.",
        }
    elif any(
        e["type"] == "ethereum_tx" and any(a["key"] == "ethereumTxFailed" and a["value"].strip() for a in e["attributes"])
        for e in tx["events"]
    ):
        failure = {"codespace": "evm", "code": 0, "message": "The transaction was included, but EVM execution failed."}
    else:
        failure = None
    return {
        "network": net.name,
        "hash": tx["hash"],
        "evm_hash": tx["evm_hash"],
        "height": tx["height"],
        "time": tx["time"],
        "success": failure is None,
        "failure": failure,
        "execution_failures": execution_failures,
        "gas_used": tx["gas_used"],
        "gas_wanted": tx["gas_wanted"],
        "fee": tx["fee"],
        "memo": tx["memo"],
        "message_count": len(tx["messages"]),
        "messages": [{"type_url": m["@type"] if isinstance(m.get("@type"), str) else "", "fields": summarize_message(m, tx["evm_hash"])} for m in tx["messages"][:50]],
        "signers": signers_of(tx),
        "security": {"tier": tier, "description": TIER_DESCRIPTIONS[tier], "pqc_layer_count": len(tx["pqc_layers"])},
        "explorer_url": explorer_tx_url(net, tx["hash"]),
    }


def authenticator_execution_failures(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Linked-key executions (MsgExecuteEVM / MsgExecuteCosmos) the chain refused
    inside a transaction that itself succeeded (code 0). From chain v3.2.8 such a
    refusal consumes the nonce and shows only as this event."""
    out: list[dict[str, Any]] = []
    for e in events:
        if e.get("type") != "abstractaccount_execution_failed":
            continue
        attrs = {x.get("key"): x.get("value") or "" for x in reversed(e.get("attributes") or [])}
        idx = attrs.get("msg_index", "")
        out.append({"msg_index": int(idx) if idx.isdigit() else None, "lane": attrs.get("lane", ""), "nonce": attrs.get("nonce", ""), "reason": attrs.get("reason", "")})
    return out


@tool("get_transaction")
async def get_transaction(a: dict[str, Any], ctx: Context) -> dict[str, Any]:
    return await read_transaction(ctx, a.get("network"), a["hash"])


# get_address_info -----------------------------------------------------------

MAX_BALANCES = 100


async def read_address(ctx: Context, network: str | None, text: str) -> dict[str, Any]:
    net = ctx.network(network)
    addr = normalize_address(text)
    up = ctx.upstream
    account = await fetch_account(up, net, addr["bech32"])
    _, balances = await up.get_json(f"{net.rest}/cosmos/bank/v1beta1/balances/{addr['bech32']}?pagination.limit={MAX_BALANCES + 1}")
    ds, db = await up.get_json(f"{net.rest}/cosmos/staking/v1beta1/delegations/{addr['bech32']}?pagination.limit=200", (404,))
    pq = await fetch_pq_key_status(up, net, addr["bech32"])
    try:
        code = await up.json_rpc(net.evm, "eth_getCode", [addr["hex"], "latest"])
    except Exception:
        code = "0x"
    coins = coin_list(as_dict(balances).get("balances"))
    staked = 0
    dels = as_list(as_dict(db).get("delegation_responses")) if ds == 200 else []
    for d in dels:
        bal = as_dict(as_dict(d).get("balance"))
        if as_str(bal.get("denom")) == BASE_DENOM and re.fullmatch(r"\d+", as_str(bal.get("amount"))):
            staked += int(as_str(bal.get("amount")))
    pk = account["public_key"]
    return {
        "network": net.name,
        "address": addr,
        "exists": account["exists"],
        "account_type": account["type"],
        "account_number": account["account_number"],
        "sequence": account["sequence"],
        "public_key_type": public_key_kind(pk[0] if pk else ""),
        "balances": coins[:MAX_BALANCES],
        "balances_truncated": len(coins) > MAX_BALANCES,
        "staked": {"amount": str(staked), "display": f"{to_display_amount(str(staked), BASE_DENOM)} QOR", "delegation_count": len(dels)},
        "pq_key_registered": pq["registered"],
        "is_contract": isinstance(code, str) and code != "0x" and len(code) > 2,
        "explorer_url": explorer_address_url(net, addr["bech32"]),
    }


@tool("get_address_info")
async def get_address_info(a: dict[str, Any], ctx: Context) -> dict[str, Any]:
    return await read_address(ctx, a.get("network"), a["address"])


# get_pq_status --------------------------------------------------------------

_ALGORITHMS = {1: "ML-DSA-87"}


async def _address_status(ctx: Context, net: Network, text: str) -> dict[str, Any]:
    addr = normalize_address(text)
    up = ctx.upstream
    key = await fetch_pq_key_status(up, net, addr["bech32"])
    ws, wb = await up.get_json(f"{net.rest}/qorechain/pqc/v1/evm_window/{addr['bech32']}", (404, 501))
    w = as_dict(wb) if ws == 200 else {}
    notes = []
    if not key["registered"]:
        notes.append("No ML-DSA-87 key is registered. Native-lane transactions need the hybrid signature by default, so register a key first (MsgRegisterPQCKeyV2, signed classically).")
    if ws == 501:
        notes.append("This network does not serve the EVM window query.")
    notes.append(
        "On testnet the EVM precompile 0x...0A02 also returns the key status to contracts."
        if net.name == "testnet"
        else "The EVM precompiles 0x...0A01 and 0x...0A02 are active on testnet only; on mainnet a call to them returns empty data."
    )
    alg = key.get("algorithm_id")
    finite = isinstance(alg, int)
    targets = w.get("allowed_targets")
    return {
        "network": net.name,
        "kind": "address",
        "address_status": {
            "address": addr,
            "registered": key["registered"],
            "algorithm": _ALGORITHMS.get(alg) if key["registered"] and alg is not None and finite else None,  # type: ignore[arg-type]
            "algorithm_id": alg if key["registered"] and finite else None,
            "key_type": key.get("key_type") if key["registered"] else None,
            "possession_proven": key.get("possession_proven") is True,
            "evm_window": {
                "found": w.get("found") is True,
                "live": w.get("live") is True,
                "opened_height": _digits(w.get("opened_height")),
                "expiry_height": _digits(w.get("expiry_height")),
                "max_txs": _digits(w.get("max_txs")),
                "used_txs": _digits(w.get("used_txs")),
                "remaining_txs": _digits(w.get("remaining_txs")),
                "remaining_blocks": _digits(w.get("remaining_blocks")),
                "max_value_uqor": _digits(w.get("max_value")),
                "used_value_uqor": _digits(w.get("used_value")),
                "remaining_value_uqor": _digits(w.get("remaining_value")),
                "native_only": w.get("native_only") is True,
                "allowed_targets": [t for t in targets if isinstance(t, str)][:50] if isinstance(targets, list) else [],
            },
        },
        "transaction_status": None,
        "notes": notes,
    }


async def _fetch_raw_tx(ctx: Context, net: Network, h: str) -> bytes | None:
    try:
        _, body = await ctx.upstream.get_json(f"{net.rpc}/tx?hash=0x{h}", (400, 404, 500))
    except ToolError:
        return None
    s = as_str(as_dict(as_dict(body).get("result")).get("tx"))
    return base64.b64decode(s) if s else None


async def _tx_status(ctx: Context, net: Network, text: str) -> dict[str, Any]:
    h = normalize_tx_hash(text)
    tx = await fetch_committed_tx(ctx.upstream, net, h, bool(re.match(r"^0x", text.strip(), re.I)))
    tier = security_tier(len(tx["pqc_layers"]), tx["message_type_urls"])
    notes: list[str] = []
    signers = signers_of(tx)
    signer, source = None, None
    if not tx["signer_infos"] and len(signers) == 1 and signers[0]["address"]:
        signer, source = signers[0]["address"], "evm_message"
    elif len(signers) == 1 and signers[0]["address"]:
        signer, source = signers[0]["address"], "public_key"
    elif len(signers) == 1:
        ev = pqc_verify_event_address(tx)
        if ev:
            signer, source = ev, "pqc_verify_event"
    v: dict[str, Any] = {"checked": False, "verified": None, "sign_bytes_version": None, "reason": None}
    layer_count = len(tx["pqc_layers"])
    if tier == "classical":
        v["reason"] = "evm_lane"
        notes.append("EVM-lane transactions carry no ML-DSA-87 layer. An account protects its EVM lane by registering a key and opening a bounded EVM window from the native lane.")
    elif len(signers) > 1:
        v["reason"] = "multiple_signers"
        notes.append("The transaction has more than one signer; the layer check here covers single-signer transactions only.")
    elif layer_count == 0:
        v["reason"] = "missing"
    elif not signer:
        v["reason"] = "signer_unknown"
        notes.append("The signer could not be determined from the transaction, so the layer was not checked against a registered key.")
    else:
        raw = await _fetch_raw_tx(ctx, net, tx["hash"])
        if not raw:
            v["reason"] = "raw_transaction_unavailable"
            notes.append("The node did not return the encoded transaction (it may be pruned), so the layer was not verified.")
        else:
            body, auth, _ = decode_tx_raw(raw)
            layer_count = len(pqc_layers(body))
            key = await fetch_pq_key_status(ctx.upstream, net, signer)
            if not key["registered"] or not key.get("public_key"):
                v["reason"] = "key_not_registered"
            else:
                ok, version, reason = verify_pq_layer(net.chain_id, body, auth, key["public_key"])
                v.update(checked=True, verified=ok, sign_bytes_version=version, reason=None if ok else (reason or "invalid_signature"))
                if not ok:
                    notes.append("Checked against the key registered now. If the account rotated its key after this transaction, an older layer no longer matches.")
    return {
        "network": net.name,
        "kind": "transaction",
        "address_status": None,
        "transaction_status": {
            "hash": tx["hash"],
            "height": tx["height"],
            "tier": tier,
            "tier_description": TIER_DESCRIPTIONS[tier],
            "pqc_layer_count": layer_count,
            "has_exactly_one_pqc_layer": layer_count == 1,
            "signer": signer,
            "signer_source": source,
            "verification": v,
        },
        "notes": notes,
    }


@tool("get_pq_status")
async def get_pq_status(a: dict[str, Any], ctx: Context) -> dict[str, Any]:
    net = ctx.network(a.get("network"))
    t = a["target"].strip()
    if re.fullmatch(r"(0x)?[0-9a-fA-F]{64}", t):
        return await _tx_status(ctx, net, t)
    return await _address_status(ctx, net, t)


# get_validators -------------------------------------------------------------

_STATUS = {"bonded": "BOND_STATUS_BONDED", "unbonding": "BOND_STATUS_UNBONDING", "unbonded": "BOND_STATUS_UNBONDED"}
_SHORT = {v: k for k, v in _STATUS.items()}


def _decimal_to_percent(dec: str) -> str:
    m = re.fullmatch(r"(\d+)(?:\.(\d+))?", dec)
    if not m:
        return ""
    frac = (m.group(2) or "").ljust(18, "0")[:18]
    scaled = int(m.group(1)) * 10**18 + int(frac)
    hundredths = scaled * 10000 // 10**18
    whole, rest = hundredths // 100, str(hundredths % 100).rjust(2, "0").rstrip("0")
    return f"{whole}.{rest}" if rest else str(whole)


def _share_of(part: str, total: str) -> str | None:
    if not re.fullmatch(r"\d+", part) or not re.fullmatch(r"\d+", total) or int(total) == 0:
        return None
    bp = int(part) * 10000 // int(total)
    return f"{bp // 100}.{str(bp % 100).rjust(2, '0')}"


def validator_item(v: dict[str, Any], total_bonded: str) -> dict[str, Any]:
    tokens = as_str(v.get("tokens")).split(".")[0]
    status = _SHORT.get(as_str(v.get("status")), as_str(v.get("status")))
    rates = as_dict(as_dict(v.get("commission")).get("commission_rates"))
    return {
        "operator_address": as_str(v.get("operator_address")),
        "moniker": as_str(as_dict(v.get("description")).get("moniker"))[:70],
        "status": status,
        "jailed": v.get("jailed") is True,
        "tokens": tokens,
        "tokens_display": f"{to_display_amount(tokens, BASE_DENOM) or '0'} QOR",
        "voting_power_percent": _share_of(tokens, total_bonded) if status == "bonded" else None,
        "commission_rate_percent": _decimal_to_percent(as_str(rates.get("rate"))),
    }


@tool("get_validators")
async def get_validators(a: dict[str, Any], ctx: Context) -> dict[str, Any]:
    net = ctx.network(a.get("network"))
    status = a.get("status") or "bonded"
    limit = int(a.get("limit") or 50)
    q = "" if status == "all" else f"status={_STATUS[status]}&"
    _, lb = await ctx.upstream.get_json(f"{net.rest}/cosmos/staking/v1beta1/validators?{q}pagination.limit=500")
    _, pb = await ctx.upstream.get_json(f"{net.rest}/cosmos/staking/v1beta1/pool")
    total = as_str(as_dict(as_dict(pb).get("pool")).get("bonded_tokens"))
    items = [validator_item(as_dict(v), total) for v in as_list(as_dict(lb).get("validators"))]

    def tok(x: dict[str, Any]) -> int:
        return int(x["tokens"] or "0")

    items.sort(key=tok, reverse=True)
    return {
        "network": net.name,
        "status": status,
        "count": len(items),
        "total_bonded": total if re.fullmatch(r"\d+", total) else "0",
        "validators": items[:limit],
        "truncated": len(items) > limit,
    }


# get_staking_tiers ----------------------------------------------------------


def _int(v: Any) -> str:
    s = as_str(v)
    return s if re.fullmatch(r"-?\d+", s) else "0"


def _num(v: Any) -> int | float:
    if isinstance(v, (int, float)) and not isinstance(v, bool):
        return v
    try:
        f = float(as_str(v))
        return int(f) if f.is_integer() else f
    except ValueError:
        return 0


def _dec(v: Any) -> str:
    s = as_str(v)
    return s if re.fullmatch(r"\d+(\.\d+)?", s) else "0"


@tool("get_staking_tiers")
async def get_staking_tiers(a: dict[str, Any], ctx: Context) -> dict[str, Any]:
    net = ctx.network(a.get("network"))
    holder = normalize_address(a["holder"], "holder") if a.get("holder") else None
    base = f"{net.rest}/qorechain/stakingtier/v1"
    ps, pb = await ctx.upstream.get_json(f"{base}/params", (404, 501))
    ls_, lb = await ctx.upstream.get_json(f"{base}/pool", (404, 501))
    locks = await ctx.upstream.get_json(f"{base}/locks/{holder['bech32']}", (404,)) if holder else None
    if ps != 200 or ls_ != 200:
        raise ToolError("NOT_AVAILABLE_ON_CHAIN", "This network does not run the staking tier module (chain v3.2.4 and later).")
    p, pl = as_dict(pb), as_dict(lb)
    lk = as_dict(locks[1]) if locks and locks[0] == 200 else {}
    return {
        "network": net.name,
        "params": {
            "enabled": p.get("enabled") is True,
            "lock_tiers": [{"months": _num(as_dict(t).get("months")), "bonus_bps": _num(as_dict(t).get("bonus_bps"))} for t in as_list(p.get("lock_tiers"))],
            "light_node_bonus_bps": _num(p.get("light_node_bonus_bps")),
            "validator_bonus_bps": _num(p.get("validator_bonus_bps")),
            "max_total_apy_bps": _num(p.get("max_total_apy_bps")),
            "early_unlock_penalty_bps": _num(p.get("early_unlock_penalty_bps")),
            "min_lock_amount": _int(p.get("min_lock_amount")),
        },
        "pool": {
            "balance": _int(pl.get("balance")),
            "outstanding": _int(pl.get("outstanding")),
            "surplus": _int(pl.get("surplus")),
            "total_minted": _int(pl.get("total_minted")),
            "total_paid": _int(pl.get("total_paid")),
            "total_forfeited": _int(pl.get("total_forfeited")),
            "total_penalty_burned": _int(pl.get("total_penalty_burned")),
            "last_base_apy_bps": _dec(pl.get("last_base_apy_bps")),
            "lock_count": _int(pl.get("lock_count")),
        },
        "holder": (
            {
                "address": holder["bech32"],
                "locks": [
                    {
                        "id": _int(r.get("id")),
                        "validator": as_str(r.get("validator")),
                        "locked_amount": _int(r.get("locked_amount")),
                        "months": _num(r.get("months")),
                        "tier_bonus_bps": _num(r.get("tier_bonus_bps")),
                        "start_height": _int(r.get("start_height")),
                        "start_time": _int(r.get("start_time")),
                        "end_time": _int(r.get("end_time")),
                        "accrued_bonus": _int(r.get("accrued_bonus")),
                        "released": r.get("released") is True,
                        "light_node_bonus_bps": _num(r.get("light_node_bonus_bps")),
                        "validator_bonus_bps": _num(r.get("validator_bonus_bps")),
                        "projected_bonus_bps": _dec(r.get("projected_bonus_bps")),
                    }
                    for r in (as_dict(x) for x in as_list(lk.get("locks"))[:100])
                ],
                "claimable": _int(lk.get("claimable")),
                "total_claimable": _int(lk.get("total_claimable")),
            }
            if holder
            else None
        ),
    }


# search ---------------------------------------------------------------------


@tool("search")
async def search(a: dict[str, Any], ctx: Context) -> dict[str, Any]:
    net = ctx.network(a.get("network"))
    q = a["query"].strip()
    n = net.name
    if re.fullmatch(r"\d{1,19}", q):
        if int(q) == 0:
            raise ToolError("INVALID_INPUT", "Block heights start at 1.")
        height = str(int(q))
        return {"network": n, "kind": "block", "result": await read_block(ctx, n, height), "follow_up": {"tool": "get_block", "arguments": {"network": n, "height": height}}}
    if re.fullmatch(r"(0x)?[0-9a-fA-F]{64}", q):
        return {"network": n, "kind": "transaction", "result": await read_transaction(ctx, n, q), "follow_up": {"tool": "get_transaction", "arguments": {"network": n, "hash": q}}}
    if re.fullmatch(r"qorvaloper1[02-9ac-hj-np-z]{38}", q):
        vs, vb = await ctx.upstream.get_json(f"{net.rest}/cosmos/staking/v1beta1/validators/{q}", (404,))
        _, pb = await ctx.upstream.get_json(f"{net.rest}/cosmos/staking/v1beta1/pool")
        if vs == 404:
            raise ToolError("NOT_FOUND", "No validator with this operator address on this network.")
        bonded = as_dict(as_dict(pb).get("pool")).get("bonded_tokens")
        total = "0" if bonded is None else str(bonded)
        r = validator_item(as_dict(as_dict(vb).get("validator")), total)
        return {"network": n, "kind": "validator", "result": r, "follow_up": {"tool": "get_validators", "arguments": {"network": n, "status": "all"}}}
    if re.match(r"^(qor1|0x)", q, re.I):
        return {"network": n, "kind": "address", "result": await read_address(ctx, n, q), "follow_up": {"tool": "get_address_info", "arguments": {"network": n, "address": q}}}
    raise ToolError("INVALID_INPUT", "query must be a block height, a transaction hash, a qor1.../0x... address or a qorvaloper1... address.")


# read_contract --------------------------------------------------------------

MAX_RESULT_HEX = 131_072


def _decode_revert(data: str) -> str | None:
    if not re.fullmatch(r"0x08c379a0[0-9a-fA-F]*", data):
        return None
    try:
        (reason,) = decode_result(["string"], "0x" + data[10:])
        return reason[:500] if isinstance(reason, str) else None
    except ToolError:
        return None


@tool("read_contract")
async def read_contract(a: dict[str, Any], ctx: Context) -> dict[str, Any]:
    net = ctx.network(a.get("network"))
    to = normalize_address(a["to"], "to")["hex"]
    if (a.get("data") is None) == (a.get("function") is None):
        raise ToolError("INVALID_INPUT", "Pass exactly one of data (raw calldata) or function (with args).")
    if a.get("data") is not None:
        if not re.fullmatch(r"0x([0-9a-fA-F]{2})*", a["data"]):
            raise ToolError("INVALID_INPUT", "data must be 0x-prefixed hex with an even number of digits.")
        calldata = a["data"].lower()
    else:
        calldata = encode_call(a["function"], a.get("args") or [])
    blk = a.get("block")
    block = "latest" if blk is None or blk == "latest" else hex(int(blk))
    call: dict[str, str] = {"to": to, "data": calldata}
    if a.get("from"):
        call["from"] = normalize_address(a["from"], "from")["hex"]
    notes: list[str] = []
    if to.lower() in (PQC_PRECOMPILE_VERIFY.lower(), PQC_PRECOMPILE_KEY_STATUS.lower()):
        notes.append(
            "This is a PQC precompile; it is active on testnet." if net.name == "testnet" else "This is a PQC precompile; it is active on testnet only, so on mainnet the call returns empty data."
        )
    reverted, reason = False, None
    try:
        r = await ctx.upstream.json_rpc(net.evm, "eth_call", [call, block])
        result = r if isinstance(r, str) and re.fullmatch(r"0x[0-9a-fA-F]*", r) else "0x"
    except RpcError as err:
        if err.rpc_code == 3 or re.search("revert", err.rpc_message, re.I):
            reverted, result, reason = True, "0x", _decode_revert(err.rpc_data or "")
        else:
            raise ToolError("INVALID_INPUT", "The EVM endpoint rejected the call.") from None
    if reverted:
        notes.append("The call reverted.")
    if not reverted and result == "0x":
        notes.append("Empty return data: the address may have no contract code, or the function returns nothing.")
    decoded = None
    if a.get("returns") and not reverted and result != "0x":
        try:
            decoded = decode_result(a["returns"], result)
        except ToolError as e:
            notes.append(e.message)
    return {
        "network": net.name,
        "to": to,
        "block": block,
        "calldata": calldata,
        "reverted": reverted,
        "revert_reason": reason,
        "result": result[:MAX_RESULT_HEX],
        "result_truncated": len(result) > MAX_RESULT_HEX,
        "decoded": decoded,
        "notes": notes,
    }


# transfers, fees, simulation ------------------------------------------------

DEFAULT_TRANSFER_GAS = 300_000
MAX_MEMO_LENGTH = 256


async def build_transfer(ctx: Context, net: Network, req: dict[str, Any]) -> dict[str, Any]:
    frm = normalize_address(req["from"], "from")["bech32"]
    to = normalize_address(req["to"], "to")["bech32"]
    amount = parse_amount(req["amount"])
    memo = req.get("memo") or ""
    if len(memo) > MAX_MEMO_LENGTH:
        raise ToolError("INVALID_INPUT", f"memo is limited to {MAX_MEMO_LENGTH} characters.")
    gl = req.get("gas_limit")
    if gl is not None and (not float(gl).is_integer() or gl < 50_000 or gl > 10_000_000):
        raise ToolError("INVALID_INPUT", "gas_limit must be a whole number between 50000 and 10000000.")
    up = ctx.upstream
    account = await fetch_account(up, net, frm)
    pq = await fetch_pq_key_status(up, net, frm)
    ss, sb = await up.get_json(f"{net.rest}/cosmos/bank/v1beta1/spendable_balances/{frm}/by_denom?denom={BASE_DENOM}", (404, 501))
    if not account["exists"]:
        raise ToolError("NOT_FOUND", "The sending account does not exist on this network yet: it must receive funds first.")
    spend_raw = as_str(as_dict(as_dict(sb).get("balance")).get("amount"))
    spendable = int(spend_raw) if ss == 200 and re.fullmatch(r"\d+", spend_raw) else None
    body = encode_tx_body([(MSG_SEND_TYPE_URL, encode_msg_send(frm, to, [(BASE_DENOM, str(amount))]))], memo)
    pk = (account["public_key"][0], base64.b64decode(account["public_key"][1])) if account["public_key"] else None
    sequence = int(account["sequence"] or "0")

    def auth_for(gas: int, fee: int, denom: str) -> bytes:
        return encode_auth_info(pk, sequence, [(denom, str(fee))] if fee > 0 else [], gas)

    sim = None
    if gl is not None:
        gas_limit = int(gl)
    else:
        probe = encode_tx_raw(body, auth_for(0, 0, BASE_DENOM), [b""])
        sim = await simulate(up, net, probe, True)
        gas_limit = sim["suggested_gas_limit"] if sim["ok"] else DEFAULT_TRANSFER_GAS
    quote = await quote_fee(up, net, gas_limit)
    auth = auth_for(gas_limit, quote["fee_amount"], quote["denom"])
    account_number = account["account_number"] or "0"
    return {
        "from": frm,
        "to": to,
        "amount": amount,
        "memo": memo,
        "account_number": account_number,
        "sequence": str(sequence),
        "public_key_known": pk is not None,
        "pq_key_registered": pq["registered"],
        "spendable": spendable,
        "body": body,
        "auth": auth,
        "gas_limit": gas_limit,
        "fee_amount": quote["fee_amount"],
        "fee_denom": quote["denom"],
        "min_gas_price": quote["min_gas_price"],
        "simulation": sim,
        "sign_doc": encode_sign_doc(body, auth, net.chain_id, int(account_number)),
        "unsigned_tx": encode_tx_raw(body, auth, [b""]),
    }


@tool("simulate_tx")
async def simulate_tx(a: dict[str, Any], ctx: Context) -> dict[str, Any]:
    net = ctx.network(a.get("network"))
    r = await simulate(ctx.upstream, net, decode_base64_input(a["tx_base64"], "tx_base64"), a.get("assume_pqc_layer", True) is not False)
    return {
        "network": net.name,
        "ok": r["ok"],
        "refusal": r["refusal"],
        "gas_used": str(r["gas_used"]),
        "suggested_gas_limit": str(r["suggested_gas_limit"]),
        "exact_simulation": r["exact_simulation"],
        "pqc_layer_present": r["pqc_layer_count"] > 0,
        "pqc_placeholder_added": r["placeholder_added"],
        "balance_deltas": r["balance_deltas"],
        "event_types": r["event_types"],
    }


@tool("estimate_fee")
async def estimate_fee(a: dict[str, Any], ctx: Context) -> dict[str, Any]:
    net = ctx.network(a.get("network"))
    if (a.get("tx_base64") is None) == (a.get("transfer") is None):
        raise ToolError("INVALID_INPUT", "Pass exactly one of tx_base64 or transfer.")
    if a.get("tx_base64") is not None:
        sim = await simulate(ctx.upstream, net, decode_base64_input(a["tx_base64"], "tx_base64"), True)
    else:
        sim = (await build_transfer(ctx, net, a["transfer"]))["simulation"]
    gas_limit = sim["suggested_gas_limit"] if sim["ok"] else 0
    quote = await quote_fee(ctx.upstream, net, gas_limit)
    return {
        "network": net.name,
        "ok": sim["ok"],
        "refusal": sim["refusal"],
        "gas_used": str(sim["gas_used"]),
        "gas_limit": str(gas_limit),
        "min_gas_price": quote["min_gas_price"],
        "fee": {"denom": quote["denom"], "amount": str(quote["fee_amount"]), "display": display_fee(quote["fee_amount"], quote["denom"])},
        "exact_simulation": sim["exact_simulation"],
        "includes_pqc_layer": sim["placeholder_added"] or sim["pqc_layer_count"] > 0,
    }


@tool("prepare_transfer")
async def prepare_transfer(a: dict[str, Any], ctx: Context) -> dict[str, Any]:
    net = ctx.network(a.get("network"))
    b = await build_transfer(ctx, net, a)
    total = b["amount"] + (b["fee_amount"] if b["fee_denom"] == BASE_DENOM else 0)
    warnings = []
    if net.name == "mainnet":
        warnings.append("This is a mainnet transfer of real QOR. Check the recipient and amount before signing.")
    if not b["pq_key_registered"]:
        warnings.append(
            "The sender has no ML-DSA-87 key registered. The network requires the hybrid signature by default, so register a key first (MsgRegisterPQCKeyV2) or the transfer will be refused."
        )
    if not b["public_key_known"]:
        warnings.append("The sender has never signed a transaction, so auth_info carries no public key; the signing wallet must set it.")
    if b["spendable"] is not None and b["spendable"] < total:
        warnings.append("The spendable balance does not cover the amount plus the fee.")
    sim = b["simulation"]
    if sim and not sim["ok"] and sim["refusal"]:
        warnings.append(f"The network would refuse this transfer now: {sim['refusal']['message']}")
    if b["to"] == b["from"]:
        warnings.append("Sender and recipient are the same address.")
    return {
        "network": net.name,
        "chain_id": net.chain_id,
        "sign_mode": "SIGN_MODE_DIRECT",
        "sign_doc": {"chain_id": net.chain_id, "account_number": b["account_number"], "body_bytes": b64(b["body"]), "auth_info_bytes": b64(b["auth"])},
        "sign_doc_bytes": b64(b["sign_doc"]),
        "unsigned_tx_base64": b64(b["unsigned_tx"]),
        "readable": {
            "message_type": "/cosmos.bank.v1beta1.MsgSend",
            "from_address": b["from"],
            "to_address": b["to"],
            "amount": {"denom": BASE_DENOM, "amount": str(b["amount"]), "display": f"{to_display_amount(str(b['amount']), BASE_DENOM)} QOR"},
            "memo": b["memo"],
            "fee": {"denom": b["fee_denom"], "amount": str(b["fee_amount"]), "display": display_fee(b["fee_amount"], b["fee_denom"])},
            "gas_limit": str(b["gas_limit"]),
            "sequence": b["sequence"],
            "account_number": b["account_number"],
        },
        "checks": {
            "public_key_known": b["public_key_known"],
            "pq_key_registered": b["pq_key_registered"],
            "spendable_uqor": None if b["spendable"] is None else str(b["spendable"]),
            "covers_amount_and_fee": None if b["spendable"] is None else b["spendable"] >= total,
            "simulated": sim is not None,
            "simulation_ok": sim["ok"] if sim else None,
            "refusal": sim["refusal"] if sim else None,
        },
        "warnings": warnings,
        "next_steps": [
            "Show the readable summary to the account owner and let them confirm it.",
            "With the QoreX wallet: pass the MsgSend from readable to window.qorex.native.signAndBroadcast; QoreX builds, signs with both keys and broadcasts, and sets its own fee.",
            "With QoreSign (a wallet or backend holding the owner's keys): signHybrid with this body_bytes, auth_info_bytes, chain_id and account_number "
            "adds the ML-DSA-87 layer and the secp256k1 signature; then broadcast the TxRaw with POST "
            f"{net.rest}/cosmos/tx/v1beta1/txs.",
            "Then read the result with get_transaction.",
        ],
    }


# not available --------------------------------------------------------------


@tool("get_token_holders")
async def get_token_holders(a: dict[str, Any], ctx: Context) -> dict[str, Any]:
    raise ToolError(
        "NOT_AVAILABLE_ON_CHAIN",
        "Token holder lists need an indexer, and the public QoreChain endpoints do not provide one. Use get_address_info for a given address, or browse the explorer.",
        {"explorer_url": NETWORKS["mainnet"].explorer},
    )


@tool("request_faucet")
async def request_faucet(a: dict[str, Any], ctx: Context) -> dict[str, Any]:
    raise ToolError(
        "NOT_AVAILABLE_ON_CHAIN",
        f"This server cannot request faucet funds. Testnet QOR comes from the faucet on the QoreChain dashboard after signing in: {FAUCET_URL}. There is no mainnet faucet.",
        {"faucet_url": FAUCET_URL, "docs_url": FAUCET_DOCS_URL},
    )


__all__ = ["Context", "HANDLERS", "SPEC", "TOOL_SPECS", "run_tool", "enc", "fetch_applied_plan_height"]
