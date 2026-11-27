"""Deterministic in-memory file sets for generated projects."""

from __future__ import annotations

import hashlib
import io
import posixpath
import zipfile
from collections.abc import Iterator
from dataclasses import dataclass

_LANGUAGES = {
    ".py": "python",
    ".ts": "typescript",
    ".js": "javascript",
    ".mjs": "javascript",
    ".json": "json",
    ".yaml": "yaml",
    ".yml": "yaml",
    ".toml": "toml",
    ".md": "markdown",
    ".sql": "sql",
    ".sh": "shell",
    ".txt": "plaintext",
    ".ini": "ini",
    ".env": "dotenv",
}
_NAMED = {
    "Dockerfile": "dockerfile",
    ".dockerignore": "ignore",
    ".gitignore": "ignore",
    ".env.example": "dotenv",
    "Makefile": "makefile",
}

# Fixed timestamp so identical manifests always produce byte-identical archives.
_ZIP_EPOCH = (2024, 1, 1, 0, 0, 0)


@dataclass(frozen=True)
class GeneratedFile:
    path: str
    content: str
    executable: bool = False

    @property
    def size(self) -> int:
        return len(self.content.encode("utf-8"))

    @property
    def sha256(self) -> str:
        return hashlib.sha256(self.content.encode("utf-8")).hexdigest()

    @property
    def language(self) -> str:
        name = posixpath.basename(self.path)
        if name in _NAMED:
            return _NAMED[name]
        return _LANGUAGES.get(posixpath.splitext(name)[1], "plaintext")

    def to_dict(self, *, include_content: bool = True) -> dict[str, object]:
        data: dict[str, object] = {
            "path": self.path,
            "size": self.size,
            "sha256": self.sha256,
            "language": self.language,
            "executable": self.executable,
        }
        if include_content:
            data["content"] = self.content
        return data


def normalize_path(path: str) -> str:
    norm = posixpath.normpath(path.replace("\\", "/")).lstrip("/")
    if norm in ("", ".") or norm.startswith("../") or norm == "..":
        raise ValueError(f"Invalid generated file path: {path!r}")
    return norm


class FileSet:
    def __init__(self) -> None:
        self._files: dict[str, GeneratedFile] = {}

    def add(self, path: str, content: str, *, executable: bool = False) -> None:
        norm = normalize_path(path)
        if norm in self._files:
            raise ValueError(f"Duplicate generated file: {norm}")
        if content and not content.endswith("\n"):
            content += "\n"
        self._files[norm] = GeneratedFile(norm, content, executable)

    def replace(self, path: str, content: str) -> None:
        norm = normalize_path(path)
        current = self._files[norm]
        if content and not content.endswith("\n"):
            content += "\n"
        self._files[norm] = GeneratedFile(norm, content, current.executable)

    def get(self, path: str) -> GeneratedFile | None:
        return self._files.get(normalize_path(path))

    def __contains__(self, path: str) -> bool:
        return normalize_path(path) in self._files

    def __iter__(self) -> Iterator[GeneratedFile]:
        return iter(sorted(self._files.values(), key=lambda f: f.path))

    def __len__(self) -> int:
        return len(self._files)

    @property
    def paths(self) -> list[str]:
        return sorted(self._files)

    def digest(self) -> str:
        h = hashlib.sha256()
        for f in self:
            h.update(f.path.encode())
            h.update(b"\0")
            h.update(f.content.encode())
            h.update(b"\0")
        return h.hexdigest()

    def to_zip(self, root: str | None = None) -> bytes:
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for f in self:
                info = zipfile.ZipInfo(f"{root}/{f.path}" if root else f.path, date_time=_ZIP_EPOCH)
                info.compress_type = zipfile.ZIP_DEFLATED
                info.external_attr = ((0o755 if f.executable else 0o644) | 0o100000) << 16
                zf.writestr(info, f.content.encode("utf-8"))
        return buf.getvalue()

    def write_to(self, directory: str) -> list[str]:
        import os
        import stat

        written: list[str] = []
        base = os.path.abspath(directory)
        for f in self:
            target = os.path.abspath(os.path.join(base, f.path))
            if os.path.commonpath([base, target]) != base:
                raise ValueError(f"Refusing to write outside {directory}: {f.path}")
            os.makedirs(os.path.dirname(target), exist_ok=True)
            with open(target, "w", encoding="utf-8", newline="\n") as fh:
                fh.write(f.content)
            if f.executable:
                mode = os.stat(target).st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH
                os.chmod(target, mode)  # noqa: S103 - generated scripts must stay executable
            written.append(target)
        return written
