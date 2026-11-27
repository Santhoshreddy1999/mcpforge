from __future__ import annotations

import re
from urllib.parse import parse_qs, unquote, urlsplit

import aiomysql

from . import Column, ForeignKey, IntrospectionError, Snapshot, Table

_INTEGER = {"tinyint", "smallint", "mediumint", "int", "integer", "bigint", "year"}
_NUMBER = {"decimal", "numeric", "float", "double", "real"}


def map_type(column_type: str) -> tuple[str, str | None, list[str] | None]:
    lowered = column_type.lower()
    base = lowered.split("(")[0].split()[0]
    if lowered.startswith("tinyint(1)") or base in ("bool", "boolean"):
        return "boolean", None, None
    if base in _INTEGER:
        return "integer", None, None
    if base in _NUMBER:
        return "number", None, None
    if base == "date":
        return "string", "date", None
    if base in ("datetime", "timestamp"):
        return "string", "date-time", None
    if base == "time":
        return "string", "time", None
    if base == "json":
        return "object", None, None
    if base == "enum":
        values = re.findall(r"'((?:[^']|'')*)'", column_type)
        return "string", None, [v.replace("''", "'") for v in values] or None
    return "string", None, None


async def introspect_mysql(dsn: str, *, database: str | None, max_tables: int) -> Snapshot:
    parts = urlsplit(dsn)
    query = parse_qs(parts.query)
    db = database or parts.path.lstrip("/") or None
    if not db:
        raise IntrospectionError(
            "A database name is required (in the DSN path or the database field).", code="invalid_dsn"
        )
    ssl = None
    if query.get("ssl", ["false"])[0].lower() in ("true", "1", "required"):
        import ssl as ssl_module

        ssl = ssl_module.create_default_context()
    conn = await aiomysql.connect(
        host=parts.hostname or "localhost",
        port=parts.port or 3306,
        user=unquote(parts.username or ""),
        password=unquote(parts.password or ""),
        db=db,
        connect_timeout=10,
        ssl=ssl,
        autocommit=True,
    )
    try:
        async with conn.cursor(aiomysql.DictCursor) as cur:
            await cur.execute("SET SESSION TRANSACTION READ ONLY")
            try:
                await cur.execute("SET SESSION MAX_EXECUTION_TIME = 10000")
            except aiomysql.Error:
                pass  # MariaDB names this max_statement_time; the connection timeout still applies.
            await cur.execute(
                "SELECT TABLE_NAME, TABLE_TYPE, TABLE_ROWS FROM information_schema.TABLES "
                "WHERE TABLE_SCHEMA = %s ORDER BY TABLE_NAME LIMIT %s",
                (db, max_tables + 1),
            )
            rows = await cur.fetchall()
            snapshot = Snapshot("mysql", db)
            if len(rows) > max_tables:
                snapshot.warnings.append(f"Only the first {max_tables} tables in {db} were inspected.")
                rows = rows[:max_tables]
            tables = {
                r["TABLE_NAME"]: Table(
                    r["TABLE_NAME"],
                    "view" if "VIEW" in (r["TABLE_TYPE"] or "") else "table",
                    None,
                    int(r["TABLE_ROWS"]) if r["TABLE_ROWS"] is not None else None,
                )
                for r in rows
            }
            if not tables:
                snapshot.warnings.append(f"No tables or views were found in database {db}.")
                return snapshot
            await cur.execute(
                "SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT, COLUMN_KEY "
                "FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = %s ORDER BY TABLE_NAME, ORDINAL_POSITION",
                (db,),
            )
            for r in await cur.fetchall():
                table = tables.get(r["TABLE_NAME"])
                if table is None:
                    continue
                json_type, fmt, enum = map_type(r["COLUMN_TYPE"])
                table.columns.append(
                    Column(
                        name=r["COLUMN_NAME"],
                        type=r["COLUMN_TYPE"],
                        nullable=r["IS_NULLABLE"] == "YES",
                        default=None if r["COLUMN_DEFAULT"] is None else str(r["COLUMN_DEFAULT"]),
                        primary_key=r["COLUMN_KEY"] == "PRI",
                        json_type=json_type,
                        format=fmt,
                        enum=enum,
                    )
                )
            await cur.execute(
                "SELECT CONSTRAINT_NAME, TABLE_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME "
                "FROM information_schema.KEY_COLUMN_USAGE "
                "WHERE TABLE_SCHEMA = %s AND REFERENCED_TABLE_NAME IS NOT NULL "
                "ORDER BY CONSTRAINT_NAME, ORDINAL_POSITION",
                (db,),
            )
            grouped: dict[tuple[str, str], ForeignKey] = {}
            for r in await cur.fetchall():
                if r["TABLE_NAME"] not in tables:
                    continue
                key = (r["TABLE_NAME"], r["CONSTRAINT_NAME"])
                fk = grouped.setdefault(key, ForeignKey([], r["REFERENCED_TABLE_NAME"], []))
                fk.columns.append(r["COLUMN_NAME"])
                fk.ref_columns.append(r["REFERENCED_COLUMN_NAME"])
            for (table_name, _), fk in grouped.items():
                tables[table_name].foreign_keys.append(fk)
            snapshot.tables = list(tables.values())
            return snapshot
    finally:
        conn.close()
