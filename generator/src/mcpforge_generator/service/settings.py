"""Service configuration, read once from the environment."""

from __future__ import annotations

import os
from dataclasses import dataclass

MIB = 1024 * 1024


def _int(name: str, default: int, *, minimum: int = 1) -> int:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        return max(minimum, int(raw))
    except ValueError:
        raise ValueError(f"{name} must be an integer, got {raw!r}.") from None


def _float(name: str, default: float) -> float:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        return max(1.0, float(raw))
    except ValueError:
        raise ValueError(f"{name} must be a number, got {raw!r}.") from None


@dataclass(frozen=True)
class Settings:
    internal_token: str | None = None
    max_request_bytes: int = 12 * MIB
    """OpenAPI documents may be 5 MiB; JSON string escaping can grow them further inside a request body."""
    request_timeout: float = 120.0
    ai_timeout: float = 330.0
    max_concurrency: int = 4
    """Concurrent CPU-bound jobs (validation, generation, imports); further requests queue."""
    log_level: str = "INFO"
    log_format: str = "json"

    @classmethod
    def from_env(cls) -> Settings:
        token = os.environ.get("GENERATOR_INTERNAL_TOKEN", "").strip() or None
        spec_timeout = _float("AI_SPEC_TIMEOUT_SECONDS", 300.0)
        log_format = os.environ.get("LOG_FORMAT", "json").strip().lower()
        return cls(
            internal_token=token,
            max_request_bytes=_int("GENERATOR_MAX_REQUEST_BYTES", cls.max_request_bytes, minimum=64 * 1024),
            request_timeout=_float("GENERATOR_REQUEST_TIMEOUT_SECONDS", cls.request_timeout),
            ai_timeout=spec_timeout + 30.0,
            max_concurrency=_int("GENERATOR_MAX_CONCURRENCY", cls.max_concurrency),
            log_level=os.environ.get("LOG_LEVEL", "INFO").strip().upper() or "INFO",
            log_format=log_format if log_format in ("json", "text") else "json",
        )
