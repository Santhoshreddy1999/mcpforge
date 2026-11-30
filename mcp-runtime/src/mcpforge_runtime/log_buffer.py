"""Per-server circular log buffer with redaction."""

from __future__ import annotations

import threading
from collections import deque
from datetime import datetime, timezone
from typing import Literal

from .redact import redact_string

MAX_BUFFER = 5000


class LogLine:
    __slots__ = ("ts", "stream", "message")

    def __init__(self, stream: Literal["stdout", "stderr", "system"], message: str) -> None:
        self.ts = datetime.now(timezone.utc).isoformat()
        self.stream = stream
        self.message = redact_string(message)

    def to_dict(self) -> dict:
        return {"ts": self.ts, "stream": self.stream, "message": self.message}


class LogBuffer:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._lines: deque[LogLine] = deque(maxlen=MAX_BUFFER)

    def append(self, stream: Literal["stdout", "stderr", "system"], message: str) -> None:
        with self._lock:
            self._lines.append(LogLine(stream, message))

    def tail(self, n: int = 200) -> list[dict]:
        with self._lock:
            items = list(self._lines)[-n:]
        return [line.to_dict() for line in items]
