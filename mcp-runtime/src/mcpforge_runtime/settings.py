"""Service configuration, read once from the environment."""

from __future__ import annotations

import os
from dataclasses import dataclass


def _int(name: str, default: int, *, minimum: int = 1) -> int:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        return max(minimum, int(raw))
    except ValueError:
        raise ValueError(f"{name} must be an integer, got {raw!r}.") from None


def _bool(name: str, default: bool = False) -> bool:
    raw = os.environ.get(name, "").strip().lower()
    if not raw:
        return default
    return raw in ("1", "true", "yes")


@dataclass(frozen=True)
class Settings:
    internal_token: str | None = None
    driver: str = "docker"
    sandbox_network: str = "mcpforge-sandbox"
    default_memory_mb: int = 512
    default_cpus: float = 1.0
    allow_unsafe_process_driver: bool = False
    port: int = 8092
    log_level: str = "INFO"

    @classmethod
    def from_env(cls) -> Settings:
        token = os.environ.get("RUNTIME_INTERNAL_TOKEN", "").strip() or None
        driver = os.environ.get("RUNTIME_DRIVER", "docker").strip().lower()
        if driver not in ("docker", "process"):
            driver = "docker"
        return cls(
            internal_token=token,
            driver=driver,
            sandbox_network=os.environ.get("RUNTIME_SANDBOX_NETWORK", cls.sandbox_network).strip(),
            default_memory_mb=_int("RUNTIME_DEFAULT_MEMORY_MB", cls.default_memory_mb),
            default_cpus=float(
                os.environ.get("RUNTIME_DEFAULT_CPUS", str(cls.default_cpus)).strip()
                or cls.default_cpus
            ),
            allow_unsafe_process_driver=_bool("RUNTIME_ALLOW_UNSAFE_PROCESS_DRIVER"),
            port=_int("PORT", cls.port),
            log_level=os.environ.get("LOG_LEVEL", "INFO").strip().upper() or "INFO",
        )
