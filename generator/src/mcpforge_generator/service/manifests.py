"""Turn request manifests (objects or YAML/JSON text) into dicts without ever touching the filesystem.

The library's ``load_manifest`` reads a file when handed a string that looks like a path, so the
service parses text itself and only ever passes dicts on.
"""

from __future__ import annotations

import json
from typing import Any

import yaml

from ..codegen.pipeline import SchemaError, Validation, validate
from ..manifest.lint import LintReport
from .errors import ApiError


class _NoAliasLoader(yaml.SafeLoader):
    """Aliases let a few hundred bytes expand into gigabytes once the document is traversed."""

    def compose_node(self, parent: Any, index: Any) -> Any:
        if self.check_event(yaml.AliasEvent):
            event = self.peek_event()
            raise yaml.composer.ComposerError(
                None, None, "YAML aliases (*name) are not allowed in manifests", event.start_mark
            )
        return super().compose_node(parent, index)


def parse_text(text: str) -> dict[str, Any]:
    stripped = text.strip()
    if not stripped:
        raise ValueError("Manifest is empty.")
    try:
        data = json.loads(stripped) if stripped.startswith("{") else yaml.load(stripped, Loader=_NoAliasLoader)  # noqa: S506 - SafeLoader subclass
    except json.JSONDecodeError as exc:
        raise ValueError(f"Manifest is not valid JSON: {exc}") from None
    except yaml.YAMLError as exc:
        raise ValueError(f"Manifest is not valid YAML: {exc}") from None
    if not isinstance(data, dict):
        raise ValueError("Manifest must be a JSON/YAML object.")
    return data


def as_dict(manifest: dict[str, Any] | str) -> dict[str, Any]:
    if isinstance(manifest, dict):
        return manifest
    try:
        return parse_text(manifest)
    except ValueError as exc:
        raise ApiError(422, "invalid_manifest", str(exc), errors=[{"path": "$", "message": str(exc)}]) from None


def validation_for(manifest: dict[str, Any] | str) -> Validation:
    if isinstance(manifest, str):
        try:
            manifest = parse_text(manifest)
        except ValueError as exc:
            return Validation(None, LintReport(), [SchemaError("$", str(exc))])
    return validate(manifest)


def invalid_manifest(validation: Validation) -> ApiError:
    """422 with schema errors and lint errors as ``errors`` and the full lint report alongside."""
    errors: list[dict[str, Any]] = [e.to_dict() for e in validation.schema_errors]
    errors += [
        {"path": i.path, "message": i.message, "code": i.code} for i in validation.lint.issues if i.severity == "error"
    ]
    count = len(errors)
    first = errors[0] if errors else {"path": "$", "message": "invalid manifest"}
    detail = f"Manifest has {count} error(s); first: {first['path']}: {first['message']}"
    return ApiError(422, "invalid_manifest", detail, errors=errors, extra={"lint": validation.lint.to_dict()})


def require_parsed(manifest: dict[str, Any] | str) -> Validation:
    """Schema-valid manifest (lint errors allowed): for env listings and client configs."""
    validation = validation_for(manifest)
    if validation.manifest is None:
        raise invalid_manifest(validation)
    return validation
