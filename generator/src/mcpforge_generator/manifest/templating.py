"""Placeholder parsing shared by the linter and the code generators."""

from __future__ import annotations

import re
from collections.abc import Iterator, Mapping
from dataclasses import dataclass
from typing import Any

_NAME = r"\$?[A-Za-z_][A-Za-z0-9_]*"
STRUCTURED_PLACEHOLDER = re.compile(rf"\{{({_NAME})\}}")
# {? label:{label}} is kept only when every placeholder inside it has a non-empty value.
OPTIONAL_SEGMENT = re.compile(r"\{\?((?:[^{}]|\{" + _NAME + r"\})*)\}")
TEXT_PLACEHOLDER = re.compile(rf"\{{\{{\s*({_NAME})\s*\}}\}}")

# Values the runtime supplies itself; templates reference them like arguments ({$now}, :$principal).
BUILTIN_VALUES: dict[str, str] = {
    "$now": "the current time (UTC)",
    "$today": "the current date (UTC)",
    "$time": "the current time of day as HH:MM:SS text (UTC)",
    "$principal": "the subject of the authenticated caller (or 'anonymous'/'local')",
}
# Prompts render without a request principal.
PROMPT_BUILTINS = frozenset({"$now", "$today", "$time"})


def structured_refs(value: Any) -> set[str]:
    """Names referenced by ``{param}`` placeholders anywhere inside a JSON-like value."""
    found: set[str] = set()
    if isinstance(value, str):
        found.update(STRUCTURED_PLACEHOLDER.findall(value))
    elif isinstance(value, dict):
        for k, v in value.items():
            found |= structured_refs(k)
            found |= structured_refs(v)
    elif isinstance(value, list):
        for v in value:
            found |= structured_refs(v)
    return found


def expand_optional(template: str, values: Mapping[str, Any]) -> str:
    """Resolve optional segments for sample values; built-in values always count as present."""

    def segment(match: re.Match[str]) -> str:
        inner = match.group(1)
        names = STRUCTURED_PLACEHOLDER.findall(inner)
        return inner if all(n.startswith("$") or values.get(n) not in (None, "") for n in names) else ""

    return OPTIONAL_SEGMENT.sub(segment, template)


def required_refs(template: str) -> set[str]:
    """Placeholders outside optional segments, which rendering always needs."""
    return set(STRUCTURED_PLACEHOLDER.findall(OPTIONAL_SEGMENT.sub("", template)))


def optional_segments(value: Any) -> Iterator[str]:
    """The contents of every ``{? ...}`` segment inside a JSON-like value."""
    if isinstance(value, str):
        yield from OPTIONAL_SEGMENT.findall(value)
    elif isinstance(value, dict):
        for k, v in value.items():
            yield from optional_segments(k)
            yield from optional_segments(v)
    elif isinstance(value, list):
        for v in value:
            yield from optional_segments(v)


def text_refs(value: str | None) -> set[str]:
    return set(TEXT_PLACEHOLDER.findall(value or ""))


def handler_refs(handler: Any) -> set[str]:
    """Every argument or built-in value a handler's templates reference."""
    kind = getattr(handler, "type", None)
    if kind in ("code", "static", None):
        return set()
    if kind == "sql":
        return {p.name for p in sql_params(handler.statement)}
    if kind == "llm":
        return text_refs(handler.prompt) | text_refs(handler.system)
    return structured_refs(handler.model_dump(exclude={"type", "integration"}))


def builtin_refs(handler: Any) -> set[str]:
    return {ref for ref in handler_refs(handler) if ref.startswith("$")}


def whole_placeholder(value: str) -> str | None:
    """Return the argument name when ``value`` is exactly one placeholder (type-preserving)."""
    m = STRUCTURED_PLACEHOLDER.fullmatch(value)
    return m.group(1) if m else None


@dataclass(frozen=True)
class SqlParam:
    name: str
    start: int
    end: int


def sql_params(statement: str) -> list[SqlParam]:
    """Find ``:name`` parameters outside string literals, quoted identifiers and comments.

    ``::type`` casts (PostgreSQL) are not parameters.
    """
    params: list[SqlParam] = []
    i, n = 0, len(statement)
    while i < n:
        c = statement[i]
        if c in ("'", '"', "`"):
            quote = c
            i += 1
            while i < n:
                if statement[i] == quote:
                    if i + 1 < n and statement[i + 1] == quote:
                        i += 2
                        continue
                    break
                if statement[i] == "\\" and quote == "'":
                    i += 2
                    continue
                i += 1
            i += 1
            continue
        if c == "-" and statement.startswith("--", i):
            nl = statement.find("\n", i)
            i = n if nl == -1 else nl + 1
            continue
        if c == "/" and statement.startswith("/*", i):
            end = statement.find("*/", i + 2)
            i = n if end == -1 else end + 2
            continue
        if c == ":":
            if i + 1 < n and statement[i + 1] == ":":
                i += 2
                continue
            if i > 0 and statement[i - 1] == ":":
                i += 1
                continue
            m = re.match(_NAME, statement[i + 1 :])
            if m:
                params.append(SqlParam(m.group(0), i, i + 1 + m.end()))
                i += 1 + m.end()
                continue
        i += 1
    return params


def strip_sql_comments_and_literals(statement: str) -> str:
    """Replace literals/comments with spaces so keyword scans cannot be fooled by them."""
    out: list[str] = []
    i, n = 0, len(statement)
    while i < n:
        c = statement[i]
        if c in ("'", '"', "`"):
            quote = c
            j = i + 1
            while j < n:
                if statement[j] == quote:
                    if j + 1 < n and statement[j + 1] == quote:
                        j += 2
                        continue
                    break
                if statement[j] == "\\" and quote == "'":
                    j += 2
                    continue
                j += 1
            out.append(" " * (min(j + 1, n) - i))
            i = j + 1
            continue
        if statement.startswith("--", i):
            nl = statement.find("\n", i)
            end = n if nl == -1 else nl
            out.append(" " * (end - i))
            i = end
            continue
        if statement.startswith("/*", i):
            end = statement.find("*/", i + 2)
            end = n if end == -1 else end + 2
            out.append(" " * (end - i))
            i = end
            continue
        out.append(c)
        i += 1
    return "".join(out)


_DANGEROUS = re.compile(
    r"\b(INTO\s+OUTFILE|INTO\s+DUMPFILE|LOAD\s+DATA|LOAD_FILE\s*\(|PG_READ_FILE\s*\(|PG_READ_BINARY_FILE\s*\(|"
    r"PG_LS_DIR\s*\(|PG_SLEEP\s*\(|SLEEP\s*\(|BENCHMARK\s*\(|DBLINK\w*\s*\(|LO_IMPORT\s*\(|LO_EXPORT\s*\(|"
    r"PG_TERMINATE_BACKEND\s*\(|PG_CANCEL_BACKEND\s*\(|SET_CONFIG\s*\(|PG_RELOAD_CONF\s*\(|LOCK\s+TABLES?\b)",
    re.IGNORECASE,
)
_WRITE = re.compile(r"\b(INSERT|UPDATE|DELETE|MERGE)\b", re.IGNORECASE)
_READ_FIRST = ("SELECT", "WITH", "VALUES", "TABLE")
_WRITE_FIRST = ("INSERT", "UPDATE", "DELETE", "MERGE")


def classify_sql(statement: str) -> tuple[str, list[str]]:
    """Return ``(kind, problems)`` where kind is ``read``, ``write`` or ``forbidden``.

    Only single DML statements are accepted. DDL, privilege changes, session changes,
    procedural blocks and file/network/sleep functions are rejected outright; generated
    servers never execute arbitrary SQL.
    """
    cleaned = strip_sql_comments_and_literals(statement).strip()
    body = cleaned.rstrip().rstrip(";").strip()
    problems: list[str] = []
    if ";" in body:
        problems.append("Only a single SQL statement is allowed (found ';').")
    m = _DANGEROUS.search(body)
    if m:
        problems.append(f"Statement uses forbidden construct {' '.join(m.group(1).split()).upper()!r}.")
    first = (body.split(None, 1) or [""])[0].upper().rstrip("(")
    if first in _READ_FIRST:
        kind = "write" if first == "WITH" and _WRITE.search(body) else "read"
        if first == "SELECT" and re.search(r"\bINTO\b", body, re.IGNORECASE):
            problems.append("SELECT ... INTO is not allowed.")
    elif first in _WRITE_FIRST:
        kind = "write"
    else:
        problems.append(
            f"Unsupported statement type {first or '(empty)'!r}; only SELECT/WITH/INSERT/UPDATE/DELETE are allowed."
        )
        kind = "forbidden"
    if problems:
        kind = "forbidden"
    return kind, problems
