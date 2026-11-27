"""Runtime settings: environment variables layered over the defaults in ``config.py``."""

from __future__ import annotations

import os
import re
from dataclasses import dataclass

from . import config


class ConfigError(RuntimeError):
    """Raised when the server is started with missing or invalid configuration."""


def env_str(name: str, default: str | None = None) -> str | None:
    value = os.environ.get(name)
    if value is None or not value.strip():
        return default
    return value.strip()


def env_list(name: str, default: list[str] | tuple[str, ...] = ()) -> tuple[str, ...]:
    raw = os.environ.get(name)
    if raw is None:
        return tuple(default)
    return tuple(part.strip() for part in raw.split(",") if part.strip())


def env_int(name: str, default: int) -> int:
    raw = env_str(name)
    if raw is None:
        return default
    try:
        return int(raw)
    except ValueError as exc:
        raise ConfigError(f"{name} must be an integer, got {raw!r}") from exc


def env_bool(name: str, default: bool) -> bool:
    raw = env_str(name)
    if raw is None:
        return default
    if raw.lower() in ("1", "true", "yes", "on"):
        return True
    if raw.lower() in ("0", "false", "no", "off"):
        return False
    raise ConfigError(f"{name} must be true or false, got {raw!r}")


def require_env(name: str) -> str:
    value = env_str(name)
    if value is None:
        raise ConfigError(f"{name} is not set")
    return value


_ENV_LINE = re.compile(r"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$")


def load_env_file(path: str) -> int:
    """Load ``KEY=VALUE`` lines from a dotenv file if it exists; variables already set are kept.

    Supports comments, blank lines, ``export`` prefixes and single- or double-quoted values
    (no interpolation). Returns the number of variables set.
    """
    try:
        with open(path, encoding="utf-8") as fh:
            lines = fh.read().splitlines()
    except FileNotFoundError:
        return 0
    loaded = 0
    for number, line in enumerate(lines, 1):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        match = _ENV_LINE.match(line)
        if match is None:
            raise ConfigError(f"{path}:{number}: expected KEY=VALUE")
        key, raw = match.groups()
        if len(raw) >= 2 and raw[0] == raw[-1] and raw[0] in "\"'":
            value = raw[1:-1]
            if raw[0] == '"':
                value = value.replace("\\n", "\n").replace('\\"', '"')
        else:
            value = re.split(r"\s+#", raw, maxsplit=1)[0].strip()
        if key not in os.environ:
            os.environ[key] = value
            loaded += 1
    return loaded


@dataclass(frozen=True)
class Settings:
    transport: str
    host: str
    port: int
    path: str
    stateless: bool
    json_response: bool
    log_level: str
    log_format: str
    local_scopes: tuple[str, ...]
    trusted_hosts: tuple[str, ...]
    cors_origins: tuple[str, ...]
    max_request_bytes: int
    rate_limit_per_minute: int
    rate_limit_burst: int
    allow_private_networks: bool
    egress_allowed_hosts: tuple[str, ...]
    metrics_enabled: bool

    @classmethod
    def from_env(cls) -> Settings:
        transport = env_str("MCP_TRANSPORT", config.DEFAULT_TRANSPORT) or config.DEFAULT_TRANSPORT
        if transport not in config.TRANSPORTS:
            raise ConfigError(f"MCP_TRANSPORT must be one of {', '.join(config.TRANSPORTS)}, got {transport!r}")
        port = env_int("MCP_PORT", config.HTTP_PORT)
        if not 0 < port < 65536:
            raise ConfigError(f"MCP_PORT must be between 1 and 65535, got {port}")
        rate = config.SECURITY.get("rate_limit") or {}
        log_format = (env_str("LOG_FORMAT", config.LOG_FORMAT) or "json").lower()
        if log_format not in ("json", "text"):
            raise ConfigError("LOG_FORMAT must be 'json' or 'text'")
        return cls(
            transport=transport,
            host=env_str("MCP_HOST", config.HTTP_HOST) or config.HTTP_HOST,
            port=port,
            path=config.HTTP_PATH,
            stateless=config.STATELESS_HTTP,
            json_response=config.JSON_RESPONSE,
            log_level=(env_str("LOG_LEVEL", config.LOG_LEVEL) or "INFO").upper(),
            log_format=log_format,
            local_scopes=env_list("MCP_LOCAL_SCOPES", config.LOCAL_SCOPES),
            trusted_hosts=env_list("MCP_TRUSTED_HOSTS", config.SECURITY["trusted_hosts"]),
            cors_origins=env_list("MCP_CORS_ORIGINS", config.SECURITY["cors_origins"]),
            max_request_bytes=env_int("MCP_MAX_REQUEST_BYTES", config.SECURITY["max_request_bytes"]),
            rate_limit_per_minute=env_int("MCP_RATE_LIMIT_PER_MINUTE", rate.get("requests_per_minute", 0)),
            rate_limit_burst=env_int("MCP_RATE_LIMIT_BURST", rate.get("burst", 0)),
            allow_private_networks=env_bool("MCP_ALLOW_PRIVATE_NETWORKS", config.SECURITY["allow_private_networks"]),
            egress_allowed_hosts=env_list("MCP_EGRESS_ALLOWED_HOSTS", config.SECURITY["allowed_hosts"]),
            metrics_enabled=env_bool("MCP_METRICS", config.METRICS),
        )


_settings: Settings | None = None


def get_settings() -> Settings:
    global _settings
    if _settings is None:
        _settings = Settings.from_env()
    return _settings


def reset_settings() -> None:
    """Forget cached settings (used by tests that change the environment)."""
    global _settings
    _settings = None
