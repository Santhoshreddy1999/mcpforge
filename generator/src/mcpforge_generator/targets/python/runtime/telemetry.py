"""Optional execution telemetry for MCPForge monitoring.

Dormant unless both ``MCPFORGE_TELEMETRY_URL`` and ``MCPFORGE_API_KEY`` are set. Only call
metadata is reported (target, status, duration, safe error message); arguments and results
never leave the server. Delivery is best effort: events are batched, and dropped when the
endpoint is unreachable so telemetry can never slow down or break tool calls.
"""

from __future__ import annotations

import asyncio
import collections
import datetime
import logging
from typing import Any

from . import config
from .logs import redact_text
from .settings import env_str

log = logging.getLogger(__name__)

_MAX_QUEUE = 2000
_BATCH = 200
_INTERVAL_SECONDS = 5.0


class Telemetry:
    def __init__(self) -> None:
        self.url = env_str("MCPFORGE_TELEMETRY_URL")
        self.api_key = env_str("MCPFORGE_API_KEY")
        self.server_id = env_str("MCPFORGE_SERVER_ID")
        self.enabled = bool(config.TELEMETRY and self.url and self.api_key)
        self._queue: collections.deque[dict[str, Any]] = collections.deque(maxlen=_MAX_QUEUE)
        self._task: asyncio.Task[None] | None = None

    def record(
        self,
        kind: str,
        target: str,
        status: str,
        duration_ms: float,
        *,
        error_code: str | None = None,
        error_message: str | None = None,
        principal: str | None = None,
    ) -> None:
        if not self.enabled:
            return
        event: dict[str, Any] = {
            "kind": kind,
            "target": target,
            "status": status.upper(),
            "durationMs": round(duration_ms, 2),
            "timestamp": datetime.datetime.now(datetime.UTC).isoformat(timespec="milliseconds"),
        }
        if error_code:
            event["errorCode"] = error_code
        if error_message:
            event["errorMessage"] = redact_text(error_message)[:500]
        if principal:
            event["principal"] = principal
        self._queue.append(event)
        if self._task is None:
            try:
                self._task = asyncio.get_running_loop().create_task(self._run())
            except RuntimeError:
                pass

    async def _run(self) -> None:
        while True:
            await asyncio.sleep(_INTERVAL_SECONDS)
            await self.flush()

    async def flush(self) -> None:
        if not self.enabled or not self._queue:
            return
        import httpx2

        async with httpx2.AsyncClient(timeout=5.0) as client:
            while self._queue:
                batch = [self._queue.popleft() for _ in range(min(_BATCH, len(self._queue)))]
                body: dict[str, Any] = {"events": batch}
                if self.server_id:
                    body["serverId"] = self.server_id
                try:
                    response = await client.post(
                        self.url or "",
                        json=body,
                        headers={"Authorization": f"Bearer {self.api_key}", "User-Agent": f"{config.SERVER_NAME}"},
                    )
                    if response.status_code >= 400:
                        log.debug("telemetry rejected", extra={"status": response.status_code})
                except Exception as exc:  # noqa: BLE001 - telemetry must never raise
                    log.debug("telemetry delivery failed", extra={"error": type(exc).__name__})
                    return

    async def aclose(self) -> None:
        if self._task is not None:
            self._task.cancel()
            self._task = None
        await self.flush()


telemetry = Telemetry()
