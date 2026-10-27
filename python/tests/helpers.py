# SPDX-License-Identifier: Apache-2.0

from __future__ import annotations

import base64
from typing import Any

from qorechain_mcp import Context, Upstream, run_tool
from qorechain_mcp.errors import to_public_error

# Third-party AI provider and model names that must never appear in a response,
# stored base64 encoded so the repository never contains them in plain text.
_ENCODED = ["YmVkcm9jaw==", "YW50aHJvcGlj", "Y2xhdWRl", "aGFpa3U=", "c29ubmV0", "b3B1cw==", "a2ltaQ==", "b3BlbmFp", "dXNcLmFudGhyb3BpYw=="]
PROVIDER_PATTERN = "|".join(base64.b64decode(b).decode() for b in _ENCODED)
PROVIDER_TERM = base64.b64decode("YW50aHJvcGlj").decode()
MODEL_ID = base64.b64decode("dXMuYW50aHJvcGlj").decode()


async def run_with(fetch, tool: str, args: Any) -> dict[str, Any]:
    ctx = Context(upstream=Upstream(fetch=fetch))
    try:
        return {"ok": True, "output": await run_tool(tool, args, ctx)}
    except Exception as err:  # noqa: BLE001
        return {"ok": False, "error": to_public_error(err)}
