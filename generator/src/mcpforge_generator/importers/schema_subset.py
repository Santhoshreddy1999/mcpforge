"""Convert arbitrary JSON Schema / OpenAPI schema objects into the manifest's schema subset.

The manifest supports a deliberately small JSON Schema subset (see ``SchemaNode``). Anything
outside it is simplified conservatively and reported, never silently dropped in a way that
would make a server accept inputs its upstream rejects.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from typing import Any

_FORMATS = {"date", "date-time", "time", "email", "uri", "uuid"}
_FORMAT_ALIASES = {"datetime": "date-time", "url": "uri", "idn-email": "email", "iri": "uri"}
_SIMPLE = ("string", "integer", "number", "boolean")
MAX_DEPTH = 8


class SchemaConverter:
    """Stateful converter: resolves local ``$ref`` pointers and collects warnings."""

    def __init__(self, document: dict[str, Any] | None = None, *, openapi_30: bool = False) -> None:
        self.document = document or {}
        self.openapi_30 = openapi_30
        self.warnings: list[str] = []

    # -- references --------------------------------------------------------------------------

    def resolve(self, schema: Any, seen: tuple[str, ...] = ()) -> tuple[Any, tuple[str, ...]]:
        while isinstance(schema, dict) and "$ref" in schema:
            ref = schema["$ref"]
            if not isinstance(ref, str) or not ref.startswith("#/"):
                self.warn(f"External reference {ref!r} is not supported; treated as a free-form value.")
                return {}, seen
            if ref in seen:
                return {"type": "object", "x-cycle": ref}, seen
            target: Any = self.document
            for part in ref[2:].split("/"):
                part = part.replace("~1", "/").replace("~0", "~")
                if not isinstance(target, dict) or part not in target:
                    self.warn(f"Unresolvable reference {ref!r}; treated as a free-form value.")
                    return {}, seen
                target = target[part]
            seen = (*seen, ref)
            schema = target
        return schema, seen

    def warn(self, message: str) -> None:
        if message not in self.warnings:
            self.warnings.append(message)

    # -- conversion --------------------------------------------------------------------------

    def convert(
        self, schema: Any, *, direction: str = "input", depth: int = 0, seen: tuple[str, ...] = ()
    ) -> dict[str, Any]:
        """Return a manifest SchemaNode dict for ``schema``. ``direction`` is input or output."""
        schema, seen = self.resolve(schema, seen)
        if not isinstance(schema, dict) or not schema or "x-cycle" in schema or depth > MAX_DEPTH:
            return {"type": "object", "additionalProperties": True} if depth <= MAX_DEPTH else {"type": "object"}
        schema = self._merge_all_of(schema, direction, seen)
        alternatives = schema.get("oneOf") or schema.get("anyOf")
        if alternatives and not schema.get("type"):
            return self._collapse_union(alternatives, schema, direction=direction, depth=depth, seen=seen)

        json_type, _ = self.type_of(schema)
        out: dict[str, Any] = {"type": json_type}
        if isinstance(schema.get("title"), str):
            out["title"] = schema["title"][:200]
        if isinstance(schema.get("description"), str) and schema["description"].strip():
            out["description"] = _clean_text(schema["description"], 2000)
        if json_type == "string":
            self._string_keywords(schema, out)
        elif json_type in ("integer", "number"):
            self._numeric_keywords(schema, out)
        elif json_type == "array":
            items = schema.get("items")
            out["items"] = (
                self.convert(items, direction=direction, depth=depth + 1, seen=seen) if items else {"type": "string"}
            )
            for src, dst in (("minItems", "minItems"), ("maxItems", "maxItems")):
                if isinstance(schema.get(src), int) and schema[src] >= 0:
                    out[dst] = schema[src]
            if schema.get("uniqueItems") is True:
                out["uniqueItems"] = True
        elif json_type == "object":
            self._object_keywords(schema, out, direction=direction, depth=depth, seen=seen)
        enum = schema.get("enum")
        if isinstance(enum, list) and json_type in _SIMPLE:
            values = [v for v in enum if isinstance(v, (str, int, float)) and not isinstance(v, bool)]
            if values:
                out["enum"] = list(dict.fromkeys(values))
        if "default" in schema and _matches(json_type, schema["default"]):
            out["default"] = schema["default"]
        example = schema.get(
            "example", (schema.get("examples") or [None])[0] if isinstance(schema.get("examples"), list) else None
        )
        if example is not None and _matches(json_type, example):
            out["examples"] = [example]
        return out

    def type_of(self, schema: dict[str, Any]) -> tuple[str, bool]:
        """(json type, nullable)."""
        raw = schema.get("type")
        nullable = bool(schema.get("nullable"))
        if isinstance(raw, list):
            types = [t for t in raw if t != "null"]
            nullable = nullable or "null" in raw
            raw = types[0] if len(types) == 1 else ("number" if set(types) <= {"integer", "number"} else None)
            if raw is None and types:
                self.warn("Multi-type schemas are simplified to string.")
                raw = "string"
        if raw in (*_SIMPLE, "array", "object"):
            return str(raw), nullable
        if "properties" in schema or "additionalProperties" in schema:
            return "object", nullable
        if "items" in schema:
            return "array", nullable
        if "enum" in schema and schema["enum"]:
            first = next((v for v in schema["enum"] if v is not None), "")
            return (
                "integer"
                if isinstance(first, int) and not isinstance(first, bool)
                else "number"
                if isinstance(first, float)
                else "boolean"
                if isinstance(first, bool)
                else "string"
            ), nullable
        if raw is None and not schema:
            return "object", nullable
        return "string", nullable

    def is_nullable(self, schema: Any) -> bool:
        schema, _ = self.resolve(schema)
        if not isinstance(schema, dict):
            return False
        if self.type_of(schema)[1]:
            return True
        alternatives = schema.get("oneOf") or schema.get("anyOf") or []
        return any(isinstance(a, dict) and a.get("type") == "null" for a in alternatives)

    # -- helpers ------------------------------------------------------------------------------

    def _merge_all_of(self, schema: dict[str, Any], direction: str, seen: tuple[str, ...]) -> dict[str, Any]:
        parts = schema.get("allOf")
        if not isinstance(parts, list) or not parts:
            return schema
        merged: dict[str, Any] = {k: v for k, v in schema.items() if k != "allOf"}
        properties: dict[str, Any] = dict(merged.get("properties") or {})
        required: list[str] = list(merged.get("required") or [])
        for part in parts:
            resolved, _ = self.resolve(part, seen)
            if not isinstance(resolved, dict):
                continue
            resolved = self._merge_all_of(resolved, direction, seen)
            properties.update(resolved.get("properties") or {})
            required += [r for r in resolved.get("required") or [] if r not in required]
            for key in ("type", "description", "title", "format", "enum", "items"):
                if key in resolved and key not in merged:
                    merged[key] = resolved[key]
        if properties:
            merged["properties"] = properties
            merged.setdefault("type", "object")
        if required:
            merged["required"] = required
        return merged

    def _collapse_union(
        self, alternatives: list[Any], schema: dict[str, Any], *, direction: str, depth: int, seen: tuple[str, ...]
    ) -> dict[str, Any]:
        resolved = [self.resolve(a, seen)[0] for a in alternatives]
        concrete = [a for a in resolved if isinstance(a, dict) and a.get("type") != "null"]
        if len(concrete) == 1:
            merged = {**concrete[0], **{k: v for k, v in schema.items() if k in ("description", "title")}}
            return self.convert(merged, direction=direction, depth=depth, seen=seen)
        types = {self.type_of(a)[0] for a in concrete}
        if types == {"object"}:
            properties: dict[str, Any] = {}
            for alt in concrete:
                properties.update(alt.get("properties") or {})
            self.warn("oneOf/anyOf object variants were merged into one object with optional properties.")
            return self.convert(
                {"type": "object", "properties": properties, "description": schema.get("description")},
                direction=direction,
                depth=depth,
                seen=seen,
            )
        if len(types) == 1 and types <= set(_SIMPLE):
            return self.convert(
                {**concrete[0], "description": schema.get("description")}, direction=direction, depth=depth, seen=seen
            )
        self.warn("A oneOf/anyOf with different types was simplified to a free-form value.")
        node: dict[str, Any] = {"type": "object", "additionalProperties": True}
        if isinstance(schema.get("description"), str):
            node["description"] = _clean_text(schema["description"], 2000)
        return node

    def _string_keywords(self, schema: dict[str, Any], out: dict[str, Any]) -> None:
        fmt = schema.get("format")
        if isinstance(fmt, str):
            fmt = _FORMAT_ALIASES.get(fmt, fmt)
            if fmt in _FORMATS:
                out["format"] = fmt
        for key in ("minLength", "maxLength"):
            if isinstance(schema.get(key), int) and schema[key] >= 0:
                out[key] = schema[key]
        pattern = schema.get("pattern")
        if isinstance(pattern, str) and len(pattern) <= 500:
            try:
                re.compile(pattern)
                out["pattern"] = pattern
            except re.error:
                self.warn(f"Pattern {pattern!r} is not a portable regular expression and was dropped.")

    def _numeric_keywords(self, schema: dict[str, Any], out: dict[str, Any]) -> None:
        minimum, maximum = schema.get("minimum"), schema.get("maximum")
        ex_min, ex_max = schema.get("exclusiveMinimum"), schema.get("exclusiveMaximum")
        if isinstance(ex_min, bool):
            if ex_min and _num(minimum):
                out["exclusiveMinimum"], minimum = minimum, None
            ex_min = None
        if isinstance(ex_max, bool):
            if ex_max and _num(maximum):
                out["exclusiveMaximum"], maximum = maximum, None
            ex_max = None
        if _num(minimum):
            out["minimum"] = minimum
        if _num(maximum):
            out["maximum"] = maximum
        if _num(ex_min):
            out["exclusiveMinimum"] = ex_min
        if _num(ex_max):
            out["exclusiveMaximum"] = ex_max
        if _num(schema.get("multipleOf")) and schema["multipleOf"] > 0:
            out["multipleOf"] = schema["multipleOf"]

    def _object_keywords(
        self, schema: dict[str, Any], out: dict[str, Any], *, direction: str, depth: int, seen: tuple[str, ...]
    ) -> None:
        props = schema.get("properties")
        if not isinstance(props, dict) or not props:
            out["additionalProperties"] = True
            return
        properties: dict[str, Any] = {}
        required = set(schema.get("required") or [])
        names = property_namer()
        for raw_name, raw_schema in props.items():
            resolved, _ = self.resolve(raw_schema, seen)
            if isinstance(resolved, dict):
                if direction == "input" and resolved.get("readOnly"):
                    continue
                if direction == "output" and resolved.get("writeOnly"):
                    continue
            name = names(str(raw_name), top_level=False)
            if name != raw_name:
                self.warn(f"Property {raw_name!r} cannot be represented exactly and is exposed as {name!r}.")
            properties[name] = self.convert(raw_schema, direction=direction, depth=depth + 1, seen=seen)
        out["properties"] = properties
        req = [names.mapping.get(r, r) for r in schema.get("required") or [] if r in props and r in required]
        req = [r for r in req if r in properties]
        if req:
            out["required"] = req
        if schema.get("additionalProperties") is False:
            out["additionalProperties"] = False


_PROPERTY = re.compile(r"^[a-zA-Z_][a-zA-Z0-9_]{0,63}$")
_RESERVED_TOP = {
    "False",
    "None",
    "True",
    "and",
    "as",
    "assert",
    "async",
    "await",
    "break",
    "class",
    "continue",
    "def",
    "del",
    "elif",
    "else",
    "except",
    "finally",
    "for",
    "from",
    "global",
    "if",
    "import",
    "in",
    "is",
    "lambda",
    "nonlocal",
    "not",
    "or",
    "pass",
    "raise",
    "return",
    "try",
    "while",
    "with",
    "yield",
    "ctx",
}


class _Namer:
    def __init__(self) -> None:
        self.used: set[str] = set()
        self.mapping: dict[str, str] = {}

    def __call__(self, raw: str, *, top_level: bool = True) -> str:
        if _PROPERTY.match(raw):
            name = raw
        else:
            spaced = re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", raw)
            name = re.sub(r"[^A-Za-z0-9]+", "_", spaced).strip("_").lower() or "value"
        if name[0].isdigit():
            name = f"p_{name}"
        name = name[:64]
        if top_level and name in _RESERVED_TOP:
            name = f"{name}_"
        base, i = name, 2
        while name in self.used or not _PROPERTY.match(name):
            name = f"{base[:60]}_{i}"
            i += 1
        self.used.add(name)
        self.mapping[raw] = name
        return name


def property_namer() -> _Namer:
    return _Namer()


def snake_case(value: str, *, max_length: int = 64) -> str:
    text = re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", value)
    text = re.sub(r"([A-Z]+)([A-Z][a-z])", r"\1_\2", text)
    text = re.sub(r"[^A-Za-z0-9]+", "_", text).strip("_").lower()
    if not text or not text[0].isalpha():
        text = f"op_{text}" if text else "op"
    return text[:max_length].rstrip("_")


def _num(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _matches(json_type: str, value: Any) -> bool:
    checks: dict[str, Callable[[Any], bool]] = {
        "string": lambda v: isinstance(v, str),
        "integer": lambda v: isinstance(v, int) and not isinstance(v, bool),
        "number": _num,
        "boolean": lambda v: isinstance(v, bool),
        "array": lambda v: isinstance(v, list),
        "object": lambda v: isinstance(v, dict),
    }
    return checks[json_type](value)


def _clean_text(text: str, limit: int) -> str:
    text = re.sub(r"\s+\n", "\n", text.strip())
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"
