# SPDX-License-Identifier: Apache-2.0

from __future__ import annotations

import re

import pytest
from conftest import constant_fetch, load_fixture, no_fetch, replay_fetch
from helpers import MODEL_ID, PROVIDER_PATTERN, PROVIDER_TERM, run_with

from qorechain_mcp.abi import decode_result, encode_call
from qorechain_mcp.chain import fee_for
from qorechain_mcp.classify import security_tier
from qorechain_mcp.fmt import parse_amount, to_display_amount
from qorechain_mcp.guard import looks_like_mnemonic, looks_like_private_key_hex
from qorechain_mcp.hashing import keccak256, ripemd160
from qorechain_mcp.keys import address_from_public_key, parse_address
from qorechain_mcp.tools import TOOL_SPECS

MNEMONIC = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about"
HEX_KEY = "4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318"
FAUCET = "qor178nscfyp0cq2ac5x7un4u98xrj4ayp6pt0kw08"

SAMPLE = {
    "get_chain_info": {},
    "get_block": {"height": "100"},
    "get_transaction": {"hash": "AB" * 32},
    "get_address_info": {"address": FAUCET},
    "get_pq_status": {"target": FAUCET},
    "get_validators": {},
    "get_staking_tiers": {},
    "search": {"query": "100"},
    "read_contract": {"to": "0x0000000000000000000000000000000000000A02", "data": "0x"},
    "estimate_fee": {"tx_base64": "CgIKABICCgA="},
    "simulate_tx": {"tx_base64": "CgIKABICCgA="},
    "prepare_transfer": {"from": FAUCET, "to": "qor15erfwy90xguwulf43tuhhms2drwu7un6c977nw", "amount": "1"},
    "get_token_holders": {},
    "request_faucet": {},
}


def test_hash_vectors() -> None:
    assert keccak256(b"").hex() == "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470"
    assert ripemd160(b"abc").hex() == "8eb208f7e05d987a9b044a8e98c6b087f15a0bfc"


def test_addresses() -> None:
    a = parse_address("0xF1E70C24817E00aee286f7275e14e61cABD20741")
    assert a["bech32"] == FAUCET
    assert parse_address(FAUCET)["hex"] == "0xF1E70C24817E00aee286f7275e14e61cABD20741"
    import base64

    assert address_from_public_key(base64.b64decode("AoCCfTW/vXg0bhMBRGoKgtmMoLCF8ffyC/Jc72jRxj4+"), "secp256k1")["bech32"] == FAUCET


def test_amounts_and_fees() -> None:
    assert parse_amount("1.5") == 1_500_000
    assert parse_amount("1500000uqor") == 1_500_000
    assert to_display_amount("1", "uqor") == "0.000001"
    assert fee_for(171_637, "0.1") == 17_164


def test_abi() -> None:
    assert encode_call("balanceOf(address)", ["0x9858effd232b4033e47d90003d41ec34ecaeda94"]) == "0x70a082310000000000000000000000009858effd232b4033e47d90003d41ec34ecaeda94"
    data = "0x" + "0" * 63 + "1" + "0" * 62 + "40" + "0" * 63 + "3" + "616263".ljust(64, "0")
    assert decode_result(["uint256", "string"], data) == ["1", "abc"]
    assert decode_result(["int8"], "0x" + "f" * 64) == ["-1"]


def test_tiers() -> None:
    assert security_tier(1, []) == "pqc"
    assert security_tier(0, ["/qorechain.pqc.v1.MsgRegisterPQCKeyV2"]) == "enrollment"
    assert security_tier(0, ["/cosmos.evm.vm.v1.MsgEthereumTx"]) == "classical"
    assert security_tier(0, ["/cosmos.bank.v1beta1.MsgSend"]) == "shake"


def test_secret_detection() -> None:
    assert looks_like_mnemonic(MNEMONIC)
    assert not looks_like_mnemonic("send one qor to my friend please")
    assert looks_like_private_key_hex("0x" + HEX_KEY)


@pytest.mark.anyio
@pytest.mark.parametrize(
    "tool,args",
    [
        ("get_address_info", {"address": MNEMONIC}),
        ("get_address_info", {"address": HEX_KEY}),
        ("prepare_transfer", {"from": FAUCET, "to": FAUCET, "amount": "1", "memo": MNEMONIC}),
        ("estimate_fee", {"transfer": {"from": HEX_KEY, "to": "x", "amount": "1"}}),
    ],
)
async def test_secrets_refused_before_any_request(tool: str, args: dict) -> None:
    r = await run_with(no_fetch(), tool, args)
    assert r["ok"] is False and r["error"]["code"] == "INVALID_INPUT"
    assert "recovery phrase or a private key" in r["error"]["message"]


@pytest.mark.anyio
@pytest.mark.parametrize(
    "tool,args",
    [
        ("get_block", {"height": "abc"}),
        ("get_block", {"network": "devnet"}),
        ("get_transaction", {"hash": "xyz"}),
        ("get_validators", {"limit": 1000}),
        ("get_chain_info", {"extra": 1}),
        ("read_contract", {"to": "0x0000000000000000000000000000000000000A02"}),
        ("estimate_fee", {}),
        ("search", {"query": "hello"}),
    ],
)
async def test_invalid_input(tool: str, args: dict) -> None:
    r = await run_with(constant_fetch(500, {}), tool, args)
    assert r == {"ok": False, "error": {"code": "INVALID_INPUT", "message": r["error"]["message"]}}
    assert r["error"]["message"]


def test_sample_covers_every_tool() -> None:
    assert sorted(SAMPLE) == sorted(TOOL_SPECS)


@pytest.mark.anyio
@pytest.mark.parametrize("status", [200, 400, 404, 429, 500, 502, 503])
async def test_leak_upstream_text_comes_back_generic(status: int) -> None:
    body = {
        "code": 2,
        "message": f"{MODEL_ID}.v1 failed: {PROVIDER_TERM} quota exceeded codespace sdk code 5",
        "error": {"code": -32000, "message": f"{PROVIDER_TERM} error", "data": PROVIDER_TERM},
        "result": {"log": PROVIDER_TERM},
        "jsonrpc": "2.0",
        "id": 1,
    }
    for tool, args in SAMPLE.items():
        r = await run_with(constant_fetch(status, body), tool, args)
        assert not re.search(PROVIDER_PATTERN, str(r), re.I), tool


@pytest.mark.anyio
async def test_leak_network_failure() -> None:
    async def failing(method: str, url: str, body: str | None) -> tuple[int, str]:
        raise ConnectionError(f"{PROVIDER_TERM} connection reset")

    for tool, args in SAMPLE.items():
        r = await run_with(failing, tool, args)
        assert not re.search(PROVIDER_PATTERN, str(r), re.I), tool


@pytest.mark.anyio
async def test_unavailable_tools() -> None:
    r = await run_with(no_fetch(), "request_faucet", {"address": FAUCET})
    assert r["error"]["code"] == "NOT_AVAILABLE_ON_CHAIN"
    assert r["error"]["details"]["faucet_url"] == "https://dashboard.qorechain.io/faucet"


@pytest.mark.anyio
async def test_hybrid_layer_verifies() -> None:
    r = await run_with(replay_fetch(load_fixture("pq-tx-hybrid")), "get_pq_status", {"network": "testnet", "target": "F642F59F2A2FEDA2B3A61A3CF49F8B5F792D65985027997004FEBB22A6F42152"})
    assert r["output"]["transaction_status"]["verification"] == {"checked": True, "verified": True, "sign_bytes_version": "v2", "reason": None}
