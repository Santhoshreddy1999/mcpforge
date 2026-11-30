"""Tests for the error format."""

from __future__ import annotations

from fastapi.testclient import TestClient


def test_error_format_has_detail_and_code(client: TestClient) -> None:
    resp = client.get("/v1/servers/no-such")
    assert resp.status_code == 404
    body = resp.json()
    assert "detail" in body
    assert "code" in body
    assert body["code"] == "server_not_found"


def test_method_not_allowed(client: TestClient) -> None:
    resp = client.patch("/v1/servers")
    assert resp.status_code in (405, 422)
    body = resp.json()
    assert "detail" in body
    assert "code" in body


def test_validation_error_format(client: TestClient) -> None:
    resp = client.post(
        "/v1/servers/test-srv/start",
        json={"projectId": "p", "versionId": "v", "language": "python"},
    )
    assert resp.status_code in (400, 422)
    body = resp.json()
    assert "detail" in body
    assert "code" in body
