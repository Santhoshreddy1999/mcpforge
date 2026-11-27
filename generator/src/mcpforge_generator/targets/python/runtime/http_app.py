"""HTTP gateway in front of the MCP SDK's Streamable HTTP / SSE application.

Public routes: ``/healthz`` (liveness), ``/readyz`` (integration readiness), ``/metrics``
(Prometheus, when enabled) and ``/.well-known/oauth-protected-resource`` (OAuth mode, RFC 9728).
Everything else requires authentication when it is enabled, is rate limited per principal,
and is bounded in size.
"""

from __future__ import annotations

import json
import logging
import time
from collections import OrderedDict
from typing import Any

from mcp.server.transport_security import TransportSecuritySettings
from starlette.middleware.cors import CORSMiddleware

from . import config, metrics
from .adapters import registry
from .auth import Authenticator, AuthFailure, reset_current, set_current
from .settings import Settings

log = logging.getLogger("mcp.http")

Scope = dict[str, Any]

_PRM_PATH = "/.well-known/oauth-protected-resource"
_MCP_HEADERS = ["authorization", "content-type", "mcp-session-id", "mcp-protocol-version", "last-event-id", "x-api-key"]


class RateLimiter:
    """Token bucket per client key; idle buckets are evicted beyond ``max_keys``."""

    def __init__(self, per_minute: int, burst: int, max_keys: int = 10000) -> None:
        self.rate = per_minute / 60.0
        self.capacity = float(max(burst, 1))
        self.max_keys = max_keys
        self._buckets: OrderedDict[str, tuple[float, float]] = OrderedDict()

    def allow(self, key: str) -> tuple[bool, float]:
        now = time.monotonic()
        tokens, updated = self._buckets.pop(key, (self.capacity, now))
        tokens = min(self.capacity, tokens + (now - updated) * self.rate)
        allowed = tokens >= 1.0
        if allowed:
            tokens -= 1.0
        self._buckets[key] = (tokens, now)
        while len(self._buckets) > self.max_keys:
            self._buckets.popitem(last=False)
        retry_after = 0.0 if allowed else (1.0 - tokens) / self.rate
        return allowed, retry_after


def _headers(scope: Scope) -> dict[str, str]:
    return {k.decode("latin-1").lower(): v.decode("latin-1") for k, v in scope.get("headers", [])}


async def _send(
    send: Any, status: int, body: bytes, content_type: str = "application/json", extra: dict[str, str] | None = None
) -> None:
    headers = [
        (b"content-type", content_type.encode()),
        (b"content-length", str(len(body)).encode()),
        (b"x-content-type-options", b"nosniff"),
        (b"cache-control", b"no-store"),
    ]
    headers += [(k.lower().encode(), v.encode()) for k, v in (extra or {}).items()]
    await send({"type": "http.response.start", "status": status, "headers": headers})
    await send({"type": "http.response.body", "body": body})


async def _json(send: Any, status: int, payload: Any, extra: dict[str, str] | None = None) -> None:
    await _send(send, status, json.dumps(payload).encode(), extra=extra)


def transport_security(settings: Settings) -> TransportSecuritySettings | None:
    """DNS rebinding protection: explicit trusted hosts, or the SDK's localhost default."""
    if not settings.trusted_hosts:
        return None
    hosts = list(settings.trusted_hosts)
    origins = list(settings.cors_origins) + [f"{scheme}://{h}" for h in hosts for scheme in ("http", "https")]
    return TransportSecuritySettings(enable_dns_rebinding_protection=True, allowed_hosts=hosts, allowed_origins=origins)


class Gateway:
    def __init__(
        self, app: Any, *, settings: Settings, authenticator: Authenticator, mcp_paths: tuple[str, ...]
    ) -> None:
        self.app = app
        self.settings = settings
        self.auth = authenticator
        self.mcp_paths = mcp_paths
        self.limiter = (
            RateLimiter(settings.rate_limit_per_minute, settings.rate_limit_burst or settings.rate_limit_per_minute)
            if settings.rate_limit_per_minute > 0
            else None
        )

    def _is_mcp(self, path: str) -> bool:
        return any(path == p.rstrip("/") or path.startswith(p.rstrip("/") + "/") for p in self.mcp_paths)

    def _resource_url(self, headers: dict[str, str], scope: Scope) -> str:
        if self.auth.resource_url:
            return self.auth.resource_url
        proto = headers.get("x-forwarded-proto") or scope.get("scheme", "http")
        host = headers.get("x-forwarded-host") or headers.get("host") or f"localhost:{self.settings.port}"
        return f"{proto}://{host}{self.mcp_paths[0].rstrip('/')}"

    def _metadata_url(self, headers: dict[str, str], scope: Scope) -> str:
        resource = self._resource_url(headers, scope)
        scheme, _, rest = resource.partition("://")
        host, _, path = rest.partition("/")
        return f"{scheme}://{host}{_PRM_PATH}" + (f"/{path}" if path else "")

    async def __call__(self, scope: Scope, receive: Any, send: Any) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        path: str = scope["path"]
        method: str = scope["method"]
        if path == "/healthz":
            await _json(send, 200, {"status": "ok", "server": config.SERVER_NAME, "version": config.VERSION})
            return
        if path == "/readyz":
            checks = await registry.check()
            ready = all(c.get("ok") for c in checks.values())
            await _json(send, 200 if ready else 503, {"status": "ready" if ready else "degraded", "checks": checks})
            return
        if path == "/metrics" and self.settings.metrics_enabled:
            body, content_type = metrics.render()
            await _send(send, 200, body, content_type)
            return
        headers = _headers(scope)
        if (path == _PRM_PATH or path.startswith(_PRM_PATH + "/")) and self.auth.mode == "oauth2":
            await _json(
                send,
                200,
                {
                    "resource": self._resource_url(headers, scope),
                    "authorization_servers": [self.auth.issuer],
                    "scopes_supported": list(config.SCOPES),
                    "bearer_methods_supported": ["header"],
                    "resource_name": config.DISPLAY_NAME,
                },
            )
            return
        if not self._is_mcp(path) or method == "OPTIONS":
            await self.app(scope, receive, send)
            return

        length = headers.get("content-length")
        if length and length.isdigit() and int(length) > self.settings.max_request_bytes:
            await _json(
                send,
                413,
                {
                    "error": "request_too_large",
                    "error_description": f"Request body exceeds {self.settings.max_request_bytes} bytes.",
                },
            )
            return

        try:
            principal = await self.auth.authenticate(headers)
        except AuthFailure as failure:
            metrics.AUTH_FAILURES.labels(failure.reason).inc()
            client = (scope.get("client") or ("?", 0))[0]
            log.warning("authentication failed", extra={"reason": failure.reason, "client": client, "path": path})
            if self.auth.mode == "oauth2":
                challenge = f'Bearer error="{failure.error}", resource_metadata="{self._metadata_url(headers, scope)}"'
            else:
                challenge = f'Bearer realm="{config.SERVER_NAME}", error="{failure.error}"'
            await _json(
                send,
                failure.status,
                {"error": failure.error, "error_description": str(failure)},
                extra={"www-authenticate": challenge},
            )
            return

        if self.limiter is not None:
            key = (
                principal.subject
                if principal.authenticated and principal.method != "none"
                else f"ip:{(scope.get('client') or ('?', 0))[0]}"
            )
            allowed, retry_after = self.limiter.allow(key)
            if not allowed:
                metrics.RATE_LIMITED.inc()
                await _json(
                    send,
                    429,
                    {"error": "rate_limited", "error_description": "Too many requests."},
                    extra={"retry-after": str(max(1, int(retry_after + 0.999)))},
                )
                return

        scope.setdefault("state", {})["principal"] = principal
        token = set_current(principal)
        try:
            await self.app(scope, receive, send)
        finally:
            reset_current(token)


def build_http_app(server: Any, settings: Settings, authenticator: Authenticator) -> Any:
    security = transport_security(settings)
    if settings.transport == "sse":
        inner = server.sse_app(
            max_request_body_size=settings.max_request_bytes, transport_security=security, host=settings.host
        )
        mcp_paths: tuple[str, ...] = ("/sse", "/messages/")
    else:
        inner = server.streamable_http_app(
            streamable_http_path=settings.path,
            json_response=settings.json_response,
            stateless_http=settings.stateless,
            max_request_body_size=settings.max_request_bytes,
            transport_security=security,
            host=settings.host,
        )
        mcp_paths = (settings.path,)
    app: Any = Gateway(inner, settings=settings, authenticator=authenticator, mcp_paths=mcp_paths)
    if settings.cors_origins:
        app = CORSMiddleware(
            app,
            allow_origins=list(settings.cors_origins),
            allow_methods=["GET", "POST", "DELETE"],
            allow_headers=_MCP_HEADERS,
            expose_headers=["mcp-session-id", "www-authenticate"],
            max_age=600,
        )
    return app
