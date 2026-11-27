from __future__ import annotations

import keyword
import re

PY_RESERVED = set(keyword.kwlist) | set(keyword.softkwlist) | {"ctx", "self", "cls"}
TS_RESERVED = {
    "break",
    "case",
    "catch",
    "class",
    "const",
    "continue",
    "debugger",
    "default",
    "delete",
    "do",
    "else",
    "enum",
    "export",
    "extends",
    "false",
    "finally",
    "for",
    "function",
    "if",
    "import",
    "in",
    "instanceof",
    "new",
    "null",
    "return",
    "super",
    "switch",
    "this",
    "throw",
    "true",
    "try",
    "typeof",
    "var",
    "void",
    "while",
    "with",
    "as",
    "implements",
    "interface",
    "let",
    "package",
    "private",
    "protected",
    "public",
    "static",
    "yield",
    "await",
    "ctx",
    "args",
}


def words(name: str) -> list[str]:
    spaced = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", name)
    return [w for w in re.split(r"[^A-Za-z0-9]+", spaced) if w]


def snake(name: str) -> str:
    return "_".join(w.lower() for w in words(name)) or "value"


def camel(name: str) -> str:
    ws = words(name)
    if not ws:
        return "value"
    return ws[0].lower() + "".join(w[:1].upper() + w[1:].lower() for w in ws[1:])


def pascal(name: str) -> str:
    return "".join(w[:1].upper() + w[1:].lower() for w in words(name)) or "Value"


def kebab(name: str) -> str:
    return "-".join(w.lower() for w in words(name)) or "value"


def humanize(name: str) -> str:
    ws = words(name)
    if not ws:
        return name
    text = " ".join(w.lower() for w in ws)
    return text[:1].upper() + text[1:]


def py_ident(name: str) -> str:
    ident = snake(name)
    if ident[0].isdigit():
        ident = f"v_{ident}"
    return f"{ident}_" if ident in PY_RESERVED else ident


def ts_ident(name: str) -> str:
    ident = camel(name)
    if ident[0].isdigit():
        ident = f"v{ident}"
    return f"{ident}_" if ident in TS_RESERVED else ident


def env_prefix(name: str) -> str:
    return "_".join(w.upper() for w in words(name))
