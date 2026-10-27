# SPDX-License-Identifier: Apache-2.0
"""Recorded upstream answers shared with the TypeScript tests
(packages/core/test/fixtures), served back offline."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "packages" / "core" / "test" / "fixtures"
EXPECTED = FIXTURES / "expected"


def load_fixture(scenario: str) -> dict[str, Any]:
    return json.loads((FIXTURES / f"{scenario}.json").read_text())


def replay_fetch(fixture: dict[str, Any], missing: list[str] | None = None):
    table = {f"{e['method']} {e['url']} {e.get('body', '')}": e for e in fixture["exchanges"]}

    async def fetch(method: str, url: str, body: str | None) -> tuple[int, str]:
        key = f"{method} {url} {body or ''}"
        e = table.get(key)
        if e is None:
            if missing is not None:
                missing.append(key)
            raise RuntimeError(f"no recorded answer for {method} {url}")
        r = e["response"]
        return e["status"], r if isinstance(r, str) else json.dumps(r)

    return fetch


def constant_fetch(status: int, body: Any):
    async def fetch(method: str, url: str, b: str | None) -> tuple[int, str]:
        return status, body if isinstance(body, str) else json.dumps(body)

    return fetch


def no_fetch():
    async def fetch(method: str, url: str, b: str | None) -> tuple[int, str]:
        raise AssertionError("no request expected")

    return fetch


def golden_ids() -> list[str]:
    return sorted(p.stem for p in EXPECTED.glob("*.json"))


@pytest.fixture
def anyio_backend():
    return "asyncio"
