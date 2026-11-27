"""Deterministic sample values that satisfy a manifest schema.

Used for generated tests, playground example arguments and README usage examples.
"""

from __future__ import annotations

import math
from typing import Any

from ..manifest.models import SchemaNode

_FORMAT_SAMPLES = {
    "date": "2026-01-15",
    "date-time": "2026-01-15T10:30:00Z",
    "time": "10:30:00",
    "email": "user@example.com",
    "uri": "https://example.com/resource",
    "uuid": "6f1c2a8e-3b4d-4c5e-9f60-7a8b9c0d1e2f",
}

_NAME_HINTS: list[tuple[tuple[str, ...], Any]] = [
    (("email",), "user@example.com"),
    (("url", "uri", "link", "website"), "https://example.com"),
    (("owner", "org", "organization"), "octocat"),
    (("repo", "repository"), "hello-world"),
    (("name", "title"), "Example"),
    (("query", "search", "term", "keyword"), "example"),
    (("path", "file", "filename"), "notes/example.txt"),
    (("status", "state"), "open"),
    (("currency",), "USD"),
    (("country",), "US"),
    (("language", "lang"), "en"),
    (("sku",), "SKU-1001"),
    (("description", "notes", "comment", "message", "body", "text", "content"), "Example text"),
    (("key",), "example-key"),
]


def _string_sample(node: SchemaNode, name: str) -> str:
    if node.format in _FORMAT_SAMPLES:
        return _FORMAT_SAMPLES[node.format]
    value = "example"
    lname = name.lower()
    for keys, hint in _NAME_HINTS:
        if any(k in lname for k in keys):
            value = str(hint)
            break
    if node.pattern:
        value = _pattern_sample(node.pattern, value)
    if node.min_length is not None and len(value) < node.min_length:
        value = value.ljust(node.min_length, "x")
    if node.max_length is not None and len(value) > node.max_length:
        value = value[: node.max_length]
    return value


def _pattern_sample(pattern: str, fallback: str) -> str:
    import re

    candidates = [
        fallback,
        "example",
        "abc",
        "ABC",
        "a1",
        "A1",
        "abc123",
        "2026-01-15",
        "user@example.com",
        "SKU-1001",
        "x",
        "1",
        "123",
        "en",
        "US",
        "USD",
        "+15555550123",
        "https://example.com",
        "65f1c0ffee0000000000abcd",
        "123e4567-e89b-12d3-a456-426614174000",
    ]
    for c in candidates:
        if re.search(pattern, c):
            return c
    return fallback


def _number_sample(node: SchemaNode, integer: bool, name: str) -> int | float:
    eps = 1 if integer else 0.5
    lo = node.minimum
    hi = node.maximum
    if node.exclusive_minimum is not None:
        lo = max(lo if lo is not None else -math.inf, node.exclusive_minimum + eps)
    if node.exclusive_maximum is not None:
        hi = min(hi if hi is not None else math.inf, node.exclusive_maximum - eps)
    if lo is not None and hi is not None and lo > hi:
        mid = (
            (node.exclusive_minimum if node.exclusive_minimum is not None else lo)
            + (node.exclusive_maximum if node.exclusive_maximum is not None else hi)
        ) / 2
        return int(mid) if integer else mid
    lname = name.lower()
    preferred = 1
    if any(k in lname for k in ("limit", "count", "size", "per_page", "top")):
        preferred = 10
    elif any(k in lname for k in ("price", "amount", "cost", "total")):
        preferred = 25 if integer else 24.99
    elif any(k in lname for k in ("year",)):
        preferred = 2026
    elif any(k in lname for k in ("month",)):
        preferred = 1
    value: float = preferred
    if lo is not None and value < lo:
        value = lo
    if hi is not None and value > hi:
        value = hi
    if node.multiple_of:
        step = node.multiple_of
        value = math.ceil(value / step) * step
        if hi is not None and value > hi:
            value = math.floor(hi / step) * step
    if integer:
        result = math.ceil(value)
        if hi is not None and result > hi:
            result = math.floor(hi)
        return int(result)
    return round(float(value), 6)


def sample(node: SchemaNode | None, name: str = "", *, include_optional: bool = False, depth: int = 0) -> Any:
    """Return a value valid for ``node``. Optional object properties are skipped unless asked."""
    if node is None:
        return None
    if node.examples:
        return node.examples[0]
    if node.has_default and node.default is not None:
        return node.default
    if node.enum:
        return node.enum[0]
    match node.type:
        case "string":
            return _string_sample(node, name)
        case "integer":
            return _number_sample(node, True, name)
        case "number":
            return _number_sample(node, False, name)
        case "boolean":
            return True
        case "array":
            count = max(node.min_items or 0, 1)
            if node.max_items is not None:
                count = min(count, node.max_items)
            if depth > 4 or node.items is None:
                return []
            items = [sample(node.items, name, include_optional=include_optional, depth=depth + 1) for _ in range(count)]
            if node.unique_items and count > 1:
                items = _make_unique(items, node.items)
            return items
        case "object":
            if depth > 4:
                return {}
            props = node.properties or {}
            required = set(node.required or [])
            out: dict[str, Any] = {}
            for pname, child in props.items():
                if pname in required or include_optional:
                    out[pname] = sample(child, pname, include_optional=include_optional, depth=depth + 1)
            return out
    return None


def _make_unique(items: list[Any], node: SchemaNode) -> list[Any]:
    out = []
    for i, item in enumerate(items):
        if isinstance(item, str):
            out.append(f"{item}{i + 1}" if i else item)
        elif isinstance(item, (int, float)) and not isinstance(item, bool):
            out.append(item + i)
        else:
            out.append(item)
    return out


def sample_arguments(schema: SchemaNode, *, include_optional: bool = False) -> dict[str, Any]:
    value = sample(schema, include_optional=include_optional)
    return value if isinstance(value, dict) else {}


def sample_output(schema: SchemaNode | None) -> Any:
    """A full sample result (optional properties included) used for mocked upstream responses."""
    if schema is None:
        return {"ok": True}
    return sample(schema, include_optional=True)
