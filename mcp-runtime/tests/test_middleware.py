"""Tests for the auth middleware."""

from __future__ import annotations

from fastapi.testclient import TestClient


def test_no_token_required_when_unset(client: TestClient) -> None:
    resp = client.get("/v1/servers")
    assert resp.status_code == 200


def test_token_required_when_set(authed_client: TestClient) -> None:
    resp = authed_client.get("/v1/servers")
    assert resp.status_code == 401
    body = resp.json()
    assert body["code"] == "unauthorized"


def test_valid_token_accepted(authed_client: TestClient) -> None:
    resp = authed_client.get("/v1/servers", headers={"X-Internal-Token": "test-secret-token"})
    assert resp.status_code == 200


def test_invalid_token_rejected(authed_client: TestClient) -> None:
    resp = authed_client.get("/v1/servers", headers={"X-Internal-Token": "wrong-token"})
    assert resp.status_code == 401


def test_metrics_no_auth(authed_client: TestClient) -> None:
    resp = authed_client.get("/metrics")
    assert resp.status_code == 200
