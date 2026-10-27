# SPDX-License-Identifier: Apache-2.0
"""Every recorded scenario must give exactly the TypeScript server's output
(packages/core/test/fixtures/expected)."""

from __future__ import annotations

import json

import pytest
from conftest import EXPECTED, golden_ids, load_fixture, replay_fetch
from helpers import run_with


@pytest.mark.anyio
@pytest.mark.parametrize("scenario", golden_ids())
async def test_same_output_as_typescript(scenario: str) -> None:
    golden = json.loads((EXPECTED / f"{scenario}.json").read_text())
    missing: list[str] = []
    got = await run_with(replay_fetch(load_fixture(scenario), missing), golden["tool"], golden["input"])
    expected = {k: v for k, v in golden.items() if k not in ("tool", "input")}
    assert not missing, missing
    assert got == expected


def test_all_scenarios_present() -> None:
    assert len(golden_ids()) >= 24
