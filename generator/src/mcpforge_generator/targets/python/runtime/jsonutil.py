"""JSON conversion and argument templating used by tool handlers.

Structured templates (paths, query strings, headers, bodies, keys, filters) use ``{param}``.
A value that is exactly ``"{param}"`` keeps the argument's JSON type; placeholders inside a
longer string are substituted as text. An optional segment ``{? label:{label}}`` is kept only
when every placeholder inside it has a non-empty value. Arguments inside a MongoDB ``$regex``
are escaped so they match literally. Free-text templates (LLM prompts, MCP prompts) use
``{{param}}``. Names starting with ``$`` are built-in values: ``$now``, ``$today``, ``$time``
(``HH:MM:SS`` text) and ``$principal``.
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

# "$"-prefixed names are built-in values ({$now}, {$principal}) that the server supplies.
PLACEHOLDER = re.compile(r"\{(\$?[A-Za-z_][A-Za-z0-9_]*)\}")
OPTIONAL_SEGMENT = re.compile(r"\{\?((?:[^{}]|\{\$?[A-Za-z_][A-Za-z0-9_]*\})*)\}")
TEXT_PLACEHOLDER = re.compile(r"\{\{\s*(\$?[A-Za-z_][A-Za-z0-9_]*)\s*\}\}")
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


def clock_values() -> dict[str, Any]:
    now = datetime.datetime.now(datetime.UTC)
    return {"$now": now, "$today": now.date(), "$time": now.strftime("%H:%M:%S")}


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


def expand_optional(template: str, args: Mapping[str, Any]) -> str:
    """Keep ``{? ...}`` segments whose placeholders all have non-empty values and drop the rest."""

    def segment(match: re.Match[str]) -> str:
        inner = match.group(1)
        return inner if all(args.get(name) not in (None, "") for name in PLACEHOLDER.findall(inner)) else ""

    return OPTIONAL_SEGMENT.sub(segment, template) if "{?" in template else template


def render_string(template: str, args: Mapping[str, Any]) -> Any:
    if "{?" in template:
        template = expand_optional(template, args)
        if not template.strip():
            return None
    whole = PLACEHOLDER.fullmatch(template)
    if whole:
        return args.get(whole.group(1))
    return PLACEHOLDER.sub(lambda m: _text(args.get(m.group(1))), template)


def _may_vanish(value: Any) -> bool:
    """Template values that render to nothing when the arguments they use are missing."""
    if isinstance(value, (Mapping, list)):
        return True
    return isinstance(value, str) and bool(PLACEHOLDER.fullmatch(value) or OPTIONAL_SEGMENT.search(value))


def render_structured(template: Any, args: Mapping[str, Any], *, drop_missing: bool = True) -> Any:
    """Render ``{param}`` placeholders recursively.

    With ``drop_missing``, object entries whose value is a single placeholder for an argument
    that was not provided (``None``) are omitted, so optional arguments disappear from
    queries and bodies instead of being sent as ``null``. A nested object that loses every
    entry this way is omitted too: ``{"price": {"$gte": "{min}"}}`` without ``min`` is no
    constraint at all, not ``{"price": {}}``. The same holds for objects in lists, so an
    optional ``$match`` stage leaves a pipeline and an ``$or`` whose branches all depend on
    missing arguments disappears instead of becoming ``[{}]``. A string made only of optional
    segments that are all dropped is omitted as well.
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
            if drop_missing and (
                (rendered is None and _may_vanish(value)) or (isinstance(value, Mapping) and value and rendered == {})
            ):
                continue
            new_key = render_string(str(key), args)
            if new_key in (None, "") and drop_missing:
                continue
            out[str(new_key)] = rendered
        if "$regex" in template and "$regex" not in out:
            return None
        return out
    if isinstance(template, list):
        items = []
        for value in template:
            rendered = render_structured(value, args, drop_missing=drop_missing)
            if drop_missing and isinstance(value, Mapping) and value and (rendered is None or rendered == {}):
                continue
            items.append(rendered)
        if drop_missing and template and not items:
            return None
        return items
    return template


def _render_regex(template: str, args: Mapping[str, Any]) -> str | None:
    """Arguments inside a ``$regex`` match literally; only the template's own text is a pattern."""
    if "{?" in template:
        template = expand_optional(template, args)
        if not template:
            return None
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
