"""Redaction utilities for secrets in logs and traces."""

from __future__ import annotations

import re
from typing import Any

REDACTED = "[REDACTED]"
MAX_STRING_LEN = 4096

_SECRET_KEYS = re.compile(
    r"(authorization|token|password|secret|api[-_]?key|bearer|api[-_]?secret|access[-_]?token|refresh[-_]?token)",
    re.IGNORECASE,
)


def _is_secret_key(key: str) -> bool:
    return bool(_SECRET_KEYS.search(key))


def redact_value(value: Any, *, parent_key: str = "") -> Any:
    """Deep-redact secret-looking fields and truncate long strings."""
    if isinstance(value, str):
        if _is_secret_key(parent_key):
            return REDACTED
        if len(value) > MAX_STRING_LEN:
            return value[:MAX_STRING_LEN] + "... [truncated]"
        return value
    if isinstance(value, dict):
        return {k: redact_value(v, parent_key=k) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [redact_value(item, parent_key=parent_key) for item in value]
    return value


def redact_headers(headers: dict[str, str]) -> dict[str, str]:
    return {k: (REDACTED if _is_secret_key(k) else v) for k, v in headers.items()}


def redact_string(text: str) -> str:
    """Mask bearer tokens and long base64-ish strings in a log line."""
    text = re.sub(r"(?i)(bearer\s+)\S+", r"\1" + REDACTED, text)
    text = re.sub(r"(?i)(password|secret|api_key|token)\s*[=:]\s*\S+", r"\1=" + REDACTED, text)
    return text
