"""Tests for the log buffer."""

from __future__ import annotations

from mcpforge_runtime.log_buffer import LogBuffer


def test_log_buffer_append_and_tail() -> None:
    buf = LogBuffer()
    buf.append("stdout", "line 1")
    buf.append("stderr", "line 2")
    buf.append("system", "line 3")
    lines = buf.tail(10)
    assert len(lines) == 3
    assert lines[0]["stream"] == "stdout"
    assert lines[0]["message"] == "line 1"
    assert lines[2]["stream"] == "system"


def test_log_buffer_tail_limit() -> None:
    buf = LogBuffer()
    for i in range(10):
        buf.append("stdout", f"line {i}")
    lines = buf.tail(3)
    assert len(lines) == 3
    assert lines[0]["message"] == "line 7"


def test_log_buffer_redacts_secrets() -> None:
    buf = LogBuffer()
    buf.append("stdout", "Authorization: Bearer my-secret-key")
    lines = buf.tail(1)
    assert "my-secret-key" not in lines[0]["message"]
    assert "[REDACTED]" in lines[0]["message"]
