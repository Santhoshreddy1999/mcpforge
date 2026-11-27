"""Turn an introspection snapshot into suggested read-only tools and resources.

Suggestions only use parameterized statements against identifiers taken from the catalog.
Write tools are suggested only on request and always with ``approval.status: pending``.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

from pydantic import ValidationError

from ..manifest.models import ResourceSpec, ToolSpec
from . import Column, Snapshot, Table

_SAFE_IDENT = re.compile(r"^[A-Za-z_][A-Za-z0-9_$]{0,62}$")
_BINARY = re.compile(r"^(bytea|blob|tinyblob|mediumblob|longblob|binary|varbinary|bit|geometry|point)", re.I)


@dataclass
class Suggestions:
    tools: list[dict[str, Any]] = field(default_factory=list)
    resources: list[dict[str, Any]] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


def _ident(name: str) -> str:
    text = re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", name)
    text = re.sub(r"[^A-Za-z0-9]+", "_", text).strip("_").lower()
    if not text or not text[0].isalpha():
        text = f"t_{text}"
    return text[:48]


def singular(name: str) -> str:
    if name.endswith("ies") and len(name) > 4:
        return name[:-3] + "y"
    if name.endswith(("sses", "xes", "ches", "shes")):
        return name[:-2]
    if name.endswith("s") and not name.endswith(("ss", "us", "is")) and len(name) > 3:
        return name[:-1]
    return name


class _Dialect:
    def __init__(self, engine: str) -> None:
        self.engine = engine

    def quote(self, ident: str) -> str:
        if self.engine == "mysql":
            return "`" + ident.replace("`", "``") + "`"
        return '"' + ident.replace('"', '""') + '"'

    def table(self, table: Table) -> str:
        return f"{self.quote(table.schema)}.{self.quote(table.name)}" if table.schema else self.quote(table.name)

    def contains(self, column: str) -> str:
        if self.engine == "mysql":
            return f"{self.quote(column)} LIKE CONCAT('%', :query, '%')"
        return f"{self.quote(column)}::text ILIKE '%' || :query || '%'"


def _column_schema(column: Column, *, lenient: bool = True) -> dict[str, Any]:
    node: dict[str, Any] = {"type": column.json_type}
    if column.json_type == "array":
        node["items"] = {"type": column.items or "string"}
    if column.json_type == "object":
        node["additionalProperties"] = True
    if not lenient:
        if column.format:
            node["format"] = column.format
        if column.enum:
            node["enum"] = column.enum
    return node


def _row_schema(columns: list[Column]) -> dict[str, Any]:
    return {"type": "object", "properties": {c.name: _column_schema(c) for c in columns}}


def _selectable(table: Table) -> list[Column]:
    return [c for c in table.columns if not _BINARY.match(c.type) and _SAFE_IDENT.match(c.name)]


def _describe(table: Table, columns: list[Column]) -> str:
    names = ", ".join(c.name for c in columns[:12]) + (", …" if len(columns) > 12 else "")
    kind = "view" if table.kind == "view" else "table"
    return f"the {table.name} {kind} (columns: {names})"


def suggest_sql(
    snapshot: Snapshot, integration_key: str, *, include_writes: bool = False, max_tables: int = 12
) -> Suggestions:
    out = Suggestions()
    dialect = _Dialect(snapshot.engine)
    usable = [t for t in snapshot.tables if _SAFE_IDENT.match(t.name) and _selectable(t)]
    skipped = [t.name for t in snapshot.tables if t not in usable]
    if skipped:
        out.warnings.append(f"Skipped tables with unusual names or no readable columns: {', '.join(skipped[:10])}.")
    usable.sort(key=lambda t: (t.kind != "table", not t.primary_key, t.name))
    if len(usable) > max_tables:
        out.warnings.append(f"Suggestions cover {max_tables} of {len(usable)} tables; add the rest manually.")
        usable = usable[:max_tables]
    used: set[str] = set()

    def unique(name: str) -> str:
        candidate, i = name[:64], 2
        while candidate in used:
            candidate = f"{name[:60]}_{i}"
            i += 1
        used.add(candidate)
        return candidate

    scheme = re.sub(r"[^a-z0-9+.-]", "", integration_key.replace("_", "-")) or "db"
    overview: list[str] = []
    for table in usable:
        columns = _selectable(table)
        cols_sql = ", ".join(dialect.quote(c.name) for c in columns)
        source = dialect.table(table)
        base = _ident(table.name)
        pk = table.primary_key
        order = ", ".join(dialect.quote(c.name) for c in (pk or columns[:1]))
        plain_order = ", ".join(c.name for c in (pk or columns[:1]))
        row = _row_schema(columns)
        size = f", ~{table.row_estimate} rows" if table.row_estimate else ""
        overview.append(
            f"- {table.name} ({table.kind}{size}): "
            + ", ".join(f"{c.name} {c.type}{' PK' if c.primary_key else ''}" for c in columns)
        )
        out.tools.append(
            {
                "name": unique(f"list_{base}"),
                "title": f"List {table.name}",
                "description": f"List rows from {_describe(table, columns)}, ordered by {plain_order}. "
                "Use limit and offset to page through results.",
                "input": {
                    "type": "object",
                    "properties": {
                        "limit": {
                            "type": "integer",
                            "minimum": 1,
                            "maximum": 200,
                            "default": 50,
                            "description": "Maximum number of rows to return.",
                        },
                        "offset": {
                            "type": "integer",
                            "minimum": 0,
                            "default": 0,
                            "description": "Number of rows to skip.",
                        },
                    },
                },
                "output": {"type": "array", "items": row},
                "handler": {
                    "type": "sql",
                    "integration": integration_key,
                    "mode": "many",
                    "maxRows": 200,
                    "statement": f"SELECT {cols_sql}\nFROM {source}\nORDER BY {order}\nLIMIT :limit OFFSET :offset",
                },
                "tags": [table.name],
            }
        )
        if len(pk) == 1:
            key = pk[0]
            key_sql = dialect.quote(key.name)
            param = _ident(key.name)
            if param in ("ctx", "self"):
                param = f"{param}_id"
            node = _column_schema(key, lenient=False)
            node["description"] = f"{key.name} of the {singular(table.name)} to fetch."
            out.tools.append(
                {
                    "name": unique(f"get_{singular(base)}"),
                    "title": f"Get {singular(table.name)}",
                    "description": f"Fetch one row from {_describe(table, columns)} by its {key.name}.",
                    "input": {"type": "object", "properties": {param: node}, "required": [param]},
                    "output": row,
                    "handler": {
                        "type": "sql",
                        "integration": integration_key,
                        "mode": "one",
                        "statement": f"SELECT {cols_sql}\nFROM {source}\nWHERE {key_sql} = :{param}",
                    },
                    "tags": [table.name],
                }
            )
            if key.json_type in ("integer", "string"):
                out.resources.append(
                    {
                        "uri": f"{scheme}://{base}/{{{param}}}",
                        "name": unique(f"{singular(base)}_record"),
                        "title": f"{singular(table.name).capitalize()} record",
                        "description": f"A single row of {table.name} as JSON.",
                        "parameterTypes": {param: key.json_type},
                        "handler": {
                            "type": "sql",
                            "integration": integration_key,
                            "mode": "one",
                            "statement": f"SELECT {cols_sql}\nFROM {source}\nWHERE {key_sql} = :{param}",
                        },
                    }
                )
        text_columns = [
            c for c in columns if c.json_type == "string" and not c.format and not c.enum and not c.primary_key
        ][:3]
        if text_columns:
            where = " OR ".join(dialect.contains(c.name) for c in text_columns)
            out.tools.append(
                {
                    "name": unique(f"search_{base}"),
                    "title": f"Search {table.name}",
                    "description": f"Search {table.name} for rows whose {', '.join(c.name for c in text_columns)} "
                    "contains the query text (case-insensitive).",
                    "input": {
                        "type": "object",
                        "properties": {
                            "query": {
                                "type": "string",
                                "minLength": 1,
                                "maxLength": 200,
                                "description": "Text to look for.",
                            },
                            "limit": {
                                "type": "integer",
                                "minimum": 1,
                                "maximum": 100,
                                "default": 20,
                                "description": "Maximum number of rows to return.",
                            },
                        },
                        "required": ["query"],
                    },
                    "output": {"type": "array", "items": row},
                    "handler": {
                        "type": "sql",
                        "integration": integration_key,
                        "mode": "many",
                        "maxRows": 100,
                        "statement": f"SELECT {cols_sql}\nFROM {source}\nWHERE {where}\nORDER BY {order}\nLIMIT :limit",
                    },
                    "tags": [table.name],
                }
            )
        if include_writes and table.kind == "table":
            writable = [
                c
                for c in columns
                if not (c.primary_key and c.default)
                and not (c.default or "").startswith("nextval(")
                and "auto_increment" not in (c.default or "").lower()
            ]
            if writable:
                props = {}
                required = []
                for c in writable:
                    name = _ident(c.name)
                    props[name] = _column_schema(c, lenient=False)
                    if not c.nullable and c.default is None:
                        required.append(name)
                insert_cols = ", ".join(dialect.quote(c.name) for c in writable)
                values = ", ".join(f":{_ident(c.name)}" for c in writable)
                returning = f"\nRETURNING {cols_sql}" if snapshot.engine == "postgres" else ""
                out.tools.append(
                    {
                        "name": unique(f"create_{singular(base)}"),
                        "title": f"Create {singular(table.name)}",
                        "description": f"Insert one row into {table.name}.",
                        "operation": "write",
                        "approval": {
                            "status": "pending",
                            "note": "Suggested by database introspection; review before enabling.",
                        },
                        "access": {"scopes": [f"{integration_key}:write"]},
                        "input": {"type": "object", "properties": props, "required": required},
                        **({"output": row} if returning else {}),
                        "handler": {
                            "type": "sql",
                            "integration": integration_key,
                            "mode": "one" if returning else "execute",
                            "statement": f"INSERT INTO {source} ({insert_cols})\nVALUES ({values}){returning}",
                        },
                        "tags": [table.name],
                    }
                )
    if overview:
        out.resources.append(
            {
                "uri": f"{scheme}://schema",
                "name": unique("database_schema"),
                "title": "Database schema",
                "description": "Tables and columns available through this server's tools.",
                "mimeType": "text/markdown",
                "handler": {
                    "type": "static",
                    "value": f"# {snapshot.database or 'Database'} schema\n\n" + "\n".join(overview) + "\n",
                },
            }
        )
    return _validated(out)


def suggest_mongo(
    snapshot: Snapshot, integration_key: str, *, include_writes: bool = False, max_collections: int = 12
) -> Suggestions:
    out = Suggestions()
    usable = [t for t in snapshot.tables if re.fullmatch(r"[A-Za-z0-9_.-]{1,120}", t.name)]
    if len(usable) > max_collections:
        out.warnings.append(f"Suggestions cover {max_collections} of {len(usable)} collections.")
        usable = usable[:max_collections]
    used: set[str] = set()

    def unique(name: str) -> str:
        candidate, i = name[:64], 2
        while candidate in used:
            candidate = f"{name[:60]}_{i}"
            i += 1
        used.add(candidate)
        return candidate

    for coll in usable:
        base = _ident(coll.name)
        fields = [c for c in coll.columns if re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]{0,63}", c.name)]
        doc = {"type": "object", "properties": {c.name: _column_schema(c) for c in fields}}
        names = ", ".join(c.name for c in fields[:12])
        out.tools.append(
            {
                "name": unique(f"list_{base}"),
                "title": f"List {coll.name}",
                "description": f"List documents from the {coll.name} collection (fields: {names}).",
                "input": {
                    "type": "object",
                    "properties": {
                        "limit": {
                            "type": "integer",
                            "minimum": 1,
                            "maximum": 200,
                            "default": 50,
                            "description": "Maximum number of documents to return.",
                        },
                    },
                },
                "output": {"type": "array", "items": doc},
                "handler": {
                    "type": "mongo",
                    "integration": integration_key,
                    "collection": coll.name,
                    "operation": "find",
                    "limit": "{limit}",
                    "sort": {"_id": -1},
                },
                "tags": [coll.name],
            }
        )
        out.tools.append(
            {
                "name": unique(f"get_{singular(base)}"),
                "title": f"Get {singular(coll.name)}",
                "description": f"Fetch one document from {coll.name} by its _id.",
                "input": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "string", "minLength": 1, "maxLength": 100, "description": "The document _id."},
                    },
                    "required": ["id"],
                },
                "output": doc,
                "handler": {
                    "type": "mongo",
                    "integration": integration_key,
                    "collection": coll.name,
                    "operation": "find_one",
                    "filter": {"_id": "{id}"},
                },
                "tags": [coll.name],
            }
        )
        text_fields = [c for c in fields if c.json_type == "string" and not c.format and c.name != "_id"][:1]
        if text_fields and coll.kind == "collection":
            f = text_fields[0].name
            out.tools.append(
                {
                    "name": unique(f"find_{base}_by_{_ident(f)}"),
                    "title": f"Find {coll.name} by {f}",
                    "description": f"Find documents in {coll.name} whose {f} equals the given value.",
                    "input": {
                        "type": "object",
                        "properties": {
                            "value": {
                                "type": "string",
                                "minLength": 1,
                                "maxLength": 500,
                                "description": f"Exact {f} to match.",
                            },
                            "limit": {
                                "type": "integer",
                                "minimum": 1,
                                "maximum": 200,
                                "default": 50,
                                "description": "Maximum number of documents to return.",
                            },
                        },
                        "required": ["value"],
                    },
                    "output": {"type": "array", "items": doc},
                    "handler": {
                        "type": "mongo",
                        "integration": integration_key,
                        "collection": coll.name,
                        "operation": "find",
                        "filter": {f: "{value}"},
                        "limit": "{limit}",
                    },
                    "tags": [coll.name],
                }
            )
        if include_writes and coll.kind == "collection":
            props = {c.name: _column_schema(c, lenient=False) for c in fields if c.name != "_id"}
            if props:
                out.tools.append(
                    {
                        "name": unique(f"create_{singular(base)}"),
                        "title": f"Create {singular(coll.name)}",
                        "description": f"Insert one document into {coll.name}.",
                        "operation": "write",
                        "approval": {
                            "status": "pending",
                            "note": "Suggested by database introspection; review before enabling.",
                        },
                        "access": {"scopes": [f"{integration_key}:write"]},
                        "input": {"type": "object", "properties": props},
                        "handler": {
                            "type": "mongo",
                            "integration": integration_key,
                            "collection": coll.name,
                            "operation": "insert_one",
                            "document": {k: "{" + k + "}" for k in props},
                        },
                        "tags": [coll.name],
                    }
                )
    return _validated(out)


def _validated(out: Suggestions) -> Suggestions:
    tools, resources = [], []
    for tool in out.tools:
        try:
            ToolSpec.model_validate(tool)
            tools.append(tool)
        except ValidationError as exc:
            first = exc.errors()[0]
            out.warnings.append(
                f"Suggestion {tool.get('name')} was dropped: {'.'.join(map(str, first['loc']))}: {first['msg']}"
            )
    for resource in out.resources:
        try:
            ResourceSpec.model_validate(resource)
            resources.append(resource)
        except ValidationError as exc:
            first = exc.errors()[0]
            out.warnings.append(f"Suggestion {resource.get('name')} was dropped: {first['msg']}")
    out.tools, out.resources = tools, resources
    return out


def suggest(snapshot: Snapshot, integration_key: str, *, include_writes: bool = False) -> Suggestions:
    if snapshot.engine == "mongodb":
        return suggest_mongo(snapshot, integration_key, include_writes=include_writes)
    return suggest_sql(snapshot, integration_key, include_writes=include_writes)
