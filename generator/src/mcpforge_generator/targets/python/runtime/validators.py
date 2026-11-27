"""Validators for JSON Schema keywords that Pydantic does not express natively."""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from typing import Any


def unique_items(values: list[Any]) -> list[Any]:
    seen: set[str] = set()
    for value in values:
        marker = json.dumps(value, sort_keys=True, default=str)
        if marker in seen:
            raise ValueError("Array items must be unique")
        seen.add(marker)
    return values


def matches(pattern: str) -> Callable[[str], str]:
    compiled = re.compile(pattern)

    def check(value: str) -> str:
        if not compiled.search(value):
            raise ValueError(f"String does not match pattern {pattern!r}")
        return value

    return check
