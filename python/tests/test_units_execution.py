# SPDX-License-Identifier: Apache-2.0
import pytest
from conftest import constant_fetch, load_fixture, replay_fetch
from helpers import run_with

from qorechain_mcp.tools import authenticator_execution_failures


def test_execution_failures_from_events() -> None:
    events = [
        {"type": "message", "attributes": [{"key": "action", "value": "x"}]},
        {
            "type": "abstractaccount_execution_failed",
            "attributes": [
                {"key": "account", "value": "qor1abc"},
                {"key": "lane", "value": "cosmos"},
                {"key": "nonce", "value": "3"},
                {"key": "reason", "value": "spending rule: per-tx limit exceeded"},
                {"key": "msg_index", "value": "0"},
            ],
        },
    ]
    assert authenticator_execution_failures(events) == [
        {"msg_index": 0, "lane": "cosmos", "nonce": "3", "reason": "spending rule: per-tx limit exceeded"}
    ]
    assert authenticator_execution_failures(events[:1]) == []


@pytest.mark.anyio
async def test_search_reverted_evm_transaction() -> None:
    fixture = load_fixture("tx-evm-reverted")
    evm_hash = "0x485717e15ccb69cdb03d264774ad5db79459356c09c02484341a7f727fac83c7"
    result = await run_with(replay_fetch(fixture), "search", {"network": "testnet", "query": evm_hash})
    tx = result["output"]["result"]
    assert tx["success"] is False
    assert tx["failure"]["codespace"] == "evm"
    assert tx["execution_failures"] == []


@pytest.mark.anyio
async def test_native_hash_execution_status() -> None:
    data = load_fixture("tx-evm-reverted")["exchanges"][-1]["response"]
    response = data["tx_responses"][0]

    async def read():
        fetch = constant_fetch(200, {"tx": data["txs"][0], "tx_response": response})
        result = await run_with(fetch, "get_transaction", {"hash": response["txhash"]})
        return result["output"]

    failed = await read()
    assert failed["success"] is False
    assert failed["failure"]["codespace"] == "evm"
    assert "execution reverted" not in failed["failure"]["message"]
    response["events"].append({"type": "abstractaccount_execution_failed", "attributes": []})
    assert (await read())["failure"]["codespace"] == "abstractaccount"
    response.update(code=5, codespace="sdk")
    assert (await read())["failure"]["codespace"] == "sdk"
    response.update(code=0, events=[
        {"type": "ethereum_tx", "attributes": [{"key": "ethereumTxFailed", "value": " "}]},
        {"type": "message", "attributes": [{"key": "ethereumTxFailed", "value": "ignored"}]},
    ])
    assert (await read())["success"] is True
