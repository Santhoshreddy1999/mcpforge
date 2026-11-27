"""Manifest schema, normalization and lint rules."""

from __future__ import annotations

import copy
import json
from collections.abc import Callable
from typing import Any

import pytest

from mcpforge_generator.codegen.pipeline import validate
from mcpforge_generator.manifest import manifest_json_schema
from mcpforge_generator.manifest.env import all_env

from .conftest import EXAMPLES, REPO


def _codes(manifest: dict[str, Any]) -> set[str]:
    validation = validate(manifest)
    assert validation.manifest is not None, validation.schema_errors
    return {i.code for i in validation.lint.issues}


def _tool(manifest: dict[str, Any], name: str) -> dict[str, Any]:
    return next(t for t in manifest["tools"] if t["name"] == name)


def test_examples_are_valid() -> None:
    for path in EXAMPLES.glob("*.yaml"):
        validation = validate(path)
        assert validation.valid, (path.name, validation.schema_errors, validation.lint.to_dict())


def test_published_json_schema_matches_the_models() -> None:
    published = json.loads((REPO / "shared" / "schemas" / "mcpforge-manifest.schema.json").read_text())
    assert published == json.loads(json.dumps(manifest_json_schema())), (
        "Run: mcpforge-gen schema -o shared/schemas/mcpforge-manifest.schema.json"
    )


def test_credentials_cannot_be_written_into_manifests(bike: dict[str, Any]) -> None:
    bike["integrations"][0]["dsn"] = "postgresql://app:secret@db.example.com/bikes"
    validation = validate(bike)
    assert validation.manifest is None
    assert validation.schema_errors[0].path.startswith("integrations[0]")


def test_normalization_is_idempotent(bike: dict[str, Any]) -> None:
    once = validate(bike).to_dict()["manifest"]
    twice = validate(once).to_dict()["manifest"]
    assert once == twice


Mutation = Callable[[dict[str, Any]], None]

LINT_CASES: list[tuple[str, Mutation, str, str]] = [
    (
        "interpolated SQL",
        lambda m: _tool(m, "list_bikes")["handler"].update(statement="SELECT * FROM bikes WHERE name = '{name}'"),
        "sql_interpolation",
        "error",
    ),
    (
        "stacked statements",
        lambda m: _tool(m, "list_bikes")["handler"].update(statement="SELECT 1; DROP TABLE bikes"),
        "unsafe_sql",
        "error",
    ),
    (
        "write hidden in a read tool",
        lambda m: _tool(m, "list_bikes")["handler"].update(statement="DELETE FROM bikes WHERE id = 1"),
        "undeclared_write",
        "error",
    ),
    (
        "unknown placeholder",
        lambda m: _tool(m, "list_bikes")["handler"].update(statement="SELECT * FROM bikes WHERE id = :nope"),
        "unknown_placeholder",
        "error",
    ),
    (
        "write on a read-only integration",
        lambda m: m["integrations"][0].update(readOnly=True),
        "write_on_read_only_integration",
        "error",
    ),
    (
        "unapproved write",
        lambda m: _tool(m, "add_fuel_entry").update(approval={"status": "pending"}),
        "approval_pending",
        "warning",
    ),
    ("anonymous HTTP", lambda m: m.update(auth={"type": "none"}), "unauthenticated_http", "warning"),
]


@pytest.mark.parametrize(("label", "mutate", "code", "severity"), LINT_CASES, ids=[c[0] for c in LINT_CASES])
def test_lint_rules(bike: dict[str, Any], label: str, mutate: Mutation, code: str, severity: str) -> None:
    mutate(bike)
    validation = validate(bike)
    assert validation.manifest is not None, validation.schema_errors
    matches = [i for i in validation.lint.issues if i.code == code]
    assert matches, (label, [i.code for i in validation.lint.issues])
    assert matches[0].severity == severity
    assert matches[0].path


def test_clean_manifest_has_no_issues(bike: dict[str, Any]) -> None:
    assert _codes(bike) == set()


def test_environment_contract(bike: dict[str, Any]) -> None:
    manifest = validate(bike).manifest
    names = {v.name: v for v in all_env(manifest)}
    assert names["BIKES_DB_DSN"].secret and names["BIKES_DB_DSN"].required
    assert names["MCP_API_KEYS"].secret
    for server_var in ("MCP_TRANSPORT", "MCP_PORT", "LOG_LEVEL", "MCP_RATE_LIMIT_PER_MINUTE"):
        assert server_var in names, server_var


def test_mutations_do_not_leak_between_tests(bike_source: dict[str, Any]) -> None:
    assert copy.deepcopy(bike_source)["metadata"]["name"] == "bike-manager"
