"""In-memory server state registry."""

from __future__ import annotations

import threading
from typing import Any

from .log_buffer import LogBuffer
from .models import RuntimeServer, RuntimeStatus, StartRequest


class ServerEntry:
    """All mutable state for one managed server."""

    __slots__ = (
        "server",
        "logs",
        "start_request",
        "scratch_dir",
        "host_port",
        "lock",
    )

    def __init__(self, server: RuntimeServer, start_request: StartRequest | None = None) -> None:
        self.server = server
        self.logs = LogBuffer()
        self.start_request = start_request
        self.scratch_dir: str | None = None
        self.host_port: int | None = None
        self.lock = threading.Lock()


class ServerRegistry:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._entries: dict[str, ServerEntry] = {}

    def get(self, server_id: str) -> ServerEntry | None:
        with self._lock:
            return self._entries.get(server_id)

    def put(self, server_id: str, entry: ServerEntry) -> None:
        with self._lock:
            self._entries[server_id] = entry

    def remove(self, server_id: str) -> ServerEntry | None:
        with self._lock:
            return self._entries.pop(server_id, None)

    def all_servers(self) -> list[RuntimeServer]:
        with self._lock:
            return [e.server for e in self._entries.values()]

    def status_counts(self) -> dict[str, int]:
        counts: dict[str, int] = {}
        with self._lock:
            for e in self._entries.values():
                counts[e.server.status] = counts.get(e.server.status, 0) + 1
        return counts

    def update_status(self, server_id: str, status: RuntimeStatus, **kwargs: Any) -> RuntimeServer | None:
        entry = self.get(server_id)
        if entry is None:
            return None
        with entry.lock:
            entry.server = entry.server.model_copy(update={"status": status, **kwargs})
        return entry.server
