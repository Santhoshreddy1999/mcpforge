"""The internal HTTP API (docs/api/generator-api.md): auth, limits, error format and every endpoint."""

from __future__ import annotations

import io
import shutil
import time
import zipfile
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest
import yaml
from fastapi.testclient import TestClient

from mcpforge_generator.service import Settings, create_app
from mcpforge_generator.templates_catalog import TemplateCatalog

from .conftest import EXAMPLES, FIXTURES, TOKEN


def _code(response: Any) -> str:
    return response.json()["code"]


# -- auth, limits and error format --------------------------------------------------------------


def test_health_and_metrics_are_public() -> None:
    with TestClient(create_app(Settings(internal_token=TOKEN))) as anonymous:
        health = anonymous.get("/healthz")
        assert health.status_code == 200
        assert health.json()["status"] == "ok"
        assert "python" in health.json()["targets"]
        metrics = anonymous.get("/metrics")
        assert metrics.status_code == 200
        assert "mcpforge_generator_requests_total" in metrics.text


def test_every_other_route_needs_the_internal_token() -> None:
    with TestClient(create_app(Settings(internal_token=TOKEN))) as anonymous:
        missing = anonymous.get("/v1/schema")
        wrong = anonymous.get("/v1/schema", headers={"X-Internal-Token": "nope"})
        docs = anonymous.get("/openapi.json")
        ok = anonymous.get("/v1/schema", headers={"X-Internal-Token": TOKEN})
    assert (missing.status_code, _code(missing)) == (401, "unauthorized")
    assert wrong.status_code == 401
    assert docs.status_code == 401
    assert ok.status_code == 200


def test_without_a_configured_token_requests_are_accepted(make_client: Callable[..., TestClient]) -> None:
    open_client = make_client(internal_token=None)
    assert open_client.get("/v1/schema").status_code == 200


def test_request_ids_are_echoed_or_assigned(client: TestClient) -> None:
    given = client.get("/healthz", headers={"X-Request-Id": "req-12345678"})
    assert given.headers["x-request-id"] == "req-12345678"
    replaced = client.get("/healthz", headers={"X-Request-Id": "bad id\twith spaces"})
    assert len(replaced.headers["x-request-id"]) == 32


def test_oversized_bodies_are_rejected(make_client: Callable[..., TestClient]) -> None:
    small = make_client(max_request_bytes=64 * 1024)
    response = small.post("/v1/validate", json={"manifest": "x" * 100_000})
    assert (response.status_code, _code(response)) == (413, "payload_too_large")

    def chunks() -> Any:
        yield b'{"manifest": "'
        for _ in range(20):
            yield b"x" * 8192
        yield b'"}'

    streamed = small.post("/v1/validate", content=chunks(), headers={"Content-Type": "application/json"})
    assert (streamed.status_code, _code(streamed)) == (413, "payload_too_large")


def test_malformed_requests_get_400_with_paths(client: TestClient) -> None:
    response = client.post("/v1/validate", json={"nothing": True})
    assert (response.status_code, _code(response)) == (400, "invalid_request")
    assert response.json()["errors"][0]["path"] == "manifest"
    unparseable = client.post("/v1/validate", content=b"{not json", headers={"Content-Type": "application/json"})
    assert unparseable.status_code == 400


def test_unknown_routes_use_the_error_format(client: TestClient) -> None:
    response = client.get("/v1/nope")
    assert (response.status_code, _code(response)) == (404, "not_found")


def test_slow_work_times_out_with_504(make_client: Callable[..., TestClient], monkeypatch: pytest.MonkeyPatch) -> None:
    from mcpforge_generator.service.routes import core

    monkeypatch.setattr(core, "generate", lambda *a, **k: time.sleep(1.0))
    impatient = make_client(request_timeout=0.2)
    response = impatient.post("/v1/generate", json={"manifest": {"apiVersion": "x"}})
    assert (response.status_code, _code(response)) == (504, "timeout")


# -- validation ----------------------------------------------------------------------------------


def test_validate_returns_the_normalized_manifest(client: TestClient, bike: dict[str, Any]) -> None:
    body = client.post("/v1/validate", json={"manifest": bike}).json()
    assert body["valid"] is True
    assert body["schemaErrors"] == []
    assert body["manifest"]["metadata"]["name"] == "bike-manager"
    assert body["lint"]["errors"] == 0


def test_validate_reports_schema_errors_with_paths(client: TestClient, bike: dict[str, Any]) -> None:
    bike["tools"][0]["name"] = "Not A Valid Name"
    response = client.post("/v1/validate", json={"manifest": bike})
    assert response.status_code == 200
    body = response.json()
    assert body["valid"] is False
    assert any(e["path"].startswith("tools[0].name") for e in body["schemaErrors"])


def test_validate_accepts_yaml_text(client: TestClient, bike: dict[str, Any]) -> None:
    body = client.post("/v1/validate", json={"manifest": yaml.safe_dump(bike)}).json()
    assert body["valid"] is True


def test_validate_never_reads_files(client: TestClient, tmp_path: Path) -> None:
    secret = tmp_path / "manifest.yaml"
    shutil.copy(EXAMPLES / "bike-manager.yaml", secret)
    body = client.post("/v1/validate", json={"manifest": str(secret)}).json()
    assert body["valid"] is False
    assert body["manifest"] is None


def test_validate_rejects_yaml_aliases(client: TestClient) -> None:
    bomb = 'a: &a ["x", "x"]\nb: &b [*a, *a]\nc: [*b, *b]\n'
    body = client.post("/v1/validate", json={"manifest": bomb}).json()
    assert body["valid"] is False
    assert "aliases" in body["schemaErrors"][0]["message"]


# -- generation ----------------------------------------------------------------------------------


def test_generate_returns_a_complete_project(client: TestClient, bike: dict[str, Any]) -> None:
    response = client.post("/v1/generate", json={"manifest": bike})
    assert response.status_code == 200
    body = response.json()
    paths = {f["path"] for f in body["files"]}
    for expected in (
        "pyproject.toml",
        "Dockerfile",
        "docker-compose.yml",
        "README.md",
        ".env.example",
        "manifest.yaml",
        "src/bike_manager/server.py",
        "tests/test_tools.py",
        "clients/cursor.local.json",
        "deploy/k8s/base/deployment.yaml",
    ):
        assert expected in paths, expected
    summary = body["summary"]
    assert summary["toolCount"] == 6
    assert summary["fileCount"] == len(body["files"])
    assert len(summary["manifestHash"]) == 64


def test_generation_is_deterministic(client: TestClient, bike: dict[str, Any]) -> None:
    first = client.post("/v1/generate", json={"manifest": bike}).json()["summary"]
    second = client.post("/v1/generate", json={"manifest": bike}).json()["summary"]
    assert first["digest"] == second["digest"]
    assert first["manifestHash"] == second["manifestHash"]


def test_generate_as_zip(client: TestClient, bike: dict[str, Any]) -> None:
    response = client.post("/v1/generate", json={"manifest": bike}, headers={"Accept": "application/zip"})
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/zip"
    assert len(response.headers["x-manifest-hash"]) == 64
    names = zipfile.ZipFile(io.BytesIO(response.content)).namelist()
    assert names and all(n.startswith("bike-manager/") for n in names)
    assert "bike-manager/src/bike_manager/server.py" in names


def test_generate_rejects_invalid_manifests_with_422(client: TestClient, bike: dict[str, Any]) -> None:
    del bike["metadata"]["name"]
    response = client.post("/v1/generate", json={"manifest": bike})
    assert (response.status_code, _code(response)) == (422, "invalid_manifest")
    body = response.json()
    assert body["errors"] and "lint" in body


def test_generate_rejects_lint_errors_with_422(client: TestClient, bike: dict[str, Any]) -> None:
    bike["tools"][0]["handler"]["integration"] = "missing_db"
    response = client.post("/v1/generate", json={"manifest": bike})
    assert response.status_code == 422
    assert any(e.get("code") for e in response.json()["errors"])


def test_generate_options(client: TestClient, bike: dict[str, Any]) -> None:
    options = {"includeTests": False, "includeCi": False, "installDir": "/srv/mcp/bike-manager"}
    body = client.post("/v1/generate", json={"manifest": bike, "options": options}).json()
    files = {f["path"]: f["content"] for f in body["files"]}
    assert not any(p.startswith("tests/") for p in files)
    assert ".github/workflows/ci.yml" not in files
    assert "/srv/mcp/bike-manager" in files["clients/cursor.local.json"]
    bad = client.post("/v1/generate", json={"manifest": bike, "options": {"imageRef": "ghcr.io/acme/bike"}})
    assert (bad.status_code, _code(bad)) == (400, "invalid_image_ref")


# -- environment, client configs, deployment bundles ---------------------------------------------


def test_env_lists_every_variable(client: TestClient, bike: dict[str, Any]) -> None:
    variables = {v["name"]: v for v in client.post("/v1/env", json={"manifest": bike}).json()["variables"]}
    assert variables["BIKES_DB_DSN"]["secret"] is True
    assert variables["BIKES_DB_DSN"]["required"] is True
    assert "MCP_TRANSPORT" in variables


def test_client_config_for_stdio(client: TestClient, bike: dict[str, Any]) -> None:
    connection = {"transport": "stdio", "projectDir": "/home/dev/bike-manager", "serverName": "bikes"}
    configs = client.post("/v1/client-config", json={"manifest": bike, "connection": connection}).json()["configs"]
    by_client = {c["client"]: c for c in configs}
    assert {"cursor", "claude-desktop", "claude-code"} <= set(by_client)
    assert "/home/dev/bike-manager" in by_client["cursor"]["content"]
    assert '"bikes"' in by_client["cursor"]["content"]
    assert by_client["claude-code"]["content"].startswith("claude mcp add --transport stdio bikes -- ")


def test_client_config_for_streamable_http(client: TestClient, bike: dict[str, Any]) -> None:
    connection = {"transport": "streamable-http", "url": "https://mcp.example.com/mcp"}
    configs = client.post("/v1/client-config", json={"manifest": bike, "connection": connection}).json()["configs"]
    assert configs
    assert all("https://mcp.example.com/mcp" in c["content"] for c in configs)


def test_client_config_rejects_unsafe_names_and_disabled_transports(client: TestClient, bike: dict[str, Any]) -> None:
    unsafe = client.post(
        "/v1/client-config",
        json={"manifest": bike, "connection": {"transport": "stdio", "serverName": "x; rm -rf ~"}},
    )
    assert unsafe.status_code == 400
    bike["runtime"]["transports"] = ["stdio"]
    disabled = client.post("/v1/client-config", json={"manifest": bike, "connection": {"transport": "streamable-http"}})
    assert (disabled.status_code, _code(disabled)) == (422, "transport_not_enabled")


@pytest.mark.parametrize("target", ["local", "docker", "docker-compose", "kubernetes"])
def test_deployment_bundles(client: TestClient, bike: dict[str, Any], target: str) -> None:
    request = {"manifest": bike, "target": target, "imageRef": "ghcr.io/acme/bike-manager:1.0.0"}
    if target == "kubernetes":
        request |= {"namespace": "mcp-bikes", "replicas": 3}
    response = client.post("/v1/deployment-bundle", json=request)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["files"] and body["instructions"]
    if target == "kubernetes":
        contents = "\n".join(f["content"] for f in body["files"])
        assert "mcp-bikes" in contents
        assert "ghcr.io/acme/bike-manager:1.0.0" in contents


def test_deployment_bundle_errors(client: TestClient, bike: dict[str, Any]) -> None:
    untagged = client.post(
        "/v1/deployment-bundle", json={"manifest": bike, "target": "docker", "imageRef": "ghcr.io/acme/bike"}
    )
    assert (untagged.status_code, _code(untagged)) == (400, "invalid_bundle_request")
    unknown = client.post("/v1/deployment-bundle", json={"manifest": bike, "target": "heroku"})
    assert (unknown.status_code, _code(unknown)) == (400, "invalid_request")


# -- templates -----------------------------------------------------------------------------------


def test_templates(tmp_path: Path) -> None:
    template_dir = tmp_path / "bike-manager"
    template_dir.mkdir()
    shutil.copy(EXAMPLES / "bike-manager.yaml", template_dir / "manifest.yaml")
    (template_dir / "template.yaml").write_text("name: Bike manager\ncategory: personal\ndifficulty: starter\n")
    (template_dir / "README.md").write_text("# Bike manager\n")
    app = create_app(Settings(internal_token=None), catalog=TemplateCatalog(tmp_path))
    with TestClient(app) as local:
        listing = local.get("/v1/templates").json()
        assert [t["id"] for t in listing] == ["bike-manager"]
        assert listing[0]["toolCount"] == 6
        detail = local.get("/v1/templates/bike-manager").json()
        assert detail["manifest"]["metadata"]["name"] == "bike-manager"
        assert detail["readme"].startswith("# Bike manager")
        missing = local.get("/v1/templates/nope")
        assert (missing.status_code, _code(missing)) == (404, "template_not_found")


# -- importers, introspection, connection tests ---------------------------------------------------


def test_import_openapi_from_text(client: TestClient) -> None:
    spec = (FIXTURES / "petstore.yaml").read_text(encoding="utf-8")
    response = client.post("/v1/import/openapi", json={"spec": spec, "integrationKey": "petstore"})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["integration"]["id"] == "petstore"
    assert body["tools"]
    assert all(t["handler"]["integration"] == "petstore" for t in body["tools"])


def test_import_openapi_input_errors(client: TestClient) -> None:
    neither = client.post("/v1/import/openapi", json={})
    assert (neither.status_code, _code(neither)) == (400, "invalid_request")
    not_openapi = client.post("/v1/import/openapi", json={"spec": "swagger: '2.0'\npaths: {}\n"})
    assert (not_openapi.status_code, _code(not_openapi)) == (400, "invalid_openapi")
    local_file = client.post("/v1/import/openapi", json={"url": "file:///etc/passwd"})
    assert local_file.status_code == 400
    private = client.post("/v1/import/openapi", json={"url": "http://127.0.0.1:9/openapi.json"})
    assert (private.status_code, _code(private)) == (400, "egress_denied")


def test_introspect_rejects_bad_and_private_dsns_without_leaking_secrets(client: TestClient) -> None:
    wrong_scheme = client.post(
        "/v1/introspect", json={"engine": "postgres", "dsn": "mysql://db/x", "integrationKey": "db"}
    )
    assert (wrong_scheme.status_code, _code(wrong_scheme)) == (400, "invalid_dsn")
    private = client.post(
        "/v1/introspect",
        json={"engine": "postgres", "dsn": "postgresql://app:hunter2secret@127.0.0.1:5432/app", "integrationKey": "db"},
    )
    assert (private.status_code, _code(private)) == (400, "egress_denied")
    assert "hunter2secret" not in private.text


def test_integration_test_refuses_private_hosts(client: TestClient) -> None:
    integration = {"id": "api", "type": "rest", "name": "API", "baseUrl": "http://127.0.0.1:9"}
    response = client.post("/v1/integrations/test", json={"integration": integration, "env": {}})
    assert response.status_code == 200
    body = response.json()
    assert body["ok"] is False
    assert body["message"]


# -- AI ------------------------------------------------------------------------------------------


def test_ai_providers(client: TestClient) -> None:
    providers = {p["id"]: p for p in client.get("/v1/ai/providers").json()}
    assert {"anthropic", "openai", "gemini", "offline"} <= set(providers)
    assert providers["offline"]["configured"] is True
    assert providers["openai"]["configured"] is False


def test_ai_spec_offline(client: TestClient) -> None:
    description = "A small gym: list members, add members, record check-ins and count check-ins per member per month."
    response = client.post("/v1/ai/spec", json={"description": description})
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["provider"] == "offline"
    assert body["manifest"]["metadata"]["name"] == "gym-manager"
    assert [s["node"] for s in body["steps"]][:2] == ["draft", "validate"]
    tools = {t["name"]: t for t in body["manifest"]["tools"]}
    assert "count_check_ins_by_month" in tools
    assert tools["add_member"]["approval"]["status"] == "pending"
    metrics = client.get("/metrics").text
    assert 'mcpforge_generator_ai_requests_total{endpoint="spec",outcome="ok",provider="offline"}' in metrics


@pytest.mark.parametrize(
    ("request_body", "status", "code"),
    [
        ({"description": "too short"}, 400, "description_too_short"),
        ({"description": "zxqv wplm trrk ghhn bbvc"}, 422, "nothing_recognised"),
        ({"description": "Track invoices for a small agency.", "provider": "openai"}, 400, "provider_not_configured"),
        ({"description": "Track invoices for a small agency.", "provider": "nope"}, 400, "unknown_provider"),
        ({"description": "Track invoices for a small agency.", "model": "bad model"}, 400, "invalid_model"),
        ({"description": "Track invoices for a small agency.", "language": "cobol"}, 400, "invalid_language"),
    ],
)
def test_ai_spec_errors(client: TestClient, request_body: dict[str, Any], status: int, code: str) -> None:
    response = client.post("/v1/ai/spec", json=request_body)
    assert (response.status_code, _code(response)) == (status, code)


def test_ai_assist_offline(client: TestClient, bike: dict[str, Any]) -> None:
    review = client.post(
        "/v1/ai/assist",
        json={"task": "review", "messages": [{"role": "user", "content": "Review this server."}], "manifest": bike},
    )
    assert review.status_code == 200, review.text
    body = review.json()
    assert body["provider"] == "offline"
    assert body["reply"]
    assert isinstance(body["data"]["findings"], list)
    unknown_task = client.post("/v1/ai/assist", json={"task": "dance", "messages": [{"role": "user", "content": "x"}]})
    assert (unknown_task.status_code, _code(unknown_task)) == (400, "unknown_task")
    unknown_tool = client.post(
        "/v1/ai/assist",
        json={"task": "explain", "messages": [{"role": "user", "content": "?"}], "manifest": bike, "toolName": "nope"},
    )
    assert (unknown_tool.status_code, _code(unknown_tool)) == (400, "unknown_tool")
