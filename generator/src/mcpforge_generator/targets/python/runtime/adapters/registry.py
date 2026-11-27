"""Lazily constructed integration adapters, overridable in tests."""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import anyio

from .base import Adapter


class Registry:
    def __init__(self, factories: dict[str, Callable[[], Adapter]]) -> None:
        self._factories = factories
        self._instances: dict[str, Adapter] = {}
        self._overrides: dict[str, Any] = {}

    def ids(self) -> list[str]:
        return sorted(self._factories)

    def get(self, integration_id: str, expected: type[Adapter] = Adapter) -> Any:
        if integration_id in self._overrides:
            return self._overrides[integration_id]
        adapter = self._instances.get(integration_id)
        if adapter is None:
            factory = self._factories.get(integration_id)
            if factory is None:
                raise KeyError(f"Unknown integration {integration_id!r}")
            adapter = self._instances[integration_id] = factory()
        if not isinstance(adapter, expected):
            raise TypeError(f"Integration {integration_id!r} is a {adapter.kind} adapter")
        return adapter

    def override(self, integration_id: str, adapter: Any) -> None:
        """Replace an adapter (tests and local fakes). Pass ``None`` to remove the override."""
        if adapter is None:
            self._overrides.pop(integration_id, None)
        else:
            self._overrides[integration_id] = adapter

    async def check(self, timeout: float = 5.0) -> dict[str, dict[str, Any]]:
        results: dict[str, dict[str, Any]] = {}

        async def probe(integration_id: str) -> None:
            try:
                with anyio.fail_after(timeout):
                    results[integration_id] = await self.get(integration_id).check()
            except TimeoutError:
                results[integration_id] = {"ok": False, "detail": "timed out"}
            except Exception as exc:  # noqa: BLE001 - readiness must not raise
                results[integration_id] = {"ok": False, "detail": type(exc).__name__}

        async with anyio.create_task_group() as tg:
            for integration_id in self.ids():
                tg.start_soon(probe, integration_id)
        return dict(sorted(results.items()))

    async def aclose(self) -> None:
        instances, self._instances = list(self._instances.values()), {}
        for adapter in instances:
            try:
                await adapter.aclose()
            except Exception:  # noqa: BLE001, S110 - shutdown must continue
                pass
