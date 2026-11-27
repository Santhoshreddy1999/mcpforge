"""The generated filesystem adapter: write modes, sandboxing of links, and the matching lint rules."""

from __future__ import annotations

import functools
import importlib
import sys
import types
from pathlib import Path
from typing import Any

import anyio
import pytest
import yaml

from mcpforge_generator.codegen.pipeline import generate, validate

PACKAGE = "mcpforge_generator.targets.python.runtime"


@pytest.fixture
def base() -> types.ModuleType:
    return importlib.import_module(f"{PACKAGE}.adapters.base")


@pytest.fixture
def store(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, base: types.ModuleType) -> Any:
    sys.modules.setdefault(f"{PACKAGE}.config", types.ModuleType(f"{PACKAGE}.config"))
    files = importlib.import_module(f"{PACKAGE}.adapters.files")

    # The real error() also counts the failure in metrics, which read the generated config module.
    def error(self: Any, message: str, *, status: int | None = None, code: str = "integration_error") -> Exception:
        return base.AdapterError(message, integration=self.id, status=status, code=code)

    monkeypatch.setattr(files.FileStore, "error", error)
    root = tmp_path / "notes"
    (root / "runbooks").mkdir(parents=True)
    (root / "runbooks" / "api.md").write_text("# API\n", encoding="utf-8")
    return files.FileStore(
        "notes",
        "Notes",
        root_env="MCPFORGE_TEST_NOTES_ROOT",
        root=str(root),
        read_only=False,
        max_file_bytes=1000,
        allowed_extensions=[".md"],
    )


def run(store: Any, operation: str, **options: Any) -> Any:
    return anyio.run(functools.partial(store.run, operation, options.pop("args", {}), **options))


def failure(store: Any, base: types.ModuleType, operation: str, **options: Any) -> str:
    with pytest.raises(base.AdapterError) as caught:
        run(store, operation, **options)
    return caught.value.code


def test_create_mode_never_overwrites(store: Any, base: types.ModuleType) -> None:
    created = run(
        store, "write_text", args={"name": "db"}, path="runbooks/{name}.md", content="# DB\n", write_mode="create"
    )
    assert created["path"] == "runbooks/db.md"
    code = failure(store, base, "write_text", path="runbooks/api.md", content="new", write_mode="create")
    assert code == "duplicate"
    assert (store.root / "runbooks" / "api.md").read_text(encoding="utf-8") == "# API\n"


def test_replace_mode_only_changes_existing_files(store: Any, base: types.ModuleType) -> None:
    code = failure(store, base, "write_text", path="runbooks/new.md", content="x", write_mode="replace")
    assert code == "not_found"
    assert not (store.root / "runbooks" / "new.md").exists()
    run(store, "write_text", path="runbooks/api.md", content="# API v2\n", write_mode="replace")
    assert (store.root / "runbooks" / "api.md").read_text(encoding="utf-8") == "# API v2\n"
    assert failure(store, base, "append_text", path="log/day.md", content="- x\n", write_mode="replace") == "not_found"


def test_upsert_appends_and_creates_missing_files(store: Any) -> None:
    run(store, "append_text", path="log/day.md", content="- one\n")
    run(store, "append_text", path="log/day.md", content="- two\n")
    assert (store.root / "log" / "day.md").read_text(encoding="utf-8") == "- one\n- two\n"


def test_writes_to_a_directory_are_refused(store: Any, base: types.ModuleType) -> None:
    (store.root / "drafts.md").mkdir()
    assert failure(store, base, "write_text", path="drafts.md", content="x") == "invalid_path"


def test_links_leaving_the_root_are_hidden_and_refused(store: Any, base: types.ModuleType, tmp_path: Path) -> None:
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "secret.md").write_text("token=abc\n", encoding="utf-8")
    runbooks = store.root / "runbooks"
    (runbooks / "linked").symlink_to(outside, target_is_directory=True)
    (runbooks / "secret.md").symlink_to(outside / "secret.md")
    (runbooks / "broken.md").symlink_to(tmp_path / "missing.md")

    assert [e["path"] for e in run(store, "list_dir", path="runbooks")] == ["runbooks/api.md"]
    assert [e["path"] for e in run(store, "search", path=".", query="*.md")] == ["runbooks/api.md"]
    assert run(store, "search", path=".", query="token") == []
    assert failure(store, base, "read_text", path="runbooks/secret.md") == "invalid_path"
    assert failure(store, base, "list_dir", path="runbooks/linked") == "invalid_path"


NOTES_MANIFEST = """
apiVersion: mcpforge.dev/v1
kind: MCPServer
metadata: { name: notes, displayName: Notes, description: Notes in a folder., version: 0.1.0 }
runtime: { language: python, transports: [stdio] }
integrations:
  - { id: notes, type: filesystem, name: Notes, root: ./notes, readOnly: false, allowedExtensions: [.md] }
tools:
  - name: read_note
    description: Read one note.
    input: { type: object, properties: { name: { type: string, pattern: '^[a-z0-9-]+$' } }, required: [name] }
    handler: { type: filesystem, integration: notes, operation: read_text, path: '{name}.md' }
"""


def _notes_tool(name: str, operation: str, write_mode: str | None) -> dict[str, Any]:
    handler: dict[str, Any] = {
        "type": "filesystem",
        "integration": "notes",
        "operation": operation,
        "path": "{name}.md",
        "content": "{text}",
    }
    if write_mode:
        handler["writeMode"] = write_mode
    return {
        "name": name,
        "description": f"{operation} with {write_mode or 'the default'} mode.",
        "operation": "write",
        "input": {
            "type": "object",
            "properties": {"name": {"type": "string", "pattern": "^[a-z0-9-]+$"}, "text": {"type": "string"}},
            "required": ["name", "text"],
        },
        "handler": handler,
        "approval": {"status": "approved", "approvedBy": "qa@example.com", "approvedAt": "2026-11-27T10:00:00Z"},
    }


def _notes(*tools: dict[str, Any]) -> dict[str, Any]:
    manifest = yaml.safe_load(NOTES_MANIFEST)
    manifest["tools"] += tools
    return manifest


def test_lint_checks_write_modes() -> None:
    manifest = _notes(_notes_tool("add_line", "append_text", "create"))
    manifest["tools"][0]["handler"]["writeMode"] = "replace"
    issues = {i.code: i.severity for i in validate(manifest).lint.issues}
    assert issues["invalid_write_mode"] == "error"
    assert issues["write_mode_ignored"] == "info"


def test_write_modes_reach_the_generated_tools() -> None:
    manifest = _notes(
        _notes_tool("create_note", "write_text", "create"),
        _notes_tool("update_note", "write_text", "replace"),
        _notes_tool("save_note", "write_text", None),
    )
    validation = validate(manifest)
    assert validation.valid, validation.lint.to_dict()
    files = {f.path: f.content for f in generate(manifest).files}
    assert '"write_mode": "create"' in files["src/notes/tools/create_note.py"]
    assert '"write_mode": "replace"' in files["src/notes/tools/update_note.py"]
    assert "write_mode" not in files["src/notes/tools/save_note.py"]
