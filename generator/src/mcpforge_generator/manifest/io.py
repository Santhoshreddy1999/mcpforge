from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import yaml

from .models import API_VERSION, Manifest


def parse_manifest_text(text: str) -> dict[str, Any]:
    text = text.strip()
    if not text:
        raise ValueError("Manifest is empty.")
    data = json.loads(text) if text.startswith("{") else yaml.safe_load(text)
    if not isinstance(data, dict):
        raise ValueError("Manifest must be a JSON/YAML object.")
    return data


def load_manifest(source: str | Path | dict[str, Any]) -> Manifest:
    if isinstance(source, dict):
        data = source
    elif isinstance(source, Path) or (
        isinstance(source, str) and "\n" not in source and source.endswith((".json", ".yaml", ".yml"))
    ):
        data = parse_manifest_text(Path(source).read_text(encoding="utf-8"))
    else:
        data = parse_manifest_text(str(source))
    return Manifest.model_validate(data)


def manifest_to_dict(manifest: Manifest) -> dict[str, Any]:
    return manifest.model_dump(mode="json", by_alias=True, exclude_none=True)


def dump_manifest(manifest: Manifest, fmt: str = "json") -> str:
    data = manifest_to_dict(manifest)
    if fmt == "yaml":
        return yaml.safe_dump(data, sort_keys=False, allow_unicode=True)
    return json.dumps(data, indent=2, ensure_ascii=False) + "\n"


def manifest_json_schema() -> dict[str, Any]:
    schema = Manifest.model_json_schema(by_alias=True, mode="validation")
    return {
        "$schema": "https://json-schema.org/draft/2020-12/schema",
        "$id": "https://mcpforge.dev/schemas/manifest-v1.json",
        "title": f"MCPForge manifest ({API_VERSION})",
        **schema,
    }
