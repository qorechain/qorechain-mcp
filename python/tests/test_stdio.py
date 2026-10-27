# SPDX-License-Identifier: Apache-2.0
"""MCP contract over stdio: the Python server lists exactly the tools of
tools.json (the TypeScript server's tools/list) and answers tools/call."""

from __future__ import annotations

import json
import subprocess
import sys

from conftest import ROOT


def _session(*requests: dict) -> dict[int, dict]:
    init = {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "0"}}}
    proc = subprocess.Popen([sys.executable, "-m", "qorechain_mcp"], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    assert proc.stdin and proc.stdout
    out: dict[int, dict] = {}
    try:
        for m in [init, {"jsonrpc": "2.0", "method": "notifications/initialized"}, *requests]:
            proc.stdin.write(json.dumps(m) + "\n")
            proc.stdin.flush()
            if "id" in m:
                while m["id"] not in out:
                    line = proc.stdout.readline()
                    if not line:
                        raise AssertionError("server closed stdout")
                    msg = json.loads(line)
                    if "id" in msg:
                        out[msg["id"]] = msg
    finally:
        proc.stdin.close()
        proc.wait(timeout=30)
    return out


def test_tools_list_matches_the_typescript_server() -> None:
    spec = json.loads((ROOT / "spec" / "tools.json").read_text())
    res = _session(
        {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
        {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "request_faucet", "arguments": {}}},
        {"jsonrpc": "2.0", "id": 4, "method": "tools/call", "params": {"name": "get_address_info", "arguments": {"address": "abandon " * 11 + "about"}}},
    )
    assert res[1]["result"]["serverInfo"]["name"] == "qorechain-mcp"
    tools = res[2]["result"]["tools"]
    assert [t["name"] for t in tools] == [t["name"] for t in spec["tools"]]
    for got, want in zip(tools, spec["tools"], strict=True):
        assert got["inputSchema"] == want["inputSchema"]
        assert got.get("outputSchema") == want.get("outputSchema")
        assert got["description"] == want["description"]
    faucet = res[3]["result"]
    assert faucet["isError"] is True
    assert json.loads(faucet["content"][0]["text"])["error"]["code"] == "NOT_AVAILABLE_ON_CHAIN"
    secret = res[4]["result"]
    assert json.loads(secret["content"][0]["text"])["error"]["code"] == "INVALID_INPUT"
