"""Jinja2 environment shared by all code generation targets."""

from __future__ import annotations

import json
from functools import cache
from typing import Any

import yaml
from jinja2 import Environment, PackageLoader, StrictUndefined

from ..manifest.naming import camel, kebab, pascal, snake
from .pyschema import docstring, py_literal


def _json(value: Any, indent: int | None = 2) -> str:
    return json.dumps(value, indent=indent, ensure_ascii=False)


def _yaml(value: Any) -> str:
    return yaml.safe_dump(value, sort_keys=False, allow_unicode=True, width=120).rstrip("\n")


def _ts_string(value: str) -> str:
    return json.dumps(value, ensure_ascii=False)


def _shell_quote(value: str) -> str:
    import shlex

    return shlex.quote(value)


def _toml_string(value: str) -> str:
    return json.dumps(value, ensure_ascii=False)


def _markdown_cell(value: Any) -> str:
    return " ".join(str(value if value is not None else "").split()).replace("|", "\\|")


@cache
def environment(package_path: str) -> Environment:
    env = Environment(
        loader=PackageLoader("mcpforge_generator", package_path),
        undefined=StrictUndefined,
        keep_trailing_newline=True,
        trim_blocks=True,
        lstrip_blocks=True,
        autoescape=False,  # noqa: S701 - renders source code and config, never HTML
    )
    env.filters.update(
        json=_json,
        yaml=_yaml,
        py=py_literal,
        pydoc=docstring,
        ts=_ts_string,
        toml=_toml_string,
        shq=_shell_quote,
        md=_markdown_cell,
        snake=snake,
        camel=camel,
        pascal=pascal,
        kebab=kebab,
    )
    return env


def render(package_path: str, template: str, **context: Any) -> str:
    return environment(package_path).get_template(template).render(**context)
