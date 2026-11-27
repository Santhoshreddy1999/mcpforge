"""Project templates: ready-made manifests under ``templates/<id>/``.

Each template directory holds ``manifest.yaml`` (a complete, valid manifest), ``template.yaml``
(catalog metadata) and an optional ``README.md``. The catalog directory is taken from
``MCPFORGE_TEMPLATES_DIR``, falling back to the monorepo checkout.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass
from functools import cached_property
from pathlib import Path
from typing import Any

import yaml

from .manifest.io import load_manifest, manifest_to_dict
from .manifest.models import SLUG_PATTERN, Manifest
from .manifest.normalize import normalize

_DIFFICULTIES = ("starter", "intermediate", "advanced")


class TemplateNotFoundError(LookupError):
    pass


@dataclass(frozen=True)
class Template:
    id: str
    directory: Path
    meta: dict[str, Any]

    @cached_property
    def manifest_text(self) -> str:
        return (self.directory / "manifest.yaml").read_text(encoding="utf-8")

    @cached_property
    def manifest(self) -> Manifest:
        return normalize(load_manifest(self.directory / "manifest.yaml"))

    @cached_property
    def readme(self) -> str:
        path = self.directory / "README.md"
        return path.read_text(encoding="utf-8") if path.is_file() else ""

    def summary(self) -> dict[str, Any]:
        m = self.manifest
        return {
            "id": self.id,
            "name": self.meta.get("name") or m.metadata.display_name,
            "description": self.meta.get("description") or m.metadata.description,
            "category": self.meta.get("category", "general"),
            "language": m.runtime.language,
            "tags": list(self.meta.get("tags") or m.metadata.tags),
            "toolCount": len(m.tools),
            "resourceCount": len(m.resources),
            "promptCount": len(m.prompts),
            "integrations": sorted({i.type for i in m.integrations}),
            "difficulty": self.meta.get("difficulty", "starter"),
        }

    def detail(self) -> dict[str, Any]:
        return {**self.summary(), "manifest": manifest_to_dict(self.manifest), "readme": self.readme}

    def renamed(self, name: str, display_name: str | None = None) -> str:
        """The template manifest text with a new ``metadata.name`` (comments preserved)."""
        if not re.fullmatch(SLUG_PATTERN, name):
            raise ValueError(f"{name!r} is not a valid project name (lowercase letters, digits and dashes).")
        text, count = re.subn(
            r"(?m)^(metadata:\n(?:[ \t]+.*\n)*?[ \t]+name:[ \t]*)\S+", rf"\g<1>{name}", self.manifest_text
        )
        if count != 1:
            data = yaml.safe_load(self.manifest_text)
            data["metadata"]["name"] = name
            text = yaml.safe_dump(data, sort_keys=False, allow_unicode=True)
        if display_name:
            text = re.sub(
                r"(?m)^([ \t]+displayName:[ \t]*).*$",
                lambda m: m.group(1) + yaml.safe_dump(display_name).split("\n")[0],
                text,
                count=1,
            )
        return text


class TemplateCatalog:
    def __init__(self, directory: str | Path) -> None:
        self.directory = Path(directory)

    @classmethod
    def default(cls) -> TemplateCatalog:
        configured = os.environ.get("MCPFORGE_TEMPLATES_DIR")
        if configured:
            return cls(configured)
        here = Path(__file__).resolve()
        for candidate in (here.parent / "_templates", *(p / "templates" for p in here.parents)):
            if candidate.is_dir() and any(candidate.glob("*/manifest.yaml")):
                return cls(candidate)
        return cls(here.parent / "_templates")

    def all(self) -> list[Template]:
        if not self.directory.is_dir():
            return []
        items = [self._load(d) for d in sorted(self.directory.iterdir()) if (d / "manifest.yaml").is_file()]
        return sorted(items, key=lambda t: (int(t.meta.get("order", 1000)), t.id))

    def get(self, template_id: str) -> Template:
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,63}", template_id):
            raise TemplateNotFoundError(f"Unknown template {template_id!r}.")
        directory = self.directory / template_id
        if not (directory / "manifest.yaml").is_file():
            available = ", ".join(t.id for t in self.all()) or "none"
            raise TemplateNotFoundError(f"Unknown template {template_id!r}. Available: {available}.")
        return self._load(directory)

    @staticmethod
    def _load(directory: Path) -> Template:
        meta_path = directory / "template.yaml"
        meta = yaml.safe_load(meta_path.read_text(encoding="utf-8")) if meta_path.is_file() else {}
        if not isinstance(meta, dict):
            meta = {}
        if meta.get("difficulty") not in _DIFFICULTIES:
            meta["difficulty"] = "starter"
        return Template(directory.name, directory, meta)
