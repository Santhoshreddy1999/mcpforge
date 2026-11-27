"""OpenAPI import, database type mapping and egress checks."""

from __future__ import annotations

import pytest

from mcpforge_generator.codegen.pipeline import validate
from mcpforge_generator.importers.openapi import OpenApiImportError, import_openapi
from mcpforge_generator.introspect import IntrospectionError, dsn_hosts, redact
from mcpforge_generator.introspect.mysql import map_type as mysql_type
from mcpforge_generator.introspect.postgres import map_type as pg_type
from mcpforge_generator.netguard import EgressDeniedError, check_host, check_url, private_networks_allowed

from .conftest import FIXTURES


@pytest.fixture(scope="module")
def petstore() -> str:
    return (FIXTURES / "petstore.yaml").read_text(encoding="utf-8")


def test_openapi_import_produces_a_valid_manifest_fragment(petstore: str) -> None:
    preview = import_openapi(petstore, integration_key="petstore", base_url="https://petstore.example.com/v1")
    data = preview.to_dict()
    manifest = {
        "apiVersion": "mcpforge.dev/v1",
        "kind": "MCPServer",
        "metadata": {"name": "petstore", "displayName": "Petstore", "version": "0.1.0", "description": "Pets."},
        "runtime": {"language": "python", "transports": ["stdio"]},
        "integrations": [data["integration"]],
        "tools": data["tools"],
        "resources": data["resources"],
    }
    validation = validate(manifest)
    assert validation.manifest is not None, validation.schema_errors
    assert not [i for i in validation.lint.issues if i.severity == "error"], validation.lint.to_dict()
    writes = [t for t in data["tools"] if t.get("operation", "read") != "read"]
    assert all(t["approval"]["status"] == "pending" for t in writes)


def test_openapi_import_respects_limits_and_reserved_names(petstore: str) -> None:
    preview = import_openapi(petstore, max_tools=1)
    assert len(preview.tools) == 1
    taken = {preview.tools[0]["name"]}
    again = import_openapi(petstore, max_tools=1, reserved_tool_names=taken)
    assert again.tools[0]["name"] not in taken


@pytest.mark.parametrize(
    ("document", "message"),
    [
        ("", "empty"),
        ("swagger: '2.0'\npaths: {}\n", "Swagger 2.0"),
        ("openapi: 3.1.0\ninfo: {title: x, version: '1'}\n", "no paths"),
        ("- just\n- a list\n", "object"),
    ],
)
def test_openapi_import_rejects_bad_documents(document: str, message: str) -> None:
    with pytest.raises(OpenApiImportError, match=message):
        import_openapi(document)


def test_database_type_mapping() -> None:
    assert pg_type("integer", "b", "N", [])[0] == "integer"
    assert pg_type("timestamp with time zone", "b", "D", [])[:2] == ("string", "date-time")
    assert pg_type("mood", "e", "E", ["sad", "ok"]) == ("string", None, ["sad", "ok"])
    assert mysql_type("tinyint(1)")[0] == "boolean"
    assert mysql_type("enum('a','b')") == ("string", None, ["a", "b"])
    assert mysql_type("decimal(10,2)")[0] == "number"


def test_dsn_parsing_and_redaction() -> None:
    assert dsn_hosts("postgres", "postgresql://u:p@db.example.com:6543/app") == [("db.example.com", 6543)]
    assert dsn_hosts("mongodb", "mongodb://a.example.com,b.example.com:27018/x") == [
        ("a.example.com", 27017),
        ("b.example.com", 27018),
    ]
    with pytest.raises(IntrospectionError) as err:
        dsn_hosts("mysql", "postgresql://db/x")
    assert err.value.code == "invalid_dsn"
    dsn = "postgresql://app:s3cr3t-pass@db.example.com/app"
    assert "s3cr3t-pass" not in redact(f"could not connect to {dsn}: password s3cr3t-pass rejected", dsn)


@pytest.mark.parametrize("host", ["127.0.0.1", "10.1.2.3", "169.254.169.254", "localhost", "[::1]", "192.168.0.10"])
def test_private_destinations_are_refused(host: str) -> None:
    with pytest.raises(EgressDeniedError):
        check_url(f"http://{host}/openapi.json")


def test_private_destinations_need_both_switches(monkeypatch: pytest.MonkeyPatch) -> None:
    assert private_networks_allowed(True) is False
    monkeypatch.setenv("GENERATOR_ALLOW_PRIVATE_NETWORKS", "true")
    assert private_networks_allowed(True) is True
    assert private_networks_allowed(False) is False
    assert check_host("127.0.0.1", 5432, allow_private=True)
