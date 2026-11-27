"""Sandboxed filesystem adapter.

Every path is resolved (following symlinks) and must stay inside the configured root.
Absolute paths, ``..`` escapes, hidden files and disallowed extensions are refused.
"""

from __future__ import annotations

import datetime
import fnmatch
import os
from collections.abc import Mapping
from pathlib import Path, PurePosixPath
from typing import Any

import anyio

from ..jsonutil import render_string
from ..settings import env_str
from .base import Adapter

WRITE_OPERATIONS = frozenset({"write_text", "append_text", "delete"})


class FileStore(Adapter):
    kind = "filesystem"

    def __init__(
        self,
        integration_id: str,
        name: str,
        *,
        root_env: str,
        root: str,
        read_only: bool,
        max_file_bytes: int,
        allowed_extensions: list[str],
    ) -> None:
        super().__init__(integration_id, name)
        self.root_env = root_env
        self.default_root = root
        self.read_only = read_only
        self.max_file_bytes = max_file_bytes
        self.allowed_extensions = [e.lower() if e.startswith(".") else f".{e.lower()}" for e in allowed_extensions]

    @property
    def root(self) -> Path:
        return Path(env_str(self.root_env, self.default_root) or self.default_root).expanduser().resolve()

    def _resolve(self, raw: Any, *, allow_root: bool = False) -> Path:
        text = "" if raw is None else str(raw).strip()
        if "\x00" in text:
            raise self.error("Invalid path.", code="invalid_path")
        rel = PurePosixPath(text.replace("\\", "/")) if text not in ("", ".", "/") else PurePosixPath(".")
        if rel.is_absolute() or (text and text[1:2] == ":"):
            raise self.error("Paths must be relative to the store root.", code="invalid_path")
        if any(part.startswith(".") and part not in (".",) for part in rel.parts):
            raise self.error("Hidden files and parent directory references are not accessible.", code="invalid_path")
        root = self.root
        target = (root / rel).resolve()
        if target != root and not target.is_relative_to(root):
            raise self.error("Path escapes the store root.", code="invalid_path")
        if target == root and not allow_root:
            raise self.error("A file path is required.", code="invalid_path")
        return target

    def _check_extension(self, path: Path) -> None:
        if self.allowed_extensions and path.suffix.lower() not in self.allowed_extensions:
            raise self.error(f"Files of type {path.suffix or '(none)'!r} are not allowed.", code="forbidden_extension")

    def _rel(self, path: Path) -> str:
        return path.relative_to(self.root).as_posix() or "."

    def _visible_stat(self, path: Path) -> dict[str, Any] | None:
        """Stat of a listed entry, or None for symlinks leading outside the root and broken links."""
        try:
            if not path.resolve().is_relative_to(self.root):
                return None
            return self._stat(path)
        except OSError:
            return None

    def _stat(self, path: Path) -> dict[str, Any]:
        st = path.stat()
        return {
            "path": self._rel(path),
            "type": "directory" if path.is_dir() else "file",
            "size": st.st_size,
            "modified": datetime.datetime.fromtimestamp(st.st_mtime, datetime.UTC).isoformat(),
        }

    async def run(
        self,
        operation: str,
        args: Mapping[str, Any],
        *,
        path: str,
        content: str | None = None,
        query: str | None = None,
        max_results: int = 200,
        write_mode: str = "upsert",
    ) -> Any:
        if operation in WRITE_OPERATIONS and self.read_only:
            raise self.error(f"{self.name} is configured as read-only.", code="read_only")
        target_raw = render_string(path, args)
        text = render_string(content, args) if content is not None else None
        pattern = render_string(query, args) if query is not None else None
        try:
            return await anyio.to_thread.run_sync(
                self._run_sync, operation, target_raw, text, pattern, max_results, write_mode
            )
        except OSError as exc:
            raise self.error(f"{self.name}: {exc.strerror or type(exc).__name__}.", code="io_error") from exc

    def _run_sync(
        self, operation: str, raw: Any, content: Any, pattern: Any, max_results: int, write_mode: str = "upsert"
    ) -> Any:
        if operation == "list_dir":
            directory = self._resolve(raw, allow_root=True)
            if not directory.is_dir():
                raise self.error("Directory not found.", code="not_found")
            listing: list[dict[str, Any]] = []
            for entry in sorted(directory.iterdir(), key=lambda p: p.name):
                info = None if entry.name.startswith(".") else self._visible_stat(entry)
                if info is not None:
                    listing.append(info)
                    if len(listing) >= max_results:
                        break
            return listing
        if operation == "search":
            base = self._resolve(raw, allow_root=True)
            needle = str(pattern or "").strip()
            if not needle:
                raise self.error("A search query is required.", code="invalid_arguments")
            return self._search(base, needle, max_results)
        target = self._resolve(raw)
        if operation == "stat":
            if not target.exists():
                raise self.error("File not found.", code="not_found")
            return self._stat(target)
        self._check_extension(target)
        if operation == "read_text":
            if not target.is_file():
                raise self.error("File not found.", code="not_found")
            if target.stat().st_size > self.max_file_bytes:
                raise self.error(f"File exceeds the {self.max_file_bytes} byte limit.", code="too_large")
            return {"path": self._rel(target), "content": target.read_text(encoding="utf-8", errors="replace")}
        if operation in ("write_text", "append_text"):
            if target.is_dir():
                raise self.error("That path is a directory.", code="invalid_path")
            if write_mode == "replace" and not target.is_file():
                raise self.error("File not found.", code="not_found")
            data = "" if content is None else str(content)
            existing = target.stat().st_size if operation == "append_text" and target.exists() else 0
            if existing + len(data.encode()) > self.max_file_bytes:
                raise self.error(f"File would exceed the {self.max_file_bytes} byte limit.", code="too_large")
            target.parent.mkdir(parents=True, exist_ok=True)
            mode = "x" if write_mode == "create" else "a" if operation == "append_text" else "w"
            try:
                with target.open(mode, encoding="utf-8") as fh:
                    fh.write(data)
            except FileExistsError:
                raise self.error("A file already exists at that path.", code="duplicate") from None
            return self._stat(target)
        if operation == "delete":
            if not target.is_file():
                raise self.error("File not found.", code="not_found")
            target.unlink()
            return {"deleted": self._rel(target)}
        raise self.error(f"Unsupported filesystem operation {operation!r}.", code="unsupported")

    def _search(self, base: Path, needle: str, max_results: int) -> list[dict[str, Any]]:
        results: list[dict[str, Any]] = []
        lowered = needle.lower()
        is_glob = any(ch in needle for ch in "*?[")
        for dirpath, dirnames, filenames in os.walk(base):
            dirnames[:] = sorted(d for d in dirnames if not d.startswith("."))
            for filename in sorted(filenames):
                if filename.startswith("."):
                    continue
                path = Path(dirpath) / filename
                entry = self._visible_stat(path)
                if entry is None:
                    continue
                match = fnmatch.fnmatch(filename.lower(), lowered) if is_glob else lowered in filename.lower()
                line_hit: dict[str, Any] | None = None
                if not match and not is_glob and self._searchable(path):
                    line_hit = self._grep(path, lowered)
                if match or line_hit:
                    if line_hit:
                        entry.update(line_hit)
                    results.append(entry)
                    if len(results) >= max_results:
                        return results
        return results

    def _searchable(self, path: Path) -> bool:
        if self.allowed_extensions and path.suffix.lower() not in self.allowed_extensions:
            return False
        try:
            return path.stat().st_size <= self.max_file_bytes
        except OSError:
            return False

    @staticmethod
    def _grep(path: Path, needle: str) -> dict[str, Any] | None:
        try:
            with path.open(encoding="utf-8", errors="strict") as fh:
                for number, line in enumerate(fh, start=1):
                    if needle in line.lower():
                        return {"line": number, "excerpt": line.strip()[:200]}
        except (UnicodeDecodeError, OSError):
            return None
        return None

    async def check(self) -> dict[str, Any]:
        root = self.root
        if not root.is_dir():
            return {"ok": False, "detail": f"root directory {root} does not exist"}
        if not self.read_only and not os.access(root, os.W_OK):
            return {"ok": False, "detail": "root directory is not writable"}
        return {"ok": True, "detail": str(root)}
