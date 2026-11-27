"""Redis adapter (redis-py asyncio). Every key is namespaced with the integration's key prefix."""

from __future__ import annotations

import asyncio
import json
from collections.abc import Mapping
from typing import Any

from ..jsonutil import render_string, to_jsonable
from ..settings import ConfigError, require_env
from .base import Adapter

WRITE_COMMANDS = frozenset({"set", "delete", "incr", "expire", "hset", "hdel", "lpush", "sadd"})


def _as_text(value: Any) -> str:
    if isinstance(value, str):
        return value
    plain = to_jsonable(value)
    return (
        json.dumps(plain, ensure_ascii=False) if isinstance(plain, (dict, list, bool)) or plain is None else str(plain)
    )


class RedisStore(Adapter):
    kind = "redis"

    def __init__(self, integration_id: str, name: str, *, url_env: str, key_prefix: str, read_only: bool) -> None:
        super().__init__(integration_id, name)
        self.url_env = url_env
        self.key_prefix = key_prefix
        self.read_only = read_only
        self._client: Any = None

    def _redis(self) -> Any:
        if self._client is None:
            import redis.asyncio as redis

            self._client = redis.from_url(
                require_env(self.url_env),
                decode_responses=True,
                socket_timeout=10,
                socket_connect_timeout=5,
                health_check_interval=30,
            )
        return self._client

    def _key(self, template: str, args: Mapping[str, Any]) -> str:
        key = _as_text(render_string(template, args))
        if not key or len(key) > 512 or any(ch in key for ch in "\r\n\t\x00"):
            raise self.error("Invalid key.", code="invalid_key")
        return f"{self.key_prefix}{key}"

    async def run(
        self,
        command: str,
        args: Mapping[str, Any],
        *,
        key: str,
        field: str | None = None,
        value: str | None = None,
        ttl_seconds: int | None = None,
        start: int = 0,
        stop: int = -1,
        count: int = 100,
    ) -> Any:
        if command in WRITE_COMMANDS and self.read_only:
            raise self.error(f"{self.name} is configured as read-only.", code="read_only")
        try:
            r = self._redis()
            if command == "scan":
                pattern = self._key(key, args)
                found: list[str] = []
                async for item in r.scan_iter(match=pattern, count=min(count, 1000)):
                    found.append(item[len(self.key_prefix) :])
                    if len(found) >= count:
                        break
                return sorted(found)
            k = self._key(key, args)
            f = _as_text(render_string(field, args)) if field is not None else None
            v = _as_text(render_string(value, args)) if value is not None else None
            if command == "get":
                return await r.get(k)
            if command == "set":
                await r.set(k, v if v is not None else "", ex=ttl_seconds)
                return {"ok": True, "key": k[len(self.key_prefix) :]}
            if command == "delete":
                return {"deleted": await r.delete(k)}
            if command == "exists":
                return bool(await r.exists(k))
            if command == "incr":
                result = await r.incr(k)
                if ttl_seconds:
                    await r.expire(k, ttl_seconds)
                return result
            if command == "expire":
                return bool(await r.expire(k, ttl_seconds or 60))
            if command == "ttl":
                return await r.ttl(k)
            if command == "hget":
                return await r.hget(k, f or "")
            if command == "hset":
                added = await r.hset(k, f or "", v if v is not None else "")
                if ttl_seconds:
                    await r.expire(k, ttl_seconds)
                return {"added": added}
            if command == "hgetall":
                return await r.hgetall(k)
            if command == "hdel":
                return {"deleted": await r.hdel(k, f or "")}
            if command == "lpush":
                length = await r.lpush(k, v if v is not None else "")
                if ttl_seconds:
                    await r.expire(k, ttl_seconds)
                return {"length": length}
            if command == "lrange":
                return await r.lrange(k, start, stop)
            if command == "sadd":
                added = await r.sadd(k, v if v is not None else "")
                if ttl_seconds:
                    await r.expire(k, ttl_seconds)
                return {"added": added}
            if command == "smembers":
                return sorted(await r.smembers(k))
        except ConfigError:
            raise
        except Exception as exc:
            if getattr(exc, "integration", None):
                raise
            raise self.error(f"{self.name} rejected the command: {type(exc).__name__}.", code="redis_error") from exc
        raise self.error(f"Unsupported Redis command {command!r}.", code="unsupported")

    async def check(self) -> dict[str, Any]:
        try:
            await asyncio.wait_for(self._redis().ping(), timeout=5)
            return {"ok": True, "detail": "connected"}
        except ConfigError as exc:
            return {"ok": False, "detail": str(exc)}
        except Exception as exc:  # noqa: BLE001 - readiness must not raise
            return {"ok": False, "detail": type(exc).__name__}

    async def aclose(self) -> None:
        if self._client is not None:
            client, self._client = self._client, None
            await client.aclose()
