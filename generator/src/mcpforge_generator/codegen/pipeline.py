"""Manifest to project: validate, normalize, lint, then hand off to the language target."""

from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import yaml
from pydantic import ValidationError

from ..manifest.io import load_manifest, manifest_to_dict
from ..manifest.lint import LintReport, lint
from ..manifest.models import Manifest
from ..manifest.normalize import normalize
from ..targets import GenerateOptions, ProjectInfo, get_target
from .files import FileSet


@dataclass(frozen=True)
class SchemaError:
    path: str
    message: str

    def to_dict(self) -> dict[str, str]:
        return {"path": self.path, "message": self.message}


def schema_errors(exc: ValidationError) -> list[SchemaError]:
    out = []
    for err in exc.errors(include_url=False):
        loc = ""
        for part in err["loc"]:
            loc += f"[{part}]" if isinstance(part, int) else (f".{part}" if loc else str(part))
        out.append(SchemaError(loc or "$", err["msg"]))
    return out


def manifest_hash(manifest: Manifest) -> str:
    canonical = json.dumps(manifest_to_dict(manifest), sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(canonical.encode()).hexdigest()


@dataclass
class Validation:
    manifest: Manifest | None
    lint: LintReport
    schema_errors: list[SchemaError] = field(default_factory=list)

    @property
    def valid(self) -> bool:
        return self.manifest is not None and not self.schema_errors and self.lint.ok

    def to_dict(self) -> dict[str, Any]:
        return {
            "valid": self.valid,
            "manifest": manifest_to_dict(self.manifest) if self.manifest else None,
            "lint": self.lint.to_dict(),
            "schemaErrors": [e.to_dict() for e in self.schema_errors],
        }


def validate(source: Manifest | dict[str, Any] | str | Path) -> Validation:
    """Parse, normalize and lint a manifest without generating anything."""
    try:
        manifest = source if isinstance(source, Manifest) else load_manifest(source)
    except ValidationError as exc:
        return Validation(None, LintReport(), schema_errors(exc))
    except (ValueError, yaml.YAMLError) as exc:
        return Validation(None, LintReport(), [SchemaError("$", f"Manifest could not be parsed: {exc}")])
    normalized = normalize(manifest)
    return Validation(normalized, lint(normalized))


@dataclass
class GenerationResult:
    manifest: Manifest
    lint: LintReport
    files: FileSet
    info: ProjectInfo

    @property
    def manifest_hash(self) -> str:
        return manifest_hash(self.manifest)

    def summary(self) -> dict[str, Any]:
        return {
            "language": self.manifest.runtime.language,
            "toolCount": len(self.info.tools),
            "resourceCount": len(self.info.resources),
            "promptCount": len(self.info.prompts),
            "excludedTools": [{"name": e.name, "reason": e.reason} for e in self.info.excluded_tools],
            "fileCount": len(self.files),
            "totalBytes": sum(f.size for f in self.files),
            "manifestHash": self.manifest_hash,
            "digest": self.files.digest(),
        }

    def to_dict(self, *, include_content: bool = True) -> dict[str, Any]:
        return {
            "files": [f.to_dict(include_content=include_content) for f in self.files],
            "manifest": manifest_to_dict(self.manifest),
            "lint": self.lint.to_dict(),
            "summary": self.summary(),
        }


class GenerationError(Exception):
    """The manifest is invalid; ``validation`` carries schema errors and lint issues."""

    def __init__(self, validation: Validation) -> None:
        count = len(validation.schema_errors) or validation.lint.to_dict()["errors"]
        super().__init__(f"Manifest has {count} error(s); nothing was generated.")
        self.validation = validation


def generate(
    source: Manifest | dict[str, Any] | str | Path, options: GenerateOptions | None = None
) -> GenerationResult:
    validation = validate(source)
    if not validation.valid or validation.manifest is None:
        raise GenerationError(validation)
    manifest = validation.manifest
    target = get_target(manifest.runtime.language)
    info = ProjectInfo(manifest, options)
    files = target.generate(info)
    return GenerationResult(manifest, validation.lint, files, info)
