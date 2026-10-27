# SPDX-License-Identifier: Apache-2.0
"""Against the public endpoints; runs only with QORE_LIVE_TEST=1."""

from __future__ import annotations

import os

import pytest

from qorechain_mcp import Context, run_tool

LIVE = os.environ.get("QORE_LIVE_TEST") == "1"
pytestmark = pytest.mark.skipif(not LIVE, reason="set QORE_LIVE_TEST=1")


@pytest.mark.anyio
async def test_testnet_hybrid_transaction_verifies() -> None:
    out = await run_tool("get_pq_status", {"target": "F642F59F2A2FEDA2B3A61A3CF49F8B5F792D65985027997004FEBB22A6F42152"}, Context())
    assert out["transaction_status"]["verification"]["verified"] is True


@pytest.mark.anyio
@pytest.mark.parametrize("tool", ["get_chain_info", "get_block", "get_validators", "get_staking_tiers"])
async def test_mainnet_reads(tool: str) -> None:
    out = await run_tool(tool, {"network": "mainnet"}, Context())
    assert out["network"] == "mainnet"
