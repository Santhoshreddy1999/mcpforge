"""Every bundled template is valid, documented, listed in the catalog and generates a project."""

from __future__ import annotations

from typing import Any

import pytest
import yaml

from mcpforge_generator.codegen.pipeline import generate, validate
from mcpforge_generator.templates_catalog import TemplateCatalog

from .conftest import REPO

TEMPLATES_DIR = REPO / "templates"
TEMPLATE_IDS = sorted(p.parent.name for p in TEMPLATES_DIR.glob("*/manifest.yaml"))


def _manifest(template_id: str) -> dict[str, Any]:
    return yaml.safe_load((TEMPLATES_DIR / template_id / "manifest.yaml").read_text(encoding="utf-8"))


def test_templates_are_bundled() -> None:
    assert len(TEMPLATE_IDS) >= 5


@pytest.mark.parametrize("template_id", TEMPLATE_IDS)
def test_template_validates_without_errors(template_id: str) -> None:
    validation = validate(_manifest(template_id))
    assert validation.manifest is not None, validation.schema_errors
    problems = [
        f"{i.severity} {i.code} at {i.path}: {i.message}"
        for i in validation.lint.issues
        if i.severity == "error" or (i.severity == "warning" and i.code != "approval_pending")
    ]
    assert not problems, "\n".join(problems)


@pytest.mark.parametrize("template_id", TEMPLATE_IDS)
def test_template_write_tools_wait_for_approval(template_id: str) -> None:
    manifest = _manifest(template_id)
    for tool in manifest["tools"]:
        if tool.get("operation", "read") != "read":
            assert tool.get("approval", {}).get("status") == "pending", tool["name"]


@pytest.mark.parametrize("template_id", TEMPLATE_IDS)
def test_template_generates_a_tested_project(template_id: str) -> None:
    files = {f.path for f in generate(_manifest(template_id)).files}
    assert {"README.md", "pyproject.toml", "tests/test_tools.py", "Dockerfile"} <= files


@pytest.mark.parametrize("template_id", TEMPLATE_IDS)
def test_template_has_catalog_metadata_and_a_readme(template_id: str) -> None:
    folder = TEMPLATES_DIR / template_id
    meta = yaml.safe_load((folder / "template.yaml").read_text(encoding="utf-8"))
    assert {"name", "description", "category", "difficulty", "order", "tags"} <= set(meta)
    assert meta["difficulty"] in ("starter", "intermediate", "advanced")
    readme = (folder / "README.md").read_text(encoding="utf-8")
    assert readme.startswith("# ") and "## Tools" in readme


def test_catalog_lists_templates_in_their_declared_order() -> None:
    templates = TemplateCatalog(TEMPLATES_DIR).all()
    assert sorted(t.id for t in templates) == TEMPLATE_IDS
    orders = [int(t.meta["order"]) for t in templates]
    assert orders == sorted(orders) and len(set(orders)) == len(orders)
    for template in templates:
        summary = template.summary()
        assert summary["toolCount"] == len(_manifest(template.id)["tools"])
