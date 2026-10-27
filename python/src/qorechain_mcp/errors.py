# SPDX-License-Identifier: Apache-2.0
"""Stable error codes. Messages are written here, never copied from an upstream response."""

from __future__ import annotations

from typing import Any

ERROR_CODES = (
    "NOT_FOUND",
    "INVALID_INPUT",
    "UPSTREAM_UNAVAILABLE",
    "NOT_AVAILABLE_ON_CHAIN",
    "RATE_LIMITED",
    "UNAUTHORIZED",
    "INTERNAL_ERROR",
)


class ToolError(Exception):
    def __init__(self, code: str, message: str, details: dict[str, Any] | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details

    def to_json(self) -> dict[str, Any]:
        out: dict[str, Any] = {"code": self.code, "message": self.message}
        if self.details is not None:
            out["details"] = self.details
        return out


def to_public_error(err: BaseException) -> dict[str, Any]:
    """The public form of any exception; anything but a ToolError becomes generic."""
    if isinstance(err, ToolError):
        return err.to_json()
    return {"code": "INTERNAL_ERROR", "message": "The request could not be completed."}


UNAVAILABLE = "The network endpoint is unavailable. Try again later."
UNEXPECTED = "The network endpoint returned an unexpected answer."
