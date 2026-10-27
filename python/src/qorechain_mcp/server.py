# SPDX-License-Identifier: Apache-2.0
"""MCP server over stdio, built on the official MCP Python SDK."""

from __future__ import annotations

import json
import time
from typing import Any, Callable

from mcp import types
from mcp.server.lowlevel import Server

from ._version import __version__
from .errors import to_public_error
from .tools import SPEC, Context, run_tool
from .upstream import Upstream

SERVER_NAME = "qorechain-mcp"

SERVER_INSTRUCTIONS = (
    'Read access to QoreChain. Every tool takes an optional network: "testnet" (chain qorechain-diana, the default) or '
    '"mainnet" (chain qorechain-vladi); pass network "mainnet" explicitly to read mainnet. Amounts are in uqor '
    "(1 QOR = 10^6 uqor). Native-lane transactions carry a hybrid secp256k1 + ML-DSA-87 (FIPS 204) signature; get_pq_status "
    "checks it. The server never signs, never holds keys and never broadcasts: prepare_transfer returns an unsigned "
    "document for the user's own wallet. Never send a recovery phrase or private key to any tool. Errors carry a stable "
    "code: NOT_FOUND, INVALID_INPUT, UPSTREAM_UNAVAILABLE, NOT_AVAILABLE_ON_CHAIN, RATE_LIMITED, UNAUTHORIZED, INTERNAL_ERROR."
)

TOOLS = [types.Tool.model_validate({k: v for k, v in t.items()}) for t in SPEC["tools"]]


async def call_tool(name: str, arguments: Any, ctx: Context) -> types.CallToolResult:
    """Run one tool and wrap the outcome the way the TypeScript server does."""
    try:
        out = await run_tool(name, arguments, ctx)
    except BaseException as err:  # noqa: BLE001 - every failure becomes a stable, generic error
        if not isinstance(err, Exception):
            raise
        error = to_public_error(err)
        return types.CallToolResult(content=[types.TextContent(type="text", text=json.dumps({"error": error}, indent=2))], is_error=True)
    return types.CallToolResult(
        content=[types.TextContent(type="text", text=json.dumps(out, indent=2, ensure_ascii=False))],
        structured_content=out,
    )


def create_server(
    default_network: str = "testnet",
    upstream: Upstream | None = None,
    on_tool_call: Callable[[str, str, int], None] | None = None,
) -> Server[Any]:
    ctx = Context(upstream=upstream or Upstream(user_agent=f"{SERVER_NAME}/{__version__}"), default_network=default_network)

    async def on_list_tools(_ctx: Any, _params: Any) -> types.ListToolsResult:
        return types.ListToolsResult(tools=TOOLS)

    async def on_call_tool(_ctx: Any, params: types.CallToolRequestParams) -> types.CallToolResult:
        started = time.monotonic()
        result = await call_tool(params.name, params.arguments, ctx)
        if on_tool_call:
            status = "ok"
            if result.is_error:
                status = json.loads(result.content[0].text)["error"]["code"]  # type: ignore[union-attr]
            on_tool_call(params.name, status, int((time.monotonic() - started) * 1000))
        return result

    return Server(
        SERVER_NAME,
        version=__version__,
        title="QoreChain",
        instructions=SERVER_INSTRUCTIONS,
        website_url="https://github.com/qorechain/qorechain-mcp",
        on_list_tools=on_list_tools,
        on_call_tool=on_call_tool,
    )


async def run_stdio(default_network: str = "testnet") -> None:
    from mcp.server.stdio import stdio_server

    server = create_server(default_network)
    async with stdio_server() as (read, write):
        await server.run(read, write, server.create_initialization_options())
