"""Shared adapter primitives."""

from __future__ import annotations

from typing import Any


class AdapterError(Exception):
    """An integration failure whose message is safe to show to MCP clients.

    Messages must never include credentials, connection strings or raw upstream payloads.
    """

    def __init__(
        self,
        message: str,
        *,
        integration: str | None = None,
        status: int | None = None,
        code: str = "integration_error",
    ) -> None:
        super().__init__(message)
        self.integration = integration
        self.status = status
        self.code = code


class Adapter:
    """Base class: adapters connect lazily and are closed when the server shuts down."""

    kind = "adapter"

    def __init__(self, integration_id: str, name: str) -> None:
        self.id = integration_id
        self.name = name

    async def check(self) -> dict[str, Any]:
        """Readiness probe. Must not raise; returns ``{"ok": bool, "detail": str}``."""
        return {"ok": True, "detail": "configured"}

    async def aclose(self) -> None:  # noqa: B027 - optional hook
        """Release pooled connections."""

    def error(self, message: str, *, status: int | None = None, code: str = "integration_error") -> AdapterError:
        from ..metrics import INTEGRATION_ERRORS

        INTEGRATION_ERRORS.labels(self.id).inc()
        return AdapterError(message, integration=self.id, status=status, code=code)
