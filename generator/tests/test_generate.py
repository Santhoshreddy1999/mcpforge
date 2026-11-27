"""Generated projects: completeness, determinism, safety properties and safe regeneration."""

from __future__ import annotations

import ast
import json
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

import pytest
import yaml

from mcpforge_generator.codegen.pipeline import GenerationError, generate
from mcpforge_generator.codegen.sync import SyncConflictError, apply_sync, plan_sync
from mcpforge_generator.targets import GenerateOptions


@pytest.fixture(scope="module")
def project(bike_source: dict[str, Any]) -> dict[str, str]:
    return {f.path: f.content for f in generate(bike_source).files}


def test_python_sources_parse(project: dict[str, str]) -> None:
    sources = {p: c for p, c in project.items() if p.endswith(".py")}
    assert len(sources) > 20
    for path, content in sources.items():
        ast.parse(content, filename=path)


def test_python_sources_are_ruff_formatted(project: dict[str, str], tmp_path: Path) -> None:
    for path, content in project.items():
        if path.endswith(".py"):
            target = tmp_path / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(content)
    ruff = str(Path(sys.executable).parent / "ruff")
    if not Path(ruff).exists():
        ruff = shutil.which("ruff") or pytest.skip("ruff is not installed")
    result = subprocess.run([ruff, "format", "--check", "--quiet", "--no-cache", str(tmp_path)], capture_output=True)
    assert result.returncode == 0, result.stdout.decode() + result.stderr.decode()


def test_structured_files_parse(project: dict[str, str]) -> None:
    for path, content in project.items():
        if path.endswith(".json"):
            json.loads(content)
        elif path.endswith((".yaml", ".yml")):
            list(yaml.safe_load_all(content))


def test_no_secrets_are_baked_into_the_project(project: dict[str, str]) -> None:
    env_example = project[".env.example"]
    assert "BIKES_DB_DSN=" in env_example
    dockerfile = project["Dockerfile"]
    assert "BIKES_DB_DSN" not in dockerfile
    assert "USER " in dockerfile, "the image must not run as root"
    assert ".env" in project[".dockerignore"]
    assert ".env" in project[".gitignore"]


def test_kubernetes_assets_are_hardened(project: dict[str, str]) -> None:
    deployment = yaml.safe_load(project["deploy/k8s/base/deployment.yaml"])
    pod = deployment["spec"]["template"]["spec"]
    container = pod["containers"][0]
    assert container["securityContext"]["readOnlyRootFilesystem"] is True
    assert container["securityContext"]["allowPrivilegeEscalation"] is False
    assert container["resources"]["limits"]
    assert container["readinessProbe"] and container["livenessProbe"]
    assert "deploy/k8s/base/networkpolicy.yaml" in project


def test_unapproved_writes_are_left_out(bike: dict[str, Any]) -> None:
    next(t for t in bike["tools"] if t["name"] == "add_fuel_entry")["approval"] = {"status": "pending"}
    result = generate(bike)
    summary = result.summary()
    assert summary["toolCount"] == 5
    assert summary["excludedTools"][0]["name"] == "add_fuel_entry"
    assert not any("add_fuel_entry" in f.path for f in result.files)


def test_invalid_manifests_are_not_generated(bike: dict[str, Any]) -> None:
    bike["tools"][0]["handler"]["statement"] = "SELECT 1; DROP TABLE bikes"
    with pytest.raises(GenerationError) as err:
        generate(bike)
    assert not err.value.validation.valid


def test_options_shape_the_output(bike_source: dict[str, Any]) -> None:
    files = generate(bike_source, GenerateOptions(include_tests=False, include_deploy=False, include_ci=False)).files
    paths = {f.path for f in files}
    assert not any(p.startswith(("tests/", "deploy/", ".github/")) for p in paths)
    assert "src/bike_manager/server.py" in paths


def test_regeneration_preserves_hand_edits(bike_source: dict[str, Any], tmp_path: Path) -> None:
    first = generate(bike_source).files
    apply_sync(first, plan_sync(first, tmp_path))
    readme = tmp_path / "README.md"
    readme.write_text(readme.read_text() + "\nLocal notes.\n")
    changed = dict(bike_source, metadata={**bike_source["metadata"], "version": "1.1.0"})
    second = generate(changed).files
    plan = plan_sync(second, tmp_path)
    assert any(c.path == "README.md" for c in plan.conflicts)
    with pytest.raises(SyncConflictError):
        apply_sync(second, plan)
    assert "Local notes." in readme.read_text()
    apply_sync(second, plan, force=True)
    assert "Local notes." not in readme.read_text()
