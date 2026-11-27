"""JSON conversion and argument templating used by tool handlers.

Structured templates (paths, query strings, headers, bodies, keys, filters) use ``{param}``.
A value that is exactly ``"{param}"`` keeps the argument's JSON type; placeholders inside a
longer string are substituted as text. Arguments inside a MongoDB ``$regex`` are escaped so
they match literally. Free-text templates (LLM prompts, MCP prompts) use ``{{param}}``.
"""

from __future__ import annotations

import base64
import datetime
import decimal
import enum
import json
import re
import uuid
from collections.abc import Mapping
from typing import Any

from pydantic import BaseModel

PLACEHOLDER = re.compile(r"\{([A-Za-z_][A-Za-z0-9_]*)\}")
TEXT_PLACEHOLDER = re.compile(r"\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}")
_PATH_TOKEN = re.compile(r"[^.\[\]]+|\[(\d+)\]")


def to_jsonable(value: Any) -> Any:
    """Convert driver and model values into plain JSON-compatible Python values."""
    if value is None or isinstance(value, (bool, int, float, str)):
        return value
    if isinstance(value, BaseModel):
        return value.model_dump(mode="json", by_alias=True)
    if isinstance(value, Mapping):
        return {str(k): to_jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple, set, frozenset)):
        items = [to_jsonable(v) for v in value]
        return sorted(items, key=repr) if isinstance(value, (set, frozenset)) else items
    if isinstance(value, decimal.Decimal):
        if value.is_finite() and value == value.to_integral_value() and abs(value) < 2**53:
            return int(value)
        return float(value)
    if isinstance(value, (datetime.datetime, datetime.date, datetime.time)):
        return value.isoformat()
    if isinstance(value, datetime.timedelta):
        return value.total_seconds()
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, (bytes, bytearray, memoryview)):
        return base64.b64encode(bytes(value)).decode("ascii")
    if isinstance(value, enum.Enum):
        return to_jsonable(value.value)
    if hasattr(value, "items") and callable(value.items):
        return {str(k): to_jsonable(v) for k, v in value.items()}
    return str(value)


def normalize_args(args: Mapping[str, Any]) -> dict[str, Any]:
    """Turn validated tool arguments into plain values; dates and UUIDs are kept for database drivers."""

    def convert(value: Any) -> Any:
        if isinstance(value, BaseModel):
            return {k: convert(v) for k, v in value.model_dump(by_alias=True).items()}
        if isinstance(value, Mapping):
            return {str(k): convert(v) for k, v in value.items()}
        if isinstance(value, (list, tuple)):
            return [convert(v) for v in value]
        return value

    return {k: convert(v) for k, v in args.items()}


def _text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "true" if value else "false"
    plain = to_jsonable(value)
    if isinstance(plain, (dict, list)):
        return json.dumps(plain, ensure_ascii=False)
    return str(plain)


def render_string(template: str, args: Mapping[str, Any]) -> Any:
    whole = PLACEHOLDER.fullmatch(template)
    if whole:
        return args.get(whole.group(1))
    return PLACEHOLDER.sub(lambda m: _text(args.get(m.group(1))), template)


def render_structured(template: Any, args: Mapping[str, Any], *, drop_missing: bool = True) -> Any:
    """Render ``{param}`` placeholders recursively.

    With ``drop_missing``, object entries whose value is a single placeholder for an argument
    that was not provided (``None``) are omitted, so optional arguments disappear from
    queries and bodies instead of being sent as ``null``.
    """
    if isinstance(template, str):
        return render_string(template, args)
    if isinstance(template, Mapping):
        out: dict[str, Any] = {}
        for key, value in template.items():
            if key == "$regex" and isinstance(value, str):
                rendered = _render_regex(value, args)
            else:
                rendered = render_structured(value, args, drop_missing=drop_missing)
            if (
                drop_missing
                and rendered is None
                and (isinstance(value, Mapping) or (isinstance(value, str) and PLACEHOLDER.fullmatch(value)))
            ):
                continue
            out[str(render_string(str(key), args))] = rendered
        if "$regex" in template and "$regex" not in out:
            return None
        return out
    if isinstance(template, list):
        return [render_structured(v, args, drop_missing=drop_missing) for v in template]
    return template


def _render_regex(template: str, args: Mapping[str, Any]) -> str | None:
    """Arguments inside a ``$regex`` match literally; only the template's own text is a pattern."""
    whole = PLACEHOLDER.fullmatch(template)
    if whole and args.get(whole.group(1)) is None:
        return None
    return PLACEHOLDER.sub(lambda m: re.escape(_text(args.get(m.group(1)))), template)


def render_text(template: str | None, args: Mapping[str, Any]) -> str:
    if not template:
        return ""
    return TEXT_PLACEHOLDER.sub(lambda m: _text(args.get(m.group(1))), template)


def extract_path(data: Any, path: str | None) -> Any:
    """Follow a dotted path such as ``data.items`` or ``results[0].name`` into a JSON value."""
    if not path:
        return data
    current = data
    for match in _PATH_TOKEN.finditer(path):
        token = match.group(1) if match.group(1) is not None else match.group(0)
        if isinstance(current, list):
            if not token.lstrip("-").isdigit():
                raise KeyError(f"Expected a list index in response path {path!r}, got {token!r}")
            current = current[int(token)]
        elif isinstance(current, Mapping):
            if token not in current:
                raise KeyError(f"Response has no field {token!r} (path {path!r})")
            current = current[token]
        else:
            raise KeyError(f"Cannot follow {token!r} in response path {path!r}")
    return current


def dumps(value: Any) -> str:
    return json.dumps(to_jsonable(value), ensure_ascii=False, indent=2)
