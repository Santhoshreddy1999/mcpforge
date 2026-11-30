"""Test that starting a server returns 503 when Docker is unavailable."""

from __future__ import annotations

import base64
import io
import zipfile
from unittest.mock import patch

from fastapi.testclient import TestClient


def _make_artifact() -> str:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("main.py", "print('hello')")
    return base64.b64encode(buf.getvalue()).decode()


def test_start_returns_503_when_docker_unavailable(client: TestClient) -> None:
    with patch("mcpforge_runtime.drivers.docker_driver._docker_client", return_value=None):
        resp = client.post(
            "/v1/servers/test-server-1/start",
            json={
                "projectId": "proj-1",
                "versionId": "ver-1",
                "artifact": _make_artifact(),
                "language": "python",
                "env": {},
            },
        )
    assert resp.status_code == 503
    body = resp.json()
    assert body["code"] == "driver_unavailable"


def test_start_invalid_server_id(client: TestClient) -> None:
    resp = client.post(
        "/v1/servers/bad server id!!!/start",
        json={
            "projectId": "proj-1",
            "versionId": "ver-1",
            "artifact": _make_artifact(),
            "language": "python",
            "env": {},
        },
    )
    assert resp.status_code == 400
    body = resp.json()
    assert body["code"] == "bad_request"


def test_get_nonexistent_server(client: TestClient) -> None:
    resp = client.get("/v1/servers/no-such-server")
    assert resp.status_code == 404
    body = resp.json()
    assert body["code"] == "server_not_found"


def test_list_servers_empty(client: TestClient) -> None:
    resp = client.get("/v1/servers")
    assert resp.status_code == 200
    assert resp.json() == []
