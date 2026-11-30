"""Tests for the /healthz endpoint."""

from __future__ import annotations

from unittest.mock import patch

from fastapi.testclient import TestClient


def test_healthz_returns_ok(client: TestClient) -> None:
    with patch("mcpforge_runtime.drivers.docker_driver._docker_client", return_value=None):
        resp = client.get("/healthz")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert body["driver"] == "docker"
    assert "version" in body
    assert "docker" in body


def test_healthz_docker_unavailable(client: TestClient) -> None:
    with patch("mcpforge_runtime.drivers.docker_driver._docker_client", return_value=None):
        resp = client.get("/healthz")
    body = resp.json()
    assert body["docker"]["available"] is False


def test_healthz_no_auth_required(authed_client: TestClient) -> None:
    with patch("mcpforge_runtime.drivers.docker_driver._docker_client", return_value=None):
        resp = authed_client.get("/healthz")
    assert resp.status_code == 200
