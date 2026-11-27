"""Connection tests for integrations, using the same environment variables as generated servers.

Credentials arrive per request, are used for the duration of the call and are never logged or
echoed back. Outbound destinations go through the network guard.
"""

from __future__ import annotations

import asyncio
import base64
import re
import time
from typing import Any
from urllib.parse import unquote, urlsplit

import httpx
from pydantic import TypeAdapter, ValidationError

from .introspect import IntrospectionError, check_dsn, redact
from .manifest.env import integration_prefix
from .manifest.models import (
    FilesystemIntegration,
    Integration,
    LlmIntegration,
    MongoIntegration,
    RedisIntegration,
    RestIntegration,
    SqlIntegration,
)
from .netguard import EgressDeniedError, check_host, check_url, private_networks_allowed

_INTEGRATION = TypeAdapter(Integration)
_MYSQL_WRITE_GRANT = re.compile(r"\b(ALL PRIVILEGES|INSERT|UPDATE|DELETE|DROP|ALTER|CREATE)\b")
_LLM_ENDPOINTS = {
    "openai": ("https://api.openai.com/v1", "/models"),
    "anthropic": ("https://api.anthropic.com/v1", "/models"),
    "gemini": ("https://generativelanguage.googleapis.com/v1beta", "/models"),
}


class _Failed(Exception):
    def __init__(self, message: str, details: dict[str, Any] | None = None) -> None:
        super().__init__(message)
        self.details = details or {}


def _require(env: dict[str, str], name: str) -> str:
    value = (env.get(name) or "").strip()
    if not value:
        raise _Failed(f"{name} is not set for this environment.", {"missing": [name]})
    return value


async def test_integration(
    integration: dict[str, Any], env: dict[str, str], *, allow_private: bool = False, timeout: float = 15.0
) -> dict[str, Any]:
    try:
        integ = _INTEGRATION.validate_python(integration)
    except ValidationError as exc:
        first = exc.errors()[0]
        return {
            "ok": False,
            "latencyMs": 0,
            "message": f"Invalid integration: {'.'.join(map(str, first['loc']))}: {first['msg']}",
        }
    started = time.perf_counter()
    secrets = [v for v in env.values() if v and len(v) >= 4]

    def result(ok: bool, message: str, details: dict[str, Any] | None = None) -> dict[str, Any]:
        for secret in secrets:
            message = message.replace(secret, "[REDACTED]")
        out: dict[str, Any] = {"ok": ok, "latencyMs": round((time.perf_counter() - started) * 1000), "message": message}
        if details:
            out["details"] = details
        return out

    private = private_networks_allowed(allow_private or getattr(integ, "allow_private_network", False))
    try:
        async with asyncio.timeout(timeout):
            match integ:
                case RestIntegration():
                    message, details = await _rest(integ, env, private)
                case SqlIntegration():
                    message, details = await _sql(integ, env, private)
                case MongoIntegration():
                    message, details = await _mongo(integ, env, private)
                case RedisIntegration():
                    message, details = await _redis(integ, env, private)
                case LlmIntegration():
                    message, details = await _llm(integ, env)
                case FilesystemIntegration():
                    return result(
                        True,
                        "Filesystem roots are checked by the server itself at startup "
                        "(run it with --check); the platform never reads local paths.",
                        {"skipped": True},
                    )
        return result(True, message, details)
    except TimeoutError:
        return result(False, f"Timed out after {timeout:g} s.")
    except _Failed as exc:
        return result(False, str(exc), exc.details)
    except (EgressDeniedError, IntrospectionError) as exc:
        return result(False, str(exc))
    except httpx.HTTPError as exc:
        return result(False, f"Request failed: {exc.__class__.__name__}.")
    except Exception as exc:  # noqa: BLE001 - every failure becomes a readable result
        dsn = next((env[k] for k in env if k.endswith(("_DSN", "_URI", "_URL"))), "")
        return result(False, redact(f"{exc.__class__.__name__}: {exc}", dsn) if dsn else exc.__class__.__name__)


async def _rest(integ: RestIntegration, env: dict[str, str], private: bool) -> tuple[str, dict[str, Any]]:
    p = integration_prefix(integ.id)
    base = (env.get(f"{p}_BASE_URL") or integ.base_url).rstrip("/")
    await asyncio.to_thread(check_url, base, allow_private=private)
    headers = {"Accept": "application/json", "User-Agent": "mcpforge-connection-test", **integ.headers}
    params: dict[str, str] = {}
    auth = integ.auth
    async with httpx.AsyncClient(
        timeout=10, follow_redirects=False, trust_env=False, verify=integ.verify_tls
    ) as client:
        if auth.type == "bearer":
            headers["Authorization"] = f"{auth.scheme or 'Bearer'} {_require(env, f'{p}_TOKEN')}"
        elif auth.type == "api_key_header":
            headers[auth.header_name or "X-API-Key"] = _require(env, f"{p}_API_KEY")
        elif auth.type == "api_key_query":
            params[auth.query_param or "api_key"] = _require(env, f"{p}_API_KEY")
        elif auth.type == "basic":
            pair = f"{_require(env, f'{p}_USERNAME')}:{_require(env, f'{p}_PASSWORD')}"
            headers["Authorization"] = "Basic " + base64.b64encode(pair.encode()).decode()
        elif auth.type == "oauth2_client_credentials":
            token_url = env.get(f"{p}_TOKEN_URL") or auth.token_url or ""
            await asyncio.to_thread(check_url, token_url, allow_private=private)
            form = {
                "grant_type": "client_credentials",
                "client_id": _require(env, f"{p}_CLIENT_ID"),
                "client_secret": _require(env, f"{p}_CLIENT_SECRET"),
            }
            if auth.scopes:
                form["scope"] = " ".join(auth.scopes)
            token = await client.post(token_url, data=form)
            if token.status_code != 200 or "access_token" not in token.text:
                raise _Failed(f"The token endpoint rejected the client credentials (HTTP {token.status_code}).")
            headers["Authorization"] = f"Bearer {token.json()['access_token']}"
        resp = await client.get(base + "/", headers=headers, params=params)
    status = resp.status_code
    details = {"status": status, "url": base}
    if status in (401, 403):
        raise _Failed(f"Reached {urlsplit(base).netloc} but authentication failed (HTTP {status}).", details)
    if status >= 500:
        raise _Failed(f"{urlsplit(base).netloc} returned HTTP {status}.", details)
    if status == 404:
        return (
            f"Reachable: {urlsplit(base).netloc} answered HTTP 404 at the base URL (normal for APIs without a root "
            "route).",
            details,
        )
    return f"Connected to {urlsplit(base).netloc} (HTTP {status}).", details


async def _sql(integ: SqlIntegration, env: dict[str, str], private: bool) -> tuple[str, dict[str, Any]]:
    p = integration_prefix(integ.id)
    dsn = _require(env, f"{p}_DSN")
    await asyncio.to_thread(check_dsn, integ.type, dsn, allow_private=private)
    warnings: list[str] = []
    if integ.type == "postgres":
        import asyncpg

        conn = await asyncpg.connect(dsn, timeout=10, server_settings={"application_name": "mcpforge-connection-test"})
        try:
            row = await conn.fetchrow(
                "SELECT current_setting('server_version') AS version, current_database() AS db, current_user AS usr, "
                "(SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS superuser"
            )
            if row["superuser"]:
                warnings.append("The database user is a superuser; use a least-privilege role.")
            writable = await conn.fetchval(
                "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
                "WHERE c.relkind IN ('r', 'p') AND n.nspname NOT IN ('pg_catalog', 'information_schema') "
                "AND n.nspname NOT LIKE 'pg_toast%' AND has_table_privilege(c.oid, 'INSERT, UPDATE, DELETE')"
            )
            if integ.read_only and writable:
                warnings.append(
                    f"This user can modify {writable} table(s); read-only integrations should connect "
                    "with a SELECT-only role."
                )
            details = {"serverVersion": row["version"], "database": row["db"], "user": row["usr"]}
        finally:
            await conn.close(timeout=5)
    else:
        import aiomysql

        parts = urlsplit(dsn)
        conn = await aiomysql.connect(
            host=parts.hostname or "localhost",
            port=parts.port or 3306,
            user=unquote(parts.username or ""),
            password=unquote(parts.password or ""),
            db=parts.path.lstrip("/") or None,
            connect_timeout=10,
        )
        try:
            async with conn.cursor() as cur:
                await cur.execute("SELECT VERSION(), DATABASE(), CURRENT_USER()")
                version, db, user = await cur.fetchone()
                await cur.execute("SHOW GRANTS")
                grants = [str(r[0]) for r in await cur.fetchall()]
            writes = [g for g in grants if _MYSQL_WRITE_GRANT.search(g.split(" ON ")[0])]
            if any(" ON *.* " in g for g in writes):
                warnings.append("The database user has write privileges on every database; use a least-privilege user.")
            elif integ.read_only and writes:
                warnings.append(
                    "This user has write privileges; read-only integrations should connect with a SELECT-only user."
                )
            details = {"serverVersion": version, "database": db, "user": user}
        finally:
            conn.close()
    if warnings:
        details["warnings"] = warnings
    return f"Connected to {integ.type} {details['serverVersion']} as {details['user']}.", details


async def _mongo(integ: MongoIntegration, env: dict[str, str], private: bool) -> tuple[str, dict[str, Any]]:
    from pymongo import AsyncMongoClient

    p = integration_prefix(integ.id)
    uri = _require(env, f"{p}_URI")
    await asyncio.to_thread(check_dsn, "mongodb", uri, allow_private=private)
    client: AsyncMongoClient[dict[str, Any]] = AsyncMongoClient(
        uri, serverSelectionTimeoutMS=8000, connectTimeoutMS=8000, appname="mcpforge-connection-test"
    )
    try:
        info = await client.admin.command("buildInfo")
        names = await client[integ.database].list_collection_names()
        return (
            f"Connected to MongoDB {info.get('version')}; database {integ.database} has {len(names)} collections.",
            {"serverVersion": info.get("version"), "database": integ.database, "collections": len(names)},
        )
    finally:
        await client.close()


async def _redis(integ: RedisIntegration, env: dict[str, str], private: bool) -> tuple[str, dict[str, Any]]:
    import redis.asyncio as redis

    p = integration_prefix(integ.id)
    url = _require(env, f"{p}_URL")
    parts = urlsplit(url)
    if parts.scheme not in ("redis", "rediss"):
        raise _Failed("The Redis URL must start with redis:// or rediss://.")
    await asyncio.to_thread(check_host, parts.hostname or "", parts.port or 6379, allow_private=private)
    client = redis.from_url(url, socket_connect_timeout=8, socket_timeout=8)
    try:
        await client.ping()
        info = await client.info("server")
        return f"Connected to Redis {info.get('redis_version')}.", {"serverVersion": info.get("redis_version")}
    finally:
        await client.aclose()


async def _llm(integ: LlmIntegration, env: dict[str, str]) -> tuple[str, dict[str, Any]]:
    p = integration_prefix(integ.id)
    key = _require(env, f"{p}_API_KEY")
    default_base, path = _LLM_ENDPOINTS[integ.provider]
    base = (env.get(f"{p}_BASE_URL") or integ.base_url or default_base).rstrip("/")
    await asyncio.to_thread(check_url, base, allow_private=False)
    headers = {"Accept": "application/json"}
    if integ.provider == "openai":
        headers["Authorization"] = f"Bearer {key}"
    elif integ.provider == "anthropic":
        headers |= {"x-api-key": key, "anthropic-version": "2023-06-01"}
    else:
        headers["x-goog-api-key"] = key
    async with httpx.AsyncClient(timeout=10, trust_env=False) as client:
        resp = await client.get(base + path, headers=headers)
    if resp.status_code in (401, 403):
        raise _Failed(f"The {integ.provider} API rejected the key (HTTP {resp.status_code}).")
    if resp.status_code >= 400:
        raise _Failed(f"The {integ.provider} API returned HTTP {resp.status_code}.")
    model = env.get(f"{p}_MODEL") or integ.model
    payload = resp.json()
    ids = {
        str(m.get("id") or m.get("name", "")).removeprefix("models/")
        for m in payload.get("data") or payload.get("models") or []
        if isinstance(m, dict)
    }
    available = model in ids if ids else None
    message = f"The {integ.provider} key is valid."
    if available is False:
        message += f" Model {model} is not in the account's model list."
    return message, {"model": model, "modelAvailable": available}
