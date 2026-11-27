"""Generated projects pass their own test-suites (run with: pytest -m slow)."""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path
from typing import Any

import pytest
import yaml

from mcpforge_generator.ai import draft_manifest
from mcpforge_generator.codegen.pipeline import generate
from mcpforge_generator.codegen.sync import apply_sync, plan_sync
from mcpforge_generator.targets import GenerateOptions

from .conftest import REPO

pytestmark = pytest.mark.slow


def _approve_writes(manifest: dict[str, Any]) -> dict[str, Any]:
    for tool in manifest["tools"]:
        if tool.get("approval", {}).get("status") == "pending":
            tool["approval"] = {
                "status": "approved",
                "approvedBy": "qa@mcpforge.local",
                "approvedAt": "2026-11-27T10:00:00Z",
            }
    return manifest


def _run_suite(manifest: dict[str, Any], directory: Path) -> str:
    uv = shutil.which("uv")
    if uv is None:
        pytest.skip("uv is not installed")
    files = generate(manifest, GenerateOptions(install_dir=str(directory))).files
    apply_sync(files, plan_sync(files, directory))
    result = subprocess.run(
        [uv, "run", "--quiet", "pytest", "-q", "-p", "no:cacheprovider"],
        cwd=directory,
        capture_output=True,
        text=True,
        timeout=900,
    )
    assert result.returncode == 0, result.stdout[-4000:] + result.stderr[-4000:]
    return result.stdout


def test_bike_example_suite(bike_source: dict[str, Any], tmp_path: Path) -> None:
    output = _run_suite(bike_source, tmp_path / "bike-manager")
    assert "passed" in output


@pytest.mark.parametrize("template_id", sorted(p.parent.name for p in (REPO / "templates").glob("*/manifest.yaml")))
def test_template_suite(template_id: str, tmp_path: Path) -> None:
    manifest = yaml.safe_load((REPO / "templates" / template_id / "manifest.yaml").read_text(encoding="utf-8"))
    output = _run_suite(_approve_writes(manifest), tmp_path / template_id)
    assert "passed" in output


def test_offline_draft_suite(tmp_path: Path) -> None:
    manifest, _, _ = draft_manifest(
        "A small gym: list members, add members, record check-ins and count check-ins per member per month."
    )
    output = _run_suite(_approve_writes(manifest), tmp_path / "gym-manager")
    assert "passed" in output
