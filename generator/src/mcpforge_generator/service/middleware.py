"""One ASGI pass for request ids, the internal token, the body limit, access logs and metrics."""

from __future__ import annotations

import hmac
import logging
import re
import time
import uuid

from fastapi import HTTPException
from fastapi.responses import JSONResponse
from starlette.datastructures import Headers, MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from .metrics import Metrics
from .settings import Settings

log = logging.getLogger("mcpforge.generator.access")

PUBLIC_PATHS = frozenset({"/healthz", "/metrics"})
_REQUEST_ID = re.compile(r"[A-Za-z0-9._-]{8,64}")


class _TooLarge(HTTPException):
    """An HTTPException so FastAPI's body parsing re-raises it unchanged."""

    def __init__(self, limit: int) -> None:
        super().__init__(413, f"Request body exceeds {limit} bytes.")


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
        incoming_id = headers.get("x-request-id", "")
        request_id = incoming_id if _REQUEST_ID.fullmatch(incoming_id) else uuid.uuid4().hex
        state = {"status": 500, "started": False}

        async def send_wrapper(message: Message) -> None:
            if message["type"] == "http.response.start":
                state["status"] = message["status"]
                state["started"] = True
                MutableHeaders(scope=message).append("X-Request-Id", request_id)
            await send(message)

        path, limit = scope["path"], self.settings.max_request_bytes
        try:
            if self._token is not None and path not in PUBLIC_PATHS:
                provided = headers.get("x-internal-token", "").encode()
                if not hmac.compare_digest(provided, self._token):
                    await self._reject(
                        scope, receive, send_wrapper, 401, "unauthorized", "Missing or invalid X-Internal-Token."
                    )
                    return
            length = headers.get("content-length")
            if length is not None and (not length.isdigit() or int(length) > limit):
                await self._reject(
                    scope, receive, send_wrapper, 413, "payload_too_large", f"Request body exceeds {limit} bytes."
                )
                return
            received = 0

            async def receive_wrapper() -> Message:
                nonlocal received
                message = await receive()
                if message["type"] == "http.request":
                    received += len(message.get("body", b""))
                    if received > limit:
                        raise _TooLarge(limit)
                return message

            await self.app(scope, receive_wrapper, send_wrapper)
        except _TooLarge as exc:
            if not state["started"]:
                await self._reject(scope, receive, send_wrapper, 413, "payload_too_large", str(exc.detail))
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
                extra={
                    "request_id": request_id,
                    "method": scope["method"],
                    "route": route,
                    "status": state["status"],
                    "duration_ms": round(elapsed * 1000, 1),
                },
            )

    @staticmethod
    async def _reject(scope: Scope, receive: Receive, send: Send, status: int, code: str, detail: str) -> None:
        response = JSONResponse({"detail": detail, "code": code}, status_code=status)
        await response(scope, receive, send)
