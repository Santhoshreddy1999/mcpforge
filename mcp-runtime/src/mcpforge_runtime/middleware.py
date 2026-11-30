"""ASGI middleware: internal-token auth, request-id propagation, access logs, metrics."""

from __future__ import annotations

import hmac
import logging
import time
import uuid

from fastapi.responses import JSONResponse
from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .metrics import Metrics
from .settings import Settings

log = logging.getLogger("mcpforge.runtime.access")

PUBLIC_PATHS = frozenset({"/healthz", "/metrics"})


class ServiceMiddleware:
    def __init__(self, app: ASGIApp, *, settings: Settings, metrics: Metrics) -> None:
        self.app = app
        self.settings = settings
        self.metrics = metrics
        self._token = settings.internal_token.encode() if settings.internal_token else None

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        started = time.perf_counter()
        headers = Headers(scope=scope)
        req_id = headers.get("x-request-id") or uuid.uuid4().hex
        state: dict = {"status": 500}

        async def send_wrapper(message: Message) -> None:
            if message["type"] == "http.response.start":
                state["status"] = message["status"]
                MutableHeaders(scope=message).append("X-Request-Id", req_id)
            await send(message)

        path = scope["path"]
        try:
            if self._token is not None and path not in PUBLIC_PATHS:
                provided = headers.get("x-internal-token", "").encode()
                if not hmac.compare_digest(provided, self._token):
                    resp = JSONResponse(
                        {"detail": "Missing or invalid X-Internal-Token.", "code": "unauthorized"},
                        status_code=401,
                    )
                    await resp(scope, receive, send_wrapper)
                    return
            await self.app(scope, receive, send_wrapper)
        finally:
            elapsed = time.perf_counter() - started
            route = getattr(scope.get("route"), "path", None) or "unmatched"
            self.metrics.observe_request(scope["method"], route, int(state["status"]), elapsed)
            log.log(
                logging.DEBUG if path in PUBLIC_PATHS else logging.INFO,
                "%s %s %s %.0fms",
                scope["method"],
                route,
                state["status"],
                elapsed * 1000,
            )
