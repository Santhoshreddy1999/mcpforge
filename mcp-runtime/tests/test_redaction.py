"""Tests for the redaction utilities."""

from __future__ import annotations

from mcpforge_runtime.redact import REDACTED, redact_headers, redact_string, redact_value


def test_redact_value_secret_key() -> None:
    data = {"authorization": "Bearer xyz", "name": "public"}
    result = redact_value(data)
    assert result["authorization"] == REDACTED
    assert result["name"] == "public"


def test_redact_value_nested() -> None:
    data = {"outer": {"api_key": "secret123", "value": "ok"}}
    result = redact_value(data)
    assert result["outer"]["api_key"] == REDACTED
    assert result["outer"]["value"] == "ok"


def test_redact_value_list() -> None:
    data = [{"token": "abc"}, {"data": "safe"}]
    result = redact_value(data)
    assert result[0]["token"] == REDACTED
    assert result[1]["data"] == "safe"


def test_redact_value_truncates_long_strings() -> None:
    long_string = "x" * 5000
    result = redact_value(long_string)
    assert len(result) < 5000
    assert result.endswith("... [truncated]")


def test_redact_headers() -> None:
    headers = {"Authorization": "Bearer tok", "Content-Type": "application/json", "X-Api-Key": "secret"}
    result = redact_headers(headers)
    assert result["Authorization"] == REDACTED
    assert result["Content-Type"] == "application/json"
    assert result["X-Api-Key"] == REDACTED


def test_redact_string_bearer() -> None:
    text = "Authorization: Bearer my-secret-token"
    result = redact_string(text)
    assert "my-secret-token" not in result
    assert REDACTED in result


def test_redact_string_password() -> None:
    text = "password=supersecret"
    result = redact_string(text)
    assert "supersecret" not in result


def test_redact_value_password_key() -> None:
    data = {"password": "s3cret", "username": "admin"}
    result = redact_value(data)
    assert result["password"] == REDACTED
    assert result["username"] == "admin"


def test_redact_value_bearer_key() -> None:
    data = {"bearer": "token123"}
    result = redact_value(data)
    assert result["bearer"] == REDACTED
