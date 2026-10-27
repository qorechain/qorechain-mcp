# SPDX-License-Identifier: Apache-2.0
"""Input validation against the tool's JSON Schema (from tools.json, generated
from the TypeScript schemas). Messages follow the TypeScript server's wording."""

from __future__ import annotations

from typing import Any

from .errors import ToolError


class _Issue(Exception):
    def __init__(self, kind: str, path: str) -> None:
        self.kind = kind
        self.path = path


def _check(schema: dict[str, Any], value: Any, path: str) -> None:
    if "anyOf" in schema:
        for option in schema["anyOf"]:
            try:
                _check(option, value, path)
                return
            except _Issue:
                continue
        raise _Issue("type", path)
    if "const" in schema and value != schema["const"]:
        raise _Issue("value", path)
    if "enum" in schema:
        if value not in schema["enum"] or isinstance(value, bool) != isinstance(schema["enum"][0], bool):
            raise _Issue("value" if isinstance(value, str) else "type", path)
        return
    t = schema.get("type")
    if t == "string":
        if not isinstance(value, str):
            raise _Issue("type", path)
        if "maxLength" in schema and len(value) > schema["maxLength"]:
            raise _Issue("big", path)
    elif t in ("number", "integer"):
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise _Issue("type", path)
        if t == "integer" and not float(value).is_integer():
            raise _Issue("type", path)
        if "maximum" in schema and value > schema["maximum"]:
            raise _Issue("big", path)
        if "minimum" in schema and value < schema["minimum"]:
            raise _Issue("small", path)
    elif t == "boolean":
        if not isinstance(value, bool):
            raise _Issue("type", path)
    elif t == "array":
        if not isinstance(value, list):
            raise _Issue("type", path)
        if "maxItems" in schema and len(value) > schema["maxItems"]:
            raise _Issue("big", path)
        for i, item in enumerate(value):
            _check(schema.get("items", {}), item, f"{path}.{i}" if path else str(i))
    elif t == "object":
        if not isinstance(value, dict):
            raise _Issue("type", path)
        props = schema.get("properties", {})
        for k in schema.get("required", []):
            if k not in value:
                raise _Issue("type", f"{path}.{k}" if path else k)
        for k, v in value.items():
            if k in props:
                _check(props[k], v, f"{path}.{k}" if path else k)


def validate_input(schema: dict[str, Any], args: Any) -> dict[str, Any]:
    if args is None:
        args = {}
    if not isinstance(args, dict):
        raise ToolError("INVALID_INPUT", "Invalid input: input has the wrong type or is missing.")
    unknown = [k for k in args if k not in schema.get("properties", {})]
    if unknown:
        raise ToolError("INVALID_INPUT", f"Invalid input: unknown field(s) {', '.join(chr(34) + k + chr(34) for k in unknown)}.")
    try:
        _check(schema, args, "")
    except _Issue as issue:
        where = f'"{issue.path}"' if issue.path else "input"
        text = {
            "type": f"{where} has the wrong type or is missing",
            "big": f"{where} is too long or too large",
            "small": f"{where} is too short or too small",
            "value": f"{where} has a value that is not allowed",
        }[issue.kind]
        raise ToolError("INVALID_INPUT", f"Invalid input: {text}.") from None
    return args
