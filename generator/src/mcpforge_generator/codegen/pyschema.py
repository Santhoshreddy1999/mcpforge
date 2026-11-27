"""Translate manifest schemas into Python annotations and Pydantic models.

Generated tools declare their inputs as typed function parameters so the MCP SDK derives
the published JSON Schema and validates arguments before a handler runs. Outputs become
Pydantic models (or typed lists/scalars) that the SDK publishes as ``outputSchema``.
"""

from __future__ import annotations

import keyword
import re
from dataclasses import dataclass, field
from typing import Any, Literal

from pydantic import BaseModel

from ..manifest.models import SchemaNode
from ..manifest.naming import pascal

Mode = Literal["input", "output"]

_SHADOWED = set(dir(BaseModel)) | set(keyword.kwlist) | set(keyword.softkwlist)
_INPUT_FORMATS = {
    "date": ("datetime", "datetime.date", "datetime.date.fromisoformat"),
    "date-time": ("datetime", "datetime.datetime", "datetime.datetime.fromisoformat"),
    "time": ("datetime", "datetime.time", "datetime.time.fromisoformat"),
    "uuid": ("uuid", "uuid.UUID", "uuid.UUID"),
}
# Pydantic validates `pattern` with a Rust engine that has no look-around or backreferences.
_PY_RE_ONLY = re.compile(r"\(\?<?[=!]|\\[1-9]|\(\?P=")


def needs_python_regex(pattern: str) -> bool:
    return bool(_PY_RE_ONLY.search(pattern))


def py_literal(value: Any) -> str:
    """Render a JSON-compatible value as Python source."""
    if isinstance(value, bool) or value is None:
        return repr(value)
    if isinstance(value, float) and value.is_integer() and abs(value) < 2**53:
        return repr(value)
    if isinstance(value, (int, float, str)):
        return repr(value)
    if isinstance(value, list):
        return "[" + ", ".join(py_literal(v) for v in value) + "]"
    if isinstance(value, dict):
        return "{" + ", ".join(f"{py_literal(str(k))}: {py_literal(v)}" for k, v in value.items()) + "}"
    raise TypeError(f"Unsupported literal value: {value!r}")


def _num(value: float) -> str:
    return str(int(value)) if float(value).is_integer() else repr(float(value))


@dataclass
class PyModule:
    """Imports and helper classes collected while emitting one generated module."""

    stdlib: set[str] = field(default_factory=set)
    typing: set[str] = field(default_factory=set)
    pydantic: set[str] = field(default_factory=set)
    validators: set[str] = field(default_factory=set)
    classes: list[str] = field(default_factory=list)
    class_names: set[str] = field(default_factory=set)

    def unique_class_name(self, base: str) -> str:
        name = base or "Model"
        n = 2
        while name in self.class_names:
            name = f"{base}{n}"
            n += 1
        self.class_names.add(name)
        return name

    def imports(self, validators_module: str = "..validators") -> list[str]:
        lines = [f"import {m}" for m in sorted(self.stdlib)]
        third: list[str] = []
        if self.typing:
            third.append(f"from typing import {', '.join(sorted(self.typing))}")
        if self.pydantic:
            third.append(f"from pydantic import {', '.join(sorted(self.pydantic))}")
        if lines and third:
            lines.append("")
        lines += third
        if self.validators:
            lines += ["", f"from {validators_module} import {', '.join(sorted(self.validators))}"]
        return lines


@dataclass
class FieldSource:
    """A rendered field: Python name, annotation, Field(...) arguments and default source."""

    name: str
    alias: str | None
    annotation: str
    field_args: list[str]
    default: str | None
    required: bool


class PyTypes:
    def __init__(self, module: PyModule, mode: Mode) -> None:
        self.module = module
        self.mode = mode

    # -- annotations ---------------------------------------------------------------------

    def annotation(self, node: SchemaNode, hint: str) -> str:
        """Bare type of ``node``; constraints of nested items are folded in via ``Annotated``."""
        t = node.type
        if node.enum is not None and t in ("string", "integer", "number"):
            self.module.typing.add("Literal")
            return f"Literal[{', '.join(py_literal(v) for v in node.enum)}]"
        if t == "string":
            if self.mode == "input" and node.format in _INPUT_FORMATS:
                module, type_name, _ = _INPUT_FORMATS[node.format]
                self.module.stdlib.add(module)
                return type_name
            return "str"
        if t == "integer":
            return "int"
        if t == "number":
            return "float"
        if t == "boolean":
            return "bool"
        if t == "array":
            if node.items is None:
                self.module.typing.add("Any")
                return "list[Any]"
            return f"list[{self.constrained(node.items, hint + 'Item')}]"
        if node.properties:
            return self.model(hint, node)
        self.module.typing.add("Any")
        return "dict[str, Any]"

    def constrained(self, node: SchemaNode, hint: str) -> str:
        """Type with its own constraints attached, for list items."""
        base = self.annotation(node, hint)
        validators = self.validators(node)
        args = self.constraint_args(node, include_docs=False)
        if not validators and not args:
            return base
        self.module.typing.add("Annotated")
        parts = [base, *validators]
        if args:
            self.module.pydantic.add("Field")
            parts.append(f"Field({', '.join(args)})")
        return f"Annotated[{', '.join(parts)}]"

    def validators(self, node: SchemaNode) -> list[str]:
        out: list[str] = []
        if node.type == "array" and node.unique_items:
            self.module.pydantic.add("AfterValidator")
            self.module.validators.add("unique_items")
            out.append("AfterValidator(unique_items)")
        if node.type == "string" and node.pattern and node.enum is None and needs_python_regex(node.pattern):
            self.module.pydantic.add("AfterValidator")
            self.module.validators.add("matches")
            out.append(f"AfterValidator(matches({node.pattern!r}))")
        return out

    def constraint_args(self, node: SchemaNode, *, include_docs: bool) -> list[str]:
        args: list[str] = []
        if include_docs:
            if node.title:
                args.append(f"title={node.title!r}")
            if node.description:
                args.append(f"description={node.description!r}")
            if node.examples:
                args.append(f"examples={py_literal(node.examples)}")
        if node.type == "string" and node.enum is None:
            if self.mode == "input" and node.format not in _INPUT_FORMATS:
                # Clients often send identifiers such as ISBNs or phone numbers as JSON numbers.
                args.append("coerce_numbers_to_str=True")
            if node.min_length is not None:
                args.append(f"min_length={node.min_length}")
            if node.max_length is not None:
                args.append(f"max_length={node.max_length}")
            if node.pattern and not needs_python_regex(node.pattern):
                args.append(f"pattern={node.pattern!r}")
        if node.type in ("integer", "number") and node.enum is None:
            for attr, kw in (
                ("minimum", "ge"),
                ("maximum", "le"),
                ("exclusive_minimum", "gt"),
                ("exclusive_maximum", "lt"),
                ("multiple_of", "multiple_of"),
            ):
                v = getattr(node, attr)
                if v is not None:
                    args.append(f"{kw}={_num(v)}")
        if node.type == "array":
            if node.min_items is not None:
                args.append(f"min_length={node.min_items}")
            if node.max_items is not None:
                args.append(f"max_length={node.max_items}")
        extra: dict[str, Any] = {}
        if node.type == "string" and node.format and (self.mode == "output" or node.format not in _INPUT_FORMATS):
            extra["format"] = node.format
        if node.type == "string" and node.pattern and needs_python_regex(node.pattern):
            extra["pattern"] = node.pattern
        if node.type == "array" and node.unique_items:
            extra["uniqueItems"] = True
        if extra:
            args.append(f"json_schema_extra={py_literal(extra)}")
        return args

    # -- defaults --------------------------------------------------------------------------

    def default_source(self, node: SchemaNode, value: Any) -> str:
        if self.mode == "input" and node.type == "string" and node.format in _INPUT_FORMATS and isinstance(value, str):
            module, _, ctor = _INPUT_FORMATS[node.format]
            self.module.stdlib.add(module)
            return f"{ctor}({value!r})"
        return py_literal(value)

    # -- fields and models -----------------------------------------------------------------

    def field(
        self, name: str, node: SchemaNode, *, required: bool, hint: str, taken: set[str], allow_alias: bool = True
    ) -> FieldSource:
        py_name, alias = name, None
        # Pydantic treats leading-underscore names as private attributes, so "_id" needs an alias too.
        plain = name.isidentifier() and not name.startswith("_")
        if allow_alias and (not plain or name in _SHADOWED or name.startswith("model_")):
            base = re.sub(r"\W", "_", name).strip("_") or "field"
            if base[0].isdigit():
                base = f"f_{base}"
            py_name = f"{base}_" if base in _SHADOWED or base.startswith("model_") else base
            while py_name in taken:
                py_name += "_"
            alias = name
        taken.add(py_name)
        annotation = self.annotation(node, hint)
        validators = self.validators(node)
        if validators:
            self.module.typing.add("Annotated")
            annotation = f"Annotated[{', '.join([annotation, *validators])}]"
        args = self.constraint_args(node, include_docs=True)
        default: str | None = None
        is_required = required and not node.has_default
        if node.has_default:
            default = self.default_source(node, node.default)
        elif not is_required:
            annotation = f"{annotation} | None"
            default = "None"
        return FieldSource(py_name, alias, annotation, args, default, is_required)

    def model(self, hint: str, node: SchemaNode) -> str:
        name = self.module.unique_class_name(pascal(hint) or "Model")
        self.module.pydantic.update({"BaseModel", "ConfigDict"})
        props = node.properties or {}
        required = set(node.required or [])
        taken = set(props)
        fields = [
            self.field(p, child, required=p in required, hint=f"{hint}_{p}", taken=taken) for p, child in props.items()
        ]
        if self.mode == "input":
            extra = "forbid" if node.additional_properties is False else "allow"
        else:
            # Outputs act as a filter: undeclared fields (e.g. extra columns) are dropped unless allowed explicitly.
            extra = "allow" if node.additional_properties not in (None, False) else "ignore"
        config = [f'extra="{extra}"']
        if any(f.alias for f in fields):
            config += ["validate_by_name=True", "validate_by_alias=True", "serialize_by_alias=True"]
        lines = [f"class {name}(BaseModel):"]
        if node.description:
            lines.append(f"    {_docstring(node.description)}")
            lines.append("")
        lines.append(f"    model_config = ConfigDict({', '.join(config)})")
        if fields:
            lines.append("")
        for f in fields:
            args = list(f.field_args)
            if f.alias:
                args.insert(0, f"alias={f.alias!r}")
            if f.default is not None:
                args.insert(0, f"default={f.default}")
            if args:
                self.module.pydantic.add("Field")
                lines.append(f"    {f.name}: {f.annotation} = Field({', '.join(args)})")
            else:
                lines.append(f"    {f.name}: {f.annotation}")
        self.module.classes.append("\n".join(lines))
        return name

    def parameter(self, name: str, node: SchemaNode, *, required: bool, hint: str) -> FieldSource:
        """A top-level tool argument rendered as ``name: Annotated[T, Field(...)] = default``.

        Argument names are published verbatim; the SDK aliases names that collide with
        Pydantic internals on its own, so no alias is applied here.
        """
        return self.field(name, node, required=required, hint=hint, taken=set(), allow_alias=False)


def render_parameter(f: FieldSource, module: PyModule) -> str:
    ann = f.annotation
    if f.field_args:
        module.typing.add("Annotated")
        module.pydantic.add("Field")
        ann = f"Annotated[{f.annotation}, Field({', '.join(f.field_args)})]"
    return f"{f.name}: {ann}" + (f" = {f.default}" if f.default is not None else "")


def _docstring(text: str) -> str:
    cleaned = " ".join(text.split()).replace("\\", "\\\\").replace('"""', '\\"\\"\\"')
    if cleaned.endswith('"'):
        cleaned += " "
    return f'"""{cleaned}"""'


def docstring(text: str) -> str:
    return _docstring(text)
