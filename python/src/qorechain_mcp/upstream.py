# SPDX-License-Identifier: Apache-2.0
"""Fetch wrapper for the public chain endpoints: one attempt, a timeout, a size
limit, and statuses mapped to stable errors. Upstream text never reaches an
error message."""

from __future__ import annotations

import json
from typing import Any, Awaitable, Callable

from .errors import UNEXPECTED, ToolError

DEFAULT_TIMEOUT_S = 10.0
DEFAULT_MAX_RESPONSE_BYTES = 4 * 1024 * 1024

# (method, url, body) -> (status, text)
Fetch = Callable[[str, str, "str | None"], Awaitable["tuple[int, str]"]]


class TooLarge(Exception):
    pass


def default_fetch(timeout_s: float, max_bytes: int, user_agent: str | None) -> Fetch:
    async def fetch(method: str, url: str, body: str | None) -> tuple[int, str]:
        import httpx2

        headers = {"accept": "application/json"}
        if body is not None:
            headers["content-type"] = "application/json"
        if user_agent:
            headers["user-agent"] = user_agent
        async with httpx2.AsyncClient(timeout=timeout_s, follow_redirects=False) as client:
            async with client.stream(method, url, content=body, headers=headers) as res:
                declared = res.headers.get("content-length")
                if declared and declared.isdigit() and int(declared) > max_bytes:
                    raise TooLarge()
                chunks: list[bytes] = []
                total = 0
                async for chunk in res.aiter_bytes():
                    total += len(chunk)
                    if total > max_bytes:
                        raise TooLarge()
                    chunks.append(chunk)
                return res.status_code, b"".join(chunks).decode("utf-8", "replace")

    return fetch


class RpcError(Exception):
    def __init__(self, code: int, message: str, data: str | None) -> None:
        super().__init__("json-rpc error")
        self.rpc_code = code
        self.rpc_message = message
        self.rpc_data = data


class Upstream:
    def __init__(
        self,
        fetch: Fetch | None = None,
        timeout_s: float = DEFAULT_TIMEOUT_S,
        max_response_bytes: int = DEFAULT_MAX_RESPONSE_BYTES,
        user_agent: str | None = None,
    ) -> None:
        self._fetch = fetch or default_fetch(timeout_s, max_response_bytes, user_agent)
        self.max_response_bytes = max_response_bytes

    async def request(self, url: str, method: str = "GET", body: str | None = None) -> tuple[int, Any]:
        try:
            status, text = await self._fetch(method, url, body)
        except TooLarge:
            raise ToolError("UPSTREAM_UNAVAILABLE", "The network endpoint returned a response larger than this server accepts.") from None
        except ToolError:
            raise
        except Exception:
            raise ToolError("UPSTREAM_UNAVAILABLE", "The network endpoint did not answer.") from None
        if len(text.encode("utf-8")) > self.max_response_bytes:
            raise ToolError("UPSTREAM_UNAVAILABLE", "The network endpoint returned a response larger than this server accepts.")
        parsed: Any = None
        if text:
            try:
                parsed = json.loads(text)
            except ValueError:
                parsed = None
        return status, parsed

    async def get_json(self, url: str, passthrough: tuple[int, ...] = ()) -> tuple[int, Any]:
        status, body = await self.request(url)
        if status in passthrough:
            return status, body
        check_status(status, body)
        return status, body

    async def post_json(self, url: str, payload: Any, passthrough: tuple[int, ...] = ()) -> tuple[int, Any]:
        status, body = await self.request(url, "POST", dumps(payload))
        if status in passthrough:
            return status, body
        check_status(status, body)
        return status, body

    async def json_rpc(self, url: str, method: str, params: Any) -> Any:
        status, body = await self.request(url, "POST", dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}))
        check_status(status, body)
        b = as_dict(body)
        if "error" in b and b["error"] is not None:
            err = as_dict(b["error"])
            data = err.get("data")
            hex_data = data if isinstance(data, str) and _is_hex0x(data) else None
            raise RpcError(err["code"] if isinstance(err.get("code"), int) else 0, err["message"] if isinstance(err.get("message"), str) else "", hex_data)
        if "result" not in b:
            raise ToolError("UPSTREAM_UNAVAILABLE", UNEXPECTED)
        return b["result"]


def _is_hex0x(s: str) -> bool:
    if not s.startswith("0x"):
        return False
    return all(c in "0123456789abcdefABCDEF" for c in s[2:])


def dumps(v: Any) -> str:
    """JSON the way JSON.stringify writes it (compact, key order kept)."""
    return json.dumps(v, separators=(",", ":"), ensure_ascii=False)


def check_status(status: int, body: Any) -> None:
    if 200 <= status < 300:
        if body is None:
            raise ToolError("UPSTREAM_UNAVAILABLE", UNEXPECTED)
        return
    if status == 404:
        raise ToolError("NOT_FOUND", "Not found on this network.")
    if status == 429:
        raise ToolError("RATE_LIMITED", "The network endpoint is rate limiting requests. Try again later.")
    if status == 501:
        raise ToolError("NOT_AVAILABLE_ON_CHAIN", "This network does not serve this query.")
    if status == 400:
        code = as_dict(body).get("code")
        if code == 5:
            raise ToolError("NOT_FOUND", "Not found on this network.")
        if code == 12:
            raise ToolError("NOT_AVAILABLE_ON_CHAIN", "This network does not serve this query.")
        raise ToolError("INVALID_INPUT", "The network rejected the request arguments.")
    raise ToolError("UPSTREAM_UNAVAILABLE", "The network endpoint is unavailable. Try again later.")


def as_dict(v: Any) -> dict[str, Any]:
    return v if isinstance(v, dict) else {}


def as_list(v: Any) -> list[Any]:
    return v if isinstance(v, list) else []


def as_str(v: Any) -> str:
    if isinstance(v, str):
        return v
    if isinstance(v, bool):
        return ""
    if isinstance(v, (int, float)):
        return _num_str(v)
    return ""


def _num_str(v: int | float) -> str:
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v)
