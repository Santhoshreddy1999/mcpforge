from __future__ import annotations

import re

import asyncpg

from . import Column, ForeignKey, Snapshot, Table

_TABLES = """
SELECT c.oid, n.nspname, c.relname, c.relkind, GREATEST(c.reltuples, -1)::bigint AS estimate
FROM pg_catalog.pg_class c
JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('r', 'p', 'v', 'm') AND n.nspname = $1 AND NOT c.relispartition
ORDER BY c.relname
LIMIT $2
"""
_COLUMNS = """
SELECT a.attrelid, a.attname, pg_catalog.format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS nullable,
       pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS default, t.typtype, t.typcategory,
       ARRAY(SELECT e.enumlabel FROM pg_catalog.pg_enum e WHERE e.enumtypid = a.atttypid ORDER BY e.enumsortorder)
         AS labels
FROM pg_catalog.pg_attribute a
JOIN pg_catalog.pg_type t ON t.oid = a.atttypid
LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
WHERE a.attrelid = ANY($1::oid[]) AND a.attnum > 0 AND NOT a.attisdropped
ORDER BY a.attrelid, a.attnum
"""
_PRIMARY_KEYS = """
SELECT i.indrelid, a.attname
FROM pg_catalog.pg_index i
JOIN pg_catalog.pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
WHERE i.indisprimary AND i.indrelid = ANY($1::oid[])
"""
_FOREIGN_KEYS = """
SELECT con.conrelid, fc.relname AS ref_table,
       ARRAY(SELECT a.attname FROM unnest(con.conkey) WITH ORDINALITY k(n, i)
             JOIN pg_catalog.pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = k.n ORDER BY k.i) AS cols,
       ARRAY(SELECT a.attname FROM unnest(con.confkey) WITH ORDINALITY k(n, i)
             JOIN pg_catalog.pg_attribute a ON a.attrelid = con.confrelid AND a.attnum = k.n ORDER BY k.i) AS ref_cols
FROM pg_catalog.pg_constraint con
JOIN pg_catalog.pg_class fc ON fc.oid = con.confrelid
WHERE con.contype = 'f' AND con.conrelid = ANY($1::oid[])
ORDER BY con.conname
"""

_INTEGER = {"smallint", "integer", "bigint", "int2", "int4", "int8", "smallserial", "serial", "bigserial", "oid"}
_NUMBER = {"real", "double precision", "float4", "float8", "money"}


def map_type(pg_type: str, typtype: str, category: str, labels: list[str]) -> tuple[str, str | None, list[str] | None]:
    base = re.sub(r"\(.*\)", "", pg_type).strip()
    if base in _INTEGER:
        return "integer", None, None
    if base in _NUMBER or base.startswith("numeric") or base.startswith("decimal"):
        return "number", None, None
    if base == "boolean":
        return "boolean", None, None
    if base == "date":
        return "string", "date", None
    if base.startswith("timestamp"):
        return "string", "date-time", None
    if base.startswith("time"):
        return "string", "time", None
    if base == "uuid":
        return "string", "uuid", None
    if base in ("json", "jsonb"):
        return "object", None, None
    if typtype == "e" and labels:
        return "string", None, labels
    if category == "A" or base.endswith("[]"):
        return "array", None, None
    return "string", None, None


def _char(value: object) -> str:
    """asyncpg returns PostgreSQL ``"char"`` columns as bytes."""
    return value.decode() if isinstance(value, bytes) else str(value or "")


def _element_type(pg_type: str) -> str:
    element = pg_type[:-2] if pg_type.endswith("[]") else "text"
    return map_type(element, "b", "", [])[0]


async def introspect_postgres(dsn: str, *, schema: str | None, max_tables: int) -> Snapshot:
    conn = await asyncpg.connect(
        dsn,
        timeout=10,
        server_settings={
            "default_transaction_read_only": "on",
            "statement_timeout": "10000",
            "application_name": "mcpforge-introspect",
        },
    )
    try:
        async with conn.transaction(readonly=True):
            database = await conn.fetchval("SELECT current_database()")
            namespace = schema or await conn.fetchval("SELECT current_schema()") or "public"
            rows = await conn.fetch(_TABLES, namespace, max_tables + 1)
            snapshot = Snapshot("postgres", database)
            if len(rows) > max_tables:
                snapshot.warnings.append(f"Only the first {max_tables} tables in {namespace} were inspected.")
                rows = rows[:max_tables]
            tables: dict[int, Table] = {}
            for row in rows:
                kind = "view" if _char(row["relkind"]) in ("v", "m") else "table"
                estimate = int(row["estimate"])
                tables[row["oid"]] = Table(row["relname"], kind, namespace, estimate if estimate >= 0 else None)
            oids = list(tables)
            if not oids:
                snapshot.warnings.append(f"No tables or views were found in schema {namespace}.")
                return snapshot
            pks = {(r["indrelid"], r["attname"]) for r in await conn.fetch(_PRIMARY_KEYS, oids)}
            for r in await conn.fetch(_COLUMNS, oids):
                json_type, fmt, enum = map_type(
                    r["type"], _char(r["typtype"]), _char(r["typcategory"]), list(r["labels"] or [])
                )
                tables[r["attrelid"]].columns.append(
                    Column(
                        name=r["attname"],
                        type=r["type"],
                        nullable=bool(r["nullable"]),
                        default=r["default"],
                        primary_key=(r["attrelid"], r["attname"]) in pks,
                        json_type=json_type,
                        format=fmt,
                        enum=enum,
                        items=_element_type(r["type"]) if json_type == "array" else None,
                    )
                )
            for r in await conn.fetch(_FOREIGN_KEYS, oids):
                tables[r["conrelid"]].foreign_keys.append(
                    ForeignKey(list(r["cols"]), r["ref_table"], list(r["ref_cols"]))
                )
            snapshot.tables = list(tables.values())
            return snapshot
    finally:
        await conn.close(timeout=5)
