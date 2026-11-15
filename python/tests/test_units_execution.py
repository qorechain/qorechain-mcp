# SPDX-License-Identifier: Apache-2.0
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
