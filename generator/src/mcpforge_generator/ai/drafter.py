"""Turn a parsed :class:`~.heuristics.Draft` into a manifest with working tools and dev fixtures."""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

from .heuristics import KEEP_SUFFIX, Column, Draft, Entity, parse

APPROVAL_NOTE = "Drafted by the offline AI builder; review the statement before enabling writes."


# --------------------------------------------------------------------------------------
# SQL dialects.
# --------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Raw:
    """A SQL expression emitted verbatim in fixtures (relative dates)."""

    sql: str
    ago: timedelta = timedelta()


class Dialect:
    def __init__(self, engine: str) -> None:
        self.pg = engine == "postgres"

    def q(self, name: str) -> str:
        return f'"{name}"' if self.pg else f"`{name}`"

    def cast_type(self, col: Column) -> str:
        return {
            "int": "INTEGER",
            "num": "NUMERIC",
            "money": "NUMERIC",
            "float": "DOUBLE PRECISION",
            "bool": "BOOLEAN",
            "date": "DATE",
            "datetime": "TIMESTAMPTZ",
        }.get(col.kind, "TEXT")

    def param(self, name: str, col: Column) -> str:
        """A parameter in a position where PostgreSQL cannot infer its type (``IS NULL`` checks)."""
        return f"CAST(:{name} AS {self.cast_type(col)})" if self.pg else f":{name}"

    def ddl_type(self, col: Column) -> str:
        if col.kind == "enum":
            if self.pg:
                return "TEXT"
            return "ENUM(" + ", ".join(_literal(v) for v in col.enum) + ")"
        pg = {
            "text": "TEXT",
            "longtext": "TEXT",
            "email": "TEXT",
            "int": "INTEGER",
            "num": "NUMERIC(12,2)",
            "money": "NUMERIC(12,2)",
            "float": "DOUBLE PRECISION",
            "bool": "BOOLEAN",
            "date": "DATE",
            "datetime": "TIMESTAMPTZ",
        }
        my = {
            "text": "VARCHAR(255)",
            "longtext": "TEXT",
            "email": "VARCHAR(255)",
            "int": "INT",
            "num": "DECIMAL(12,2)",
            "money": "DECIMAL(12,2)",
            "float": "DOUBLE",
            "bool": "BOOLEAN",
            "date": "DATE",
            "datetime": "DATETIME",
        }
        return (pg if self.pg else my)[col.kind]

    def days(self, n: int) -> Raw:
        if self.pg:
            return Raw(f"CURRENT_DATE {'-' if n >= 0 else '+'} {abs(n)}", timedelta(days=n))
        return Raw(f"CURRENT_DATE {'-' if n >= 0 else '+'} INTERVAL {abs(n)} DAY", timedelta(days=n))

    def hours(self, n: int) -> Raw:
        if self.pg:
            return Raw(f"now() {'-' if n >= 0 else '+'} interval '{abs(n)} hours'", timedelta(hours=n))
        return Raw(f"NOW() {'-' if n >= 0 else '+'} INTERVAL {abs(n)} HOUR", timedelta(hours=n))

    def round(self, expr: str, digits: int) -> str:
        """PostgreSQL has no ROUND(double precision, int), so aggregate inputs are cast to NUMERIC."""
        return f"ROUND(CAST({expr} AS NUMERIC), {digits})" if self.pg else f"ROUND({expr}, {digits})"

    def month(self, expr: str) -> str:
        return f"to_char({expr}, 'YYYY-MM')" if self.pg else f"DATE_FORMAT({expr}, '%Y-%m')"

    def next_day(self, date_expr: str) -> str:
        return f"{date_expr} + 1" if self.pg else f"DATE_ADD({date_expr}, INTERVAL 1 DAY)"

    def contains(self, column: str, param: str) -> str:
        if self.pg:
            return f"{column} ILIKE '%' || CAST(:{param} AS TEXT) || '%'"
        return f"{column} LIKE CONCAT('%', :{param}, '%')"


def _literal(value: Any) -> str:
    if value is None:
        return "NULL"
    if isinstance(value, Raw):
        return value.sql
    if isinstance(value, bool):
        return "TRUE" if value else "FALSE"
    if isinstance(value, int | float):
        return repr(value)
    return "'" + str(value).replace("'", "''") + "'"


# --------------------------------------------------------------------------------------
# JSON Schema for columns.
# --------------------------------------------------------------------------------------

LONG_TEXT = {"description", "body", "notes", "note", "comment", "diagnosis", "treatment", "address"}


def column_schema(col: Column, *, for_input: bool = False) -> dict[str, Any]:
    node: dict[str, Any]
    if col.kind in ("int",):
        node = {"type": "integer"}
        if for_input and (col.ref or col.name in ("quantity", "stock", "capacity", "credits", "servings")):
            node["minimum"] = 1 if col.ref else 0
    elif col.kind in ("num", "money", "float"):
        node = {"type": "number"}
        if for_input and col.kind == "money":
            node["minimum"] = 0
    elif col.kind == "bool":
        node = {"type": "boolean"}
    elif col.kind == "date":
        node = {"type": "string", "format": "date"}
    elif col.kind == "datetime":
        node = {"type": "string", "format": "date-time"}
    elif col.kind == "email":
        node = {"type": "string", "format": "email"}
        if for_input:
            node["maxLength"] = 254
    elif col.kind == "enum":
        node = {"type": "string", "enum": list(col.enum)}
    else:
        node = {"type": "string"}
        if for_input:
            node["maxLength"] = 4000 if col.kind == "longtext" or col.name in LONG_TEXT else 255
    return node


def describe_column(col: Column, ent: Entity) -> str:
    if col.ref:
        label = (col.ref_label or col.ref).replace("_", " ")
        return f"Identifier of the {label} (from list_{col.ref})."
    words = col.name.replace("_", " ").replace(" km", " in kilometres")
    return f"{words[0].upper()}{words[1:]} of the {ent.label}."


def row_schema(ent: Entity) -> dict[str, Any]:
    props = {"id": {"type": "integer"}} | {c.name: column_schema(c) for c in ent.columns}
    return {
        "type": "object",
        "properties": props,
        "required": ["id", *[c.name for c in ent.columns if c.required and c.name != "created_at"]],
    }


# --------------------------------------------------------------------------------------
# Tools.
# --------------------------------------------------------------------------------------


def _paging() -> dict[str, Any]:
    return {
        "limit": {
            "type": "integer",
            "minimum": 1,
            "maximum": 200,
            "default": 50,
            "description": "Maximum number of records to return.",
        },
        "offset": {"type": "integer", "minimum": 0, "default": 0, "description": "Number of records to skip."},
    }


def sql_tools(ent: Entity, d: Dialect, integ: str) -> list[dict[str, Any]]:
    q = d.q
    cols = ["id", *[c.name for c in ent.columns]]
    select = ", ".join(q(c) for c in cols)
    table = q(ent.table)
    row = row_schema(ent)
    order_col = ent.date_column
    order = f"{q(order_col.name)} DESC, {q('id')} DESC" if order_col else q("id")
    sample = _sample_row(ent)
    tools: list[dict[str, Any]] = []
    status = ent.enum_column

    if "list" in ent.ops or not ent.ops:
        props: dict[str, Any] = {}
        where: list[str] = []
        for fk in ent.fks:
            label = (fk.ref_label or fk.ref or "").replace("_", " ")
            props[fk.name] = column_schema(fk, for_input=True) | {"description": f"Only {ent.label}s of this {label}."}
            where.append(f"({d.param(fk.name, fk)} IS NULL OR {q(fk.name)} = {d.param(fk.name, fk)})")
        if status is not None:
            props[status.name] = column_schema(status) | {"description": f"Only {ent.label}s with this {status.name}."}
            where.append(
                f"({d.param(status.name, status)} IS NULL OR {q(status.name)} = {d.param(status.name, status)})"
            )
        if order_col is not None and order_col.kind in ("date", "datetime"):
            props["since"] = {
                "type": "string",
                "format": "date",
                "description": f"Only {ent.label}s on or after this date.",
            }
            since = d.param("since", Column("since", "date"))
            where.append(f"({since} IS NULL OR {q(order_col.name)} >= {since})")
        props |= _paging()
        statement = f"SELECT {select}\nFROM {table}\n" + (f"WHERE {chr(10).join(_and(where))}\n" if where else "")
        statement += f"ORDER BY {order}\nLIMIT :limit OFFSET :offset"
        newest = " newest first," if order_col else ""
        tools.append(
            {
                "name": f"list_{ent.table}",
                "title": f"List {ent.label}s",
                "description": f"List {ent.label}s,{newest} with optional filters. Use limit and offset to page "
                "through results.",
                "input": {"type": "object", "properties": props},
                "output": {"type": "array", "items": row},
                "handler": {"type": "sql", "integration": integ, "statement": statement, "maxRows": 200},
                "tags": [ent.table],
                "tests": [
                    {"name": "returns_rows", "input": {}, "mock": {"rows": [sample]}, "expect": {"result": [{"id": 1}]}}
                ],
            }
        )

    if "get" in ent.ops:
        tools.append(
            {
                "name": f"get_{ent.key}",
                "title": f"Get {ent.label}",
                "description": f"Fetch one {ent.label} by its identifier.",
                "input": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "integer", "minimum": 1, "description": f"{ent.label.capitalize()} identifier."}
                    },
                    "required": ["id"],
                },
                "output": row,
                "handler": {
                    "type": "sql",
                    "integration": integ,
                    "mode": "one",
                    "statement": f"SELECT {select}\nFROM {table}\nWHERE {q('id')} = :id",
                },
                "tags": [ent.table],
                "tests": [
                    {"name": "returns_record", "input": {"id": 1}, "mock": {"rows": [sample]}, "expect": {"id": 1}}
                ],
            }
        )

    texts = _search_columns(ent, 3)
    if "search" in ent.ops and texts:
        cond = " OR ".join(d.contains(q(c.name), "query") for c in texts)
        tools.append(
            {
                "name": f"search_{ent.table}",
                "title": f"Search {ent.label}s",
                "description": f"Find {ent.label}s whose {' or '.join(c.name.replace('_', ' ') for c in texts)} "
                "contains the given text (case-insensitive).",
                "input": {
                    "type": "object",
                    "properties": {
                        "query": {
                            "type": "string",
                            "minLength": 1,
                            "maxLength": 200,
                            "description": "Text to look for.",
                        },
                        "limit": _paging()["limit"],
                    },
                    "required": ["query"],
                },
                "output": {"type": "array", "items": row},
                "handler": {
                    "type": "sql",
                    "integration": integ,
                    "maxRows": 200,
                    "statement": f"SELECT {select}\nFROM {table}\nWHERE {cond}\nORDER BY {q('id')}\nLIMIT :limit",
                },
                "tags": [ent.table],
            }
        )

    writable = [c for c in ent.columns if c.name != "created_at"]
    if "create" in ent.ops:
        props = {c.name: column_schema(c, for_input=True) | {"description": describe_column(c, ent)} for c in writable}
        names = ", ".join(q(c.name) for c in writable)
        values = ", ".join(f":{c.name}" for c in writable)
        statement = f"INSERT INTO {table} ({names})\nVALUES ({values})"
        handler: dict[str, Any] = {"type": "sql", "integration": integ}
        if d.pg:
            handler |= {"mode": "one", "statement": statement + f"\nRETURNING {q('id')}"}
            output = {"type": "object", "properties": {"id": {"type": "integer"}}, "required": ["id"]}
        else:
            handler |= {"mode": "execute", "statement": statement}
            output = {
                "type": "object",
                "properties": {"rowcount": {"type": "integer"}, "last_insert_id": {"type": "integer"}},
            }
        tools.append(
            _write_tool(
                ent,
                f"add_{ent.key}",
                f"Add {ent.label}",
                f"Create a new {ent.label}. Returns the new identifier.",
                {"type": "object", "properties": props, "required": [c.name for c in writable if c.required]},
                output,
                handler,
                "write",
                f"{ent.table}:write",
            )
        )

    if "update" in ent.ops:
        changeable = [c for c in writable if not c.ref]
        props = {"id": {"type": "integer", "minimum": 1, "description": f"{ent.label.capitalize()} to update."}}
        props |= {
            c.name: column_schema(c, for_input=True)
            | {"description": f"New {c.name.replace('_', ' ')}; omit to keep the current value."}
            for c in changeable
        }
        sets = ",\n    ".join(f"{q(c.name)} = COALESCE({d.param(c.name, c)}, {q(c.name)})" for c in changeable)
        statement = f"UPDATE {table}\nSET {sets}\nWHERE {q('id')} = :id"
        if d.pg:
            handler = {
                "type": "sql",
                "integration": integ,
                "mode": "one",
                "statement": statement + f"\nRETURNING {q('id')}",
            }
            output = {"type": "object", "properties": {"id": {"type": "integer"}}, "required": ["id"]}
        else:
            handler = {"type": "sql", "integration": integ, "mode": "execute", "statement": statement}
            output = {"type": "object", "properties": {"rowcount": {"type": "integer"}}}
        tools.append(
            _write_tool(
                ent,
                f"update_{ent.key}",
                f"Update {ent.label}",
                f"Change fields of an existing {ent.label}; omitted fields keep their current values.",
                {"type": "object", "properties": props, "required": ["id"]},
                output,
                handler,
                "write",
                f"{ent.table}:write",
            )
        )

    cancelled = next((v for v in (status.enum if status else ()) if v in ("cancelled", "canceled")), None)
    if "cancel" in ent.ops and cancelled and status is not None:
        statement = (
            f"UPDATE {table}\nSET {q(status.name)} = '{cancelled}'\n"
            f"WHERE {q('id')} = :id AND {q(status.name)} <> '{cancelled}'"
        )
        if d.pg:
            handler = {
                "type": "sql",
                "integration": integ,
                "mode": "one",
                "statement": statement + f"\nRETURNING {q('id')}, {q(status.name)}",
            }
            output = {
                "type": "object",
                "properties": {"id": {"type": "integer"}, status.name: {"type": "string"}},
                "required": ["id"],
            }
        else:
            handler = {"type": "sql", "integration": integ, "mode": "execute", "statement": statement}
            output = {"type": "object", "properties": {"rowcount": {"type": "integer"}}}
        tools.append(
            _write_tool(
                ent,
                f"cancel_{ent.key}",
                f"Cancel {ent.label}",
                f"Mark a {ent.label} as {cancelled}. The record is kept for history; nothing is deleted.",
                {
                    "type": "object",
                    "properties": {
                        "id": {"type": "integer", "minimum": 1, "description": f"{ent.label.capitalize()} to cancel."}
                    },
                    "required": ["id"],
                },
                output,
                handler,
                "write",
                f"{ent.table}:write",
            )
        )
    elif "cancel" in ent.ops:
        ent.ops.add("delete")

    if "delete" in ent.ops:
        statement = f"DELETE FROM {table}\nWHERE {q('id')} = :id"  # noqa: S608 - manifest text, quoted identifiers
        if d.pg:
            handler = {
                "type": "sql",
                "integration": integ,
                "mode": "one",
                "statement": statement + f"\nRETURNING {q('id')}",
            }
            output = {"type": "object", "properties": {"id": {"type": "integer"}}, "required": ["id"]}
        else:
            handler = {"type": "sql", "integration": integ, "mode": "execute", "statement": statement}
            output = {"type": "object", "properties": {"rowcount": {"type": "integer"}}}
        tools.append(
            _write_tool(
                ent,
                f"delete_{ent.key}",
                f"Delete {ent.label}",
                f"Permanently delete a {ent.label}. This cannot be undone.",
                {
                    "type": "object",
                    "properties": {
                        "id": {"type": "integer", "minimum": 1, "description": f"{ent.label.capitalize()} to delete."}
                    },
                    "required": ["id"],
                },
                output,
                handler,
                "destructive",
                f"{ent.table}:delete",
            )
        )

    for metric in dict.fromkeys(ent.metrics):
        tool = _metric_tool(ent, metric, d, integ)
        if tool and all(t["name"] != tool["name"] for t in tools):
            tools.append(tool)
    return tools


def _and(conditions: list[str]) -> list[str]:
    return [c if i == 0 else f"  AND {c}" for i, c in enumerate(conditions)]


def _write_tool(
    ent: Entity,
    name: str,
    title: str,
    description: str,
    input_schema: dict[str, Any],
    output: dict[str, Any],
    handler: dict[str, Any],
    operation: str,
    scope: str,
) -> dict[str, Any]:
    return {
        "name": name,
        "title": title,
        "description": description,
        "operation": operation,
        "approval": {"status": "pending", "note": APPROVAL_NOTE},
        "access": {"scopes": [scope]},
        "input": input_schema,
        "output": output,
        "handler": handler,
        "tags": [ent.table],
    }


def _stock_tool(ent: Entity, d: Dialect, integ: str) -> dict[str, Any] | None:
    stock = ent.stock_column
    if stock is None:
        return None
    q = d.q
    label_col = next((c for c in ent.columns if c.name in ("name", "title", "sku")), None)
    cols = ["id", *([label_col.name] if label_col else []), stock.name]
    reorder = next((c for c in ent.columns if c.name == "reorder_level"), None)
    if reorder is not None:
        cols.append(reorder.name)
        threshold = f"COALESCE({d.param('threshold', Column('threshold', 'int'))}, {q(reorder.name)})"
        threshold_doc = f"Report items at or below this {stock.name}; defaults to each item's reorder level."
        default: dict[str, Any] = {}
    else:
        threshold = ":threshold"
        threshold_doc = f"Report items whose {stock.name} is at or below this number."
        default = {"default": 5}
    props = {
        "threshold": {"type": "integer", "minimum": 0, "maximum": 1000000, "description": threshold_doc} | default,
        "limit": _paging()["limit"],
    }
    item_props = {"id": {"type": "integer"}, stock.name: {"type": "integer"}}
    if label_col is not None:
        item_props[label_col.name] = {"type": "string"}
    if reorder is not None:
        item_props[reorder.name] = {"type": "integer"}
    return {
        "name": "check_stock_levels",
        "title": "Check stock levels",
        "description": f"List {ent.label}s that are low on stock, lowest {stock.name} first.",
        "input": {"type": "object", "properties": props},
        "output": {
            "type": "array",
            "items": {"type": "object", "properties": item_props, "required": ["id", stock.name]},
        },
        "handler": {
            "type": "sql",
            "integration": integ,
            "maxRows": 200,
            "statement": f"SELECT {', '.join(q(c) for c in cols)}\nFROM {q(ent.table)}\n"
            f"WHERE {q(stock.name)} <= {threshold}\nORDER BY {q(stock.name)}, {q('id')}\n"
            "LIMIT :limit",
        },
        "tags": [ent.table],
    }


def _metric_tool(ent: Entity, metric: str, d: Dialect, integ: str) -> dict[str, Any] | None:
    q = d.q
    names = {c.name for c in ent.columns}
    if re.search(r"stock|inventor|level", metric) and ent.stock_column is not None:
        return _stock_tool(ent, d, integ)
    fk = ent.fk
    props: dict[str, Any] = {}
    filters: list[str] = []
    label = (fk.ref_label or fk.ref or "").replace("_", " ") if fk is not None else ""
    if {"litres", "odometer_km"} <= names and re.search(r"mileage|efficien|economy|consumption", metric):
        # Fill-ups of different vehicles must not be mixed, so the parent is required here.
        required: list[str] = []
        if fk is not None:
            props[fk.name] = column_schema(fk, for_input=True) | {"description": f"The {label} to analyse."}
            filters.append(f"{q(fk.name)} = :{fk.name}")
            required = [fk.name]
        date = ent.date_column
        order = f"{q(date.name)}, {q('id')}" if date else q("id")
        where = f"\n  WHERE {' AND '.join(filters)}" if filters else ""
        covered = "CASE WHEN prev_km IS NOT NULL THEN"
        distance = f"SUM({covered} {q('odometer_km')} - prev_km END)"
        fuel = f"SUM({covered} {q('litres')} END)"
        statement = (
            f"WITH fills AS (\n  SELECT {q('litres')}, {q('odometer_km')},\n"  # noqa: S608 - manifest text
            f"         LAG({q('odometer_km')}) OVER (ORDER BY {order}) AS prev_km\n  FROM {q(ent.table)}{where}\n)\n"
            f"SELECT COUNT(prev_km) AS fill_ups,\n"
            f"       {d.round(distance, 1)} AS distance_km,\n"
            f"       {d.round(fuel, 2)} AS litres,\n"
            f"       {d.round(f'{distance} / NULLIF({fuel}, 0)', 2)} AS km_per_litre\nFROM fills"
        )
        return {
            "name": "calculate_mileage",
            "title": "Calculate mileage",
            "description": "Calculate fuel efficiency (km per litre) from consecutive fill-ups: the distance between "
            "odometer readings divided by the fuel added at each later fill-up.",
            "input": {"type": "object", "properties": props, "required": required},
            "output": {
                "type": "object",
                "properties": {
                    "fill_ups": {"type": "integer"},
                    "distance_km": {"type": "number"},
                    "litres": {"type": "number"},
                    "km_per_litre": {"type": "number"},
                },
                "required": ["fill_ups"],
            },
            "handler": {"type": "sql", "integration": integ, "mode": "one", "statement": statement},
            "tags": [ent.table],
        }
    if fk is not None:
        props[fk.name] = column_schema(fk, for_input=True) | {"description": f"Only include this {label}."}
        filters.append(f"({d.param(fk.name, fk)} IS NULL OR {q(fk.name)} = {d.param(fk.name, fk)})")
    money, date = ent.money_column, ent.date_column
    numeric = [c for c in ent.columns if c.numeric and not c.ref and c.name not in ("year", "product_id")]

    def date_range(column: Column) -> None:
        props.update(
            {
                "since": {
                    "type": "string",
                    "format": "date",
                    "description": "Only include records on or after this date.",
                },
                "until": {
                    "type": "string",
                    "format": "date",
                    "description": "Only include records on or before this date.",
                },
            }
        )
        since, until = d.param("since", Column("since", "date")), d.param("until", Column("until", "date"))
        # A timestamp on the "until" day is later than that date's midnight, so the bound is the next day.
        upper = f"< {d.next_day(until)}" if column.kind == "datetime" else f"<= {until}"
        filters.extend(
            [
                f"({since} IS NULL OR {q(column.name)} >= {since})",
                f"({until} IS NULL OR {q(column.name)} {upper})",
            ]
        )

    if money is not None and date is not None:
        group = [d.month(q(date.name)) + " AS month"]
        keys = ["month"]
        category = next((c for c in ent.columns if c.name in ("category", "type", "channel", "method")), None)
        if category is not None:
            group.append(q(category.name))
            keys.append(category.name)
        date_range(date)
        statement = (
            f"SELECT {', '.join(group)}, COUNT(*) AS entries, {d.round(f'SUM({q(money.name)})', 2)} AS total"
            f"\nFROM {q(ent.table)}\nWHERE {chr(10).join(_and(filters))}\n"
            f"GROUP BY {', '.join(keys)}\nORDER BY {', '.join(keys)}"
        )
        item = {
            "type": "object",
            "properties": {"month": {"type": "string"}, "entries": {"type": "integer"}, "total": {"type": "number"}},
            "required": ["month", "total"],
        }
        if category is not None:
            item["properties"][category.name] = {"type": "string"}
        by = f" and {category.name}" if category is not None else ""
        return {
            "name": f"summarize_{ent.table}",
            "title": f"Summarize {ent.label}s",
            "description": f"Total {money.name.replace('_', ' ')} of {ent.label}s per month{by}, optionally limited "
            "to a date range.",
            "input": {"type": "object", "properties": props},
            "output": {"type": "array", "items": item},
            "handler": {"type": "sql", "integration": integ, "statement": statement, "maxRows": 500},
            "tags": [ent.table],
        }
    if numeric:
        parts = ["COUNT(*) AS records"]
        out_props: dict[str, Any] = {"records": {"type": "integer"}}
        for c in numeric[:4]:
            parts += [
                f"{d.round(f'SUM({q(c.name)})', 2)} AS total_{c.name}",
                f"{d.round(f'AVG({q(c.name)})', 2)} AS avg_{c.name}",
            ]
            out_props |= {f"total_{c.name}": {"type": "number"}, f"avg_{c.name}": {"type": "number"}}
        where = f"\nWHERE {' AND '.join(filters)}" if filters else ""
        slug = re.sub(r"[^a-z0-9_]", "", metric)[:40] or ent.table
        return {
            "name": f"calculate_{slug}",
            "title": f"Calculate {slug.replace('_', ' ')}",
            "description": f"Count {ent.label}s and compute totals and averages of "
            f"{', '.join(c.name.replace('_', ' ') for c in numeric[:4])}.",
            "input": {"type": "object", "properties": props},
            "output": {"type": "object", "properties": out_props, "required": ["records"]},
            "handler": {
                "type": "sql",
                "integration": integ,
                "mode": "one",
                "statement": f"SELECT {', '.join(parts)}\nFROM {q(ent.table)}{where}",
            },
            "tags": [ent.table],
        }
    if date is not None:
        group = [d.month(q(date.name)) + " AS month"]
        keys = ["month"]
        item_props: dict[str, Any] = {"month": {"type": "string"}, "count": {"type": "integer"}}
        if fk is not None:
            group.append(q(fk.name))
            keys.append(fk.name)
            item_props[fk.name] = {"type": "integer"}
        date_range(date)
        per = f" and {label}" if fk is not None else ""
        return {
            "name": f"count_{ent.table}_by_month",
            "title": f"Count {ent.label}s by month",
            "description": f"Count {ent.label}s per month{per}, optionally for one {label or 'record'} and a date "
            "range.",
            "input": {"type": "object", "properties": props},
            "output": {
                "type": "array",
                "items": {"type": "object", "properties": item_props, "required": ["month", "count"]},
            },
            "handler": {
                "type": "sql",
                "integration": integ,
                "statement": f"SELECT {', '.join(group)}, COUNT(*) AS {q('count')}\nFROM {q(ent.table)}\n"  # noqa: S608
                f"WHERE {chr(10).join(_and(filters))}\nGROUP BY {', '.join(keys)}\nORDER BY {', '.join(keys)}",
                "maxRows": 500,
            },
            "tags": [ent.table],
        }
    return None


# --------------------------------------------------------------------------------------
# Sample data.
# --------------------------------------------------------------------------------------

POOLS: dict[str, list[Any]] = {
    "full_name": ["Ana Lima", "Ravi Kumar", "Mei Chen", "Tom Becker", "Sara Okafor"],
    "make": ["Honda", "Royal Enfield", "Yamaha", "Bajaj"],
    "model": ["CB350", "Himalayan", "MT-15", "Dominar 400"],
    "registration": ["KA01AB1234", "KA02CD5678", "MH12EF9012", "DL3CAF4521"],
    "phone": ["+91 98450 12345", "+1 415 555 0134", "+44 20 7946 0958", "+49 30 901820"],
    "city": ["Bengaluru", "Lisbon", "Berlin", "Austin"],
    "country": ["India", "Portugal", "Germany", "United States"],
    "address": ["12 MG Road", "Rua Augusta 45", "Torstrasse 8", "500 Congress Ave"],
    "station": ["Shell Indiranagar", "HP Koramangala", "Indian Oil Hosur Road", "Shell Indiranagar"],
    "workshop": ["Honda Wing World", "RE Service Centre", "Quick Fix Motors"],
    "technician": ["Imran", "Kavya", "Luis"],
    "carrier": ["DHL", "FedEx", "Blue Dart"],
    "author": ["David Thomas", "Martin Kleppmann", "Robert C. Martin", "Eric Evans"],
    "location": ["Main warehouse", "Store front", "Bay 3", "Rooftop"],
    "unit": ["°C", "%", "kPa"],
    "activity": ["Running", "Cycling", "Swimming", "Yoga"],
    "cuisine": ["Italian", "Indian", "Japanese", "Mexican"],
    "specialty": ["Cardiology", "Dermatology", "Pediatrics"],
    "department": ["Engineering", "Finance", "Support"],
    "company": ["Acme Corp", "Globex", "Initech", "Umbrella Health"],
    "source": ["website", "referral", "event"],
    "industry": ["Retail", "Healthcare", "Logistics"],
    "purpose": ["Office commute", "Client visit", "Weekend ride", "Airport run"],
    "note": ["Paid by card", "Reimbursable", "Annual renewal", None],
    "notes": ["Window seat requested", None, "Late arrival", None],
    "comment": ["Great service", "Delivery was late", "Exactly as described", None],
    "assignee": ["ana", "ravi", "mei", None],
    "subject": ["Mathematics", "Physics", "History"],
    "role": ["Cashier", "Barista", "Shift lead"],
    "vaccine": ["Rabies", "DHPP", "Leptospirosis"],
    "course": ["Food safety", "First aid", "Security awareness"],
    "diagnosis": ["Seasonal allergy", "Sprained ankle", "Vitamin D deficiency"],
    "treatment": ["Antihistamines for 7 days", "Rest and compression", "Supplements for 3 months"],
    "reference": ["PAY-4821", "PAY-4822", "PAY-4823", "PAY-4824"],
    "tracking_number": ["TRK770012", "TRK770013", "TRK770014"],
    "isbn": ["9780135957059", "9781449373320", "9780134494166", "9780321125217"],
    "litres": [9.5, 10.1, 9.8, 14.2, 9.7],
    "price_per_litre": [102.5, 103.1, 103.9, 103.0, 104.2],
    "distance_km": [42.7, 310.2, 18.4, 96.0],
    "quantity": [2, 1, 5, 3],
    "stock": [12, 0, 48, 7],
    "rating": [5, 4, 3, 5],
    "score": [88.5, 92.0, 76.5, 81.0],
    "hours": [7.5, 8.0, 6.5, 4.0],
    "calories": [420, 610, 350, 280],
    "duration_minutes": [45, 30, 60, 25],
    "capacity": [120, 40, 300, 80],
    "credits": [4, 3, 2, 3],
    "servings": [4, 2, 6, 4],
    "prep_minutes": [30, 15, 45, 20],
    "party_size": [2, 4, 6, 3],
    "stars": [4, 5, 3],
    "year": [2021, 2023, 2024, 2019],
    "grade_level": [9, 10, 11, 12],
    "published_year": [2019, 2017, 2017, 2003],
    "reorder_level": [5, 10, 3, 8],
    "product_id": [1, 2, 3, 1],
    "value": [21.5, 48.2, 101.3, 22.1],
    "weight_kg": [12.4, 4.1, 12.6],
    "available": [True, False, True, True],
}
NAMES: dict[str, list[str]] = {
    "vehicle": ["Daily", "Weekend", "Tourer"],
    "product": ["Trail helmet", "Chain lube", "Rain jacket", "LED light set"],
    "project": ["Website redesign", "Mobile app launch", "Data migration"],
    "store": ["Indiranagar", "Koramangala"],
    "team": ["Platform", "Growth", "Support"],
    "category": ["General", "Operations", "Marketing"],
    "device": ["Boiler room sensor", "Cold store probe", "Lobby thermostat"],
    "account": ["Acme Corp", "Globex", "Initech"],
    "deal": ["Acme renewal", "Globex expansion", "Initech pilot"],
    "property": ["Lake View Apartments", "Old Town Loft", "Garden Studio"],
    "campaign": ["Spring sale", "Black Friday", "Referral boost"],
}
TITLES: dict[str, list[str]] = {
    "ticket": [
        "Login page times out",
        "CSV export misses rows",
        "Add dark mode",
        "Password reset email delayed",
        "Wrong currency on invoices",
    ],
    "issue": [
        "Login page times out",
        "CSV export misses rows",
        "Add dark mode",
        "Password reset email delayed",
        "Wrong currency on invoices",
    ],
    "bug": ["Crash when saving draft", "Wrong currency symbol", "Duplicate notifications"],
    "task": ["Prepare quarterly report", "Renew SSL certificate", "Update onboarding guide", "Review vendor contract"],
    "note": ["Kickoff notes", "Pricing ideas", "Retro summary"],
    "document": ["Leave policy", "Security checklist"],
    "event": ["Product meetup", "Quarterly review", "Team offsite"],
    "course": ["Intro to Databases", "Applied Statistics", "Web Development"],
    "book": [
        "The Pragmatic Programmer",
        "Designing Data-Intensive Applications",
        "Clean Architecture",
        "Domain-Driven Design",
    ],
    "recipe": ["Masala dosa", "Shakshuka", "Miso ramen"],
    "incident": ["API latency above 2s", "Disk usage at 91%", "Payment webhook failures"],
    "alert": ["API latency above 2s", "Disk usage at 91%", "Payment webhook failures"],
}
DESCRIPTIONS: dict[str, list[str]] = {
    "service_record": [
        "Oil change and chain adjustment",
        "Brake pad replacement",
        "First free service",
        "Tyre rotation",
    ],
    "maintenance_record": ["Filter replacement", "Coolant top-up", "Battery check"],
    "repair_record": ["Replaced clutch cable", "Fixed headlight wiring"],
    "transaction": ["Grocery shopping", "Electricity bill", "Salary", "Coffee"],
    "ticket": [
        "Requests time out after 30 seconds on the login form.",
        "The export stops after 1,000 rows.",
        "Customers asked for a dark theme in the dashboard.",
        "Reset emails arrive up to an hour late.",
        "Invoices show USD instead of EUR for EU accounts.",
    ],
    "issue": [
        "Requests time out after 30 seconds on the login form.",
        "The export stops after 1,000 rows.",
        "Customers asked for a dark theme in the dashboard.",
        "Reset emails arrive up to an hour late.",
        "Invoices show USD instead of EUR for EU accounts.",
    ],
    "meal": ["Oats with berries", "Paneer wrap", "Grilled fish and salad"],
    "time_record": ["Sprint planning", "Code review", "Customer call"],
}
FUTURE = {
    "due_on",
    "renews_on",
    "close_on",
    "next_due_on",
    "scheduled_for",
    "scheduled_at",
    "departs_at",
    "starts_at",
    "ends_at",
    "ends_on",
}
VEHICLES = {"bike", "motorcycle", "scooter", "car", "vehicle", "truck", "van"}
PRICES: dict[str, list[float]] = {
    "book": [39.99, 54.0, 32.5, 47.95, 29.0],
    "menu_item": [4.5, 3.8, 6.25, 9.9, 2.75],
    "course": [199.0, 349.0, 99.0, 499.0, 149.0],
}


FK_PATTERN = [1, 1, 2, 1, 3, 2]


def _value(ent: Entity, col: Column, n: int, d: Dialect, counts: dict[str, int]) -> Any:
    name = col.name
    if col.ref:
        return min(FK_PATTERN[n % len(FK_PATTERN)], max(counts.get(col.ref, 1), 1))
    if col.kind == "enum":
        return col.enum[n % len(col.enum)]
    if col.kind == "bool":
        return POOLS.get(name, [True, False])[n % len(POOLS.get(name, [True, False]))]
    if col.kind == "date":
        if name in ("returned_on",):
            return d.days(3) if n % 2 == 0 else None
        if name in ("date_of_birth", "born_on"):
            return d.days(365 * (4 + 9 * n) + 37 * n)
        if name in ("hired_on", "enrolled_on", "opened_on", "starts_on", "month", "graded_on"):
            return d.days(30 * (n + 1) * 4)
        return d.days(-(7 + 14 * n)) if name in FUTURE else d.days([60, 40, 18, 5, 2][n % 5])
    if col.kind == "datetime":
        offset = [26, 50, 75, 100][n % 4]
        if name in FUTURE:
            return d.hours(-(offset + (2 if name.startswith("ends") else 0)))
        return d.hours([72, 30, 5, 1][n % 4])
    if name == "odometer_km":
        return round(11000 + 390.0 * (n + 1), 1)
    if col.kind in ("num", "money", "float", "int"):
        if name in POOLS:
            return POOLS[name][n % len(POOLS[name])]
        if col.kind == "money":
            pool = PRICES.get(ent.key, [2450.0, 650.0, 1899.0, 89.99, 129.5])
            return pool[n % len(pool)]
        return (n + 1) * (10 if col.kind == "int" else 12.5)
    if name in POOLS:
        return POOLS[name][n % len(POOLS[name])]
    if name == "email":
        return f"contact{n + 1}@example.com"
    if name == "name":
        pool = NAMES.get("vehicle" if ent.key in VEHICLES else ent.key)
        return _distinct(pool, n) if pool else f"{ent.label.title()} {n + 1}"
    if name == "title":
        pool = TITLES.get(ent.key)
        return _distinct(pool, n) if pool else f"{ent.label.capitalize()} {n + 1}"
    if name in ("description", "body"):
        pool = DESCRIPTIONS.get(
            ent.key, ["Routine check", "Follow-up required", "Completed without issues", "Awaiting confirmation"]
        )
        return pool[n % len(pool)]
    if name in ("sku",):
        return f"SKU-{1001 + n}"
    if name == "number":
        return {
            "invoice": f"INV-2026-{101 + n}",
            "room": str([101, 102, 201, 305][n % 4]),
            "flight": ["AI 501", "LH 760", "TP 1352"][n % 3],
        }.get(ent.key, f"{n + 1:04d}")
    return f"{name.replace('_', ' ').capitalize()} {n + 1}"


def _distinct(pool: list[str], n: int) -> str:
    """Names and titles stay unique when there are more rows than samples."""
    base = pool[n % len(pool)]
    return base if n < len(pool) else f"{base} ({n // len(pool) + 1})"


def _rows(ent: Entity, d: Dialect, count: int, counts: dict[str, int]) -> list[dict[str, Any]]:
    rows = []
    for n in range(count):
        row = {c.name: _value(ent, c, n, d, counts) for c in ent.columns if c.name != "created_at"}
        if "full_name" in row and "email" in row:
            row["email"] = row["full_name"].lower().replace(" ", ".") + "@example.com"
        if "litres" in row and "price_per_litre" in row and "odometer_km" in row and ent.fk is not None:
            per_parent = sum(1 for prev in rows if prev.get(ent.fk.name) == row[ent.fk.name])
            row["odometer_km"] = round(11000 + 1500 * (row[ent.fk.name] - 1) + 390.0 * (per_parent + 1), 1)
        rows.append(row)
    return rows


def _sample_row(ent: Entity) -> dict[str, Any]:
    row: dict[str, Any] = {"id": 1}
    for c in ent.columns:
        if c.kind in ("date",):
            row[c.name] = "2026-11-01"
        elif c.kind == "datetime":
            row[c.name] = "2026-11-01T09:30:00+00:00"
        else:
            value = _value(ent, c, 0, Dialect("postgres"), {})
            row[c.name] = value if not isinstance(value, Raw) else None
    return {k: v for k, v in row.items() if v is not None}


def fixtures(entities: list[Entity], d: Dialect) -> tuple[str, dict[str, int]]:
    q = d.q
    blocks: list[str] = []
    counts: dict[str, int] = {}
    for ent in entities:
        lines = [f"{q('id')} SERIAL PRIMARY KEY" if d.pg else f"{q('id')} INT AUTO_INCREMENT PRIMARY KEY"]
        for c in ent.columns:
            line = f"{q(c.name)} {d.ddl_type(c)}"
            if c.required:
                line += " NOT NULL"
            if c.name == "created_at":
                line += " DEFAULT CURRENT_TIMESTAMP" if c.required else " NOT NULL DEFAULT CURRENT_TIMESTAMP"
            if c.kind == "enum" and d.pg:
                line += f" CHECK ({q(c.name)} IN ({', '.join(_literal(v) for v in c.enum)}))"
            if c.ref and d.pg:
                line += f" REFERENCES {q(c.ref)}({q('id')})"
            lines.append(line)
        if not d.pg:
            lines += [f"FOREIGN KEY ({q(c.name)}) REFERENCES {q(c.ref)}({q('id')})" for c in ent.columns if c.ref]
        blocks.append(f"CREATE TABLE {q(ent.table)} (\n  " + ",\n  ".join(lines) + "\n);")
        if d.pg:
            blocks += [f"CREATE INDEX ON {q(ent.table)} ({q(c.name)});" for c in ent.columns if c.ref]
        rows = _rows(ent, d, 3 if not ent.fks and ent.key in PARENT_LIKE else 5, counts)
        counts[ent.table] = len(rows)
        cols = [c.name for c in ent.columns if c.name != "created_at"]
        values = ",\n  ".join("(" + ", ".join(_literal(r[c]) for c in cols) + ")" for r in rows)
        blocks.append(f"INSERT INTO {q(ent.table)} ({', '.join(q(c) for c in cols)}) VALUES\n  {values};")
    return "\n".join(blocks) + "\n", counts


PARENT_LIKE = {
    "bike",
    "motorcycle",
    "scooter",
    "car",
    "vehicle",
    "truck",
    "van",
    "customer",
    "client",
    "user",
    "patient",
    "project",
    "account",
    "student",
    "member",
    "employee",
    "pet",
    "property",
    "store",
    "restaurant",
    "hotel",
    "course",
    "team",
    "device",
    "sensor",
    "warehouse",
    "tenant",
    "guest",
}


def _ordered(entities: list[Entity]) -> list[Entity]:
    """Referenced tables first, so CREATE TABLE and INSERT statements satisfy foreign keys."""
    by_table = {e.table: e for e in entities}

    def depth(e: Entity, seen: frozenset[str] = frozenset()) -> int:
        parents = [by_table[c.ref] for c in e.fks if c.ref in by_table and c.ref not in seen]
        return max((1 + depth(p, seen | {e.table}) for p in parents), default=0)

    return sorted(entities, key=depth)


# --------------------------------------------------------------------------------------
# Assembly.
# --------------------------------------------------------------------------------------


def _slug(text: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return (slug or "custom-server")[:50].strip("-")


def draft_manifest(
    description: str, *, language: str = "python", existing: dict[str, Any] | None = None
) -> tuple[dict[str, Any], str, list[str]]:
    """Return ``(manifest, rationale, warnings)`` for a natural-language description."""
    draft = parse(description)
    warnings: list[str] = []
    entities = [e for e in draft.entities.values()]
    if not entities:
        raise ValueError(
            "No data entities or actions were recognised. Describe what the server should do, for "
            "example: 'list customers, add orders and calculate monthly revenue'."
        )
    domain = draft.domain or entities[0].label
    display = " ".join(w.capitalize() for w in domain.split())
    words = domain.split()
    if not re.search(r"manag|track", domain) and not (len(words) > 1 and words[-1] in KEEP_SUFFIX):
        display += " Manager"
    slug = _slug(display)
    integ_id = re.sub(r"[^a-z0-9_]", "_", domain.lower().replace(" ", "_"))[:40].strip("_") + "_db"
    if not re.match(r"^[a-z]", integ_id):
        integ_id = f"app_{integ_id}"

    if existing:
        sql = next((i for i in existing.get("integrations", []) if i.get("type") in ("postgres", "mysql")), None)
        if sql is not None:
            integ_id = sql["id"]
            draft.engine = sql["type"]

    if draft.engine == "mongodb":
        manifest, notes = _mongo_manifest(draft, entities, slug, display, integ_id, language)
        warnings += notes
    else:
        manifest = _sql_manifest(draft, entities, slug, display, integ_id, language)

    if existing:
        manifest = _merge(existing, manifest)

    unknown = [e.label for e in entities if not e.known]
    rationale_parts = [
        f"Recognised {len(entities)} entities: "
        + ", ".join(f"{e.label}" + (f" (belongs to {e.parent.label})" if e.parent else "") for e in entities)
        + ".",
        f"Generated {len(manifest['tools'])} tools backed by "
        f"{'MongoDB' if draft.engine == 'mongodb' else 'PostgreSQL' if draft.engine == 'postgres' else 'MySQL'}"
        + ("" if draft.engine_named else " (no database was named, so PostgreSQL is assumed)")
        + ".",
    ]
    pending = [t["name"] for t in manifest["tools"] if t.get("approval", {}).get("status") == "pending"]
    if pending:
        rationale_parts.append(
            f"Write tools ({', '.join(pending)}) are drafted with pending approval and are not "
            "generated until someone approves them."
        )
    if not existing:
        rationale_parts.append(
            "Development fixtures create the tables with sample rows so the server runs locally straight away."
        )
    warnings.append(
        f"The tables and SQL are a starting point inferred from your description. Point "
        f"{integ_id.upper()}_{'URI' if draft.engine == 'mongodb' else 'DSN'} at your real database and "
        "adjust the statements to its schema before deploying."
    )
    if unknown:
        warnings.append(
            f"Columns for {', '.join(unknown)} are generic (name, description, status); edit them to match your data."
        )
    for metric in draft.notes:
        warnings.append(f"'{metric.replace('_', ' ')}' was not matched to any entity; add a tool for it manually.")
    return manifest, " ".join(rationale_parts), warnings


def _base(slug: str, display: str, description: str, domain: str | None, language: str) -> dict[str, Any]:
    return {
        "apiVersion": "mcpforge.dev/v1",
        "kind": "MCPServer",
        "metadata": {
            "name": slug,
            "displayName": display,
            "description": description[:4000],
            "version": "0.1.0",
            **({"domain": domain.capitalize()} if domain else {}),
            "tags": ["drafted"],
        },
        "runtime": {"language": language, "transports": ["stdio", "streamable-http"]},
        "auth": {"type": "api_key"},
    }


def _sql_manifest(
    draft: Draft, entities: list[Entity], slug: str, display: str, integ_id: str, language: str
) -> dict[str, Any]:
    d = Dialect(draft.engine)
    ordered = _ordered(entities)
    tools = [t for e in ordered for t in sql_tools(e, d, integ_id)]
    has_writes = any(t.get("operation") in ("write", "destructive") for t in tools)
    seed, _ = fixtures(ordered, d)
    summary = f"{display}: " + ", ".join(sorted({e.label + "s" for e in entities})) + "."
    manifest = _base(slug, display, summary, draft.domain, language)
    manifest |= {
        "integrations": [
            {
                "id": integ_id,
                "type": draft.engine,
                "name": f"{display} database",
                "description": f"{'PostgreSQL' if d.pg else 'MySQL'} database for {display}.",
                "readOnly": not has_writes,
            }
        ],
        "tools": tools,
        "resources": _resources(ordered, d, slug, integ_id),
        "prompts": _prompts(display, tools),
        "devFixtures": {"sql": {integ_id: seed}},
    }
    return manifest


def _search_columns(ent: Entity, limit: int) -> list[Column]:
    named = [c for c in ent.text_columns if c.name in ent.search_by]
    return named or ent.text_columns[:limit]


def _resources(entities: list[Entity], d: Dialect, slug: str, integ_id: str) -> list[dict[str, Any]]:
    out = []
    for ent in entities[:4]:
        cols = ", ".join(d.q(c) for c in ["id", *[c.name for c in ent.columns]])
        out.append(
            {
                "uri": f"{slug}://{ent.table}/{{id}}",
                "name": ent.key if ent.key.endswith("_record") else f"{ent.key}_record",
                "title": f"{ent.label.capitalize()} record",
                "description": f"A single {ent.label} as JSON.",
                "parameterTypes": {"id": "integer"},
                "handler": {
                    "type": "sql",
                    "integration": integ_id,
                    "mode": "one",
                    "statement": f"SELECT {cols}\nFROM {d.q(ent.table)}\nWHERE {d.q('id')} = :id",
                },
            }
        )
    return out


def _prompts(display: str, tools: list[dict[str, Any]]) -> list[dict[str, Any]]:
    readers = [t["name"] for t in tools if t.get("operation", "read") == "read"][:6]
    if not readers:
        return []
    return [
        {
            "name": "overview_report",
            "title": f"{display} overview",
            "description": f"Draft a short status report using the {display} tools.",
            "arguments": [
                {"name": "focus", "description": "Optional topic to focus on, such as a date range or record."}
            ],
            "messages": [
                {
                    "role": "user",
                    "content": f"Using the {display} tools ({', '.join(readers)}), prepare a concise overview of "
                    "the current data. {{ focus }}\nHighlight anything unusual, cite the records you used, and "
                    "finish with suggested next steps.",
                }
            ],
        }
    ]


def _mongo_manifest(
    draft: Draft, entities: list[Entity], slug: str, display: str, integ_id: str, language: str
) -> tuple[dict[str, Any], list[str]]:
    tools: list[dict[str, Any]] = []
    docs: dict[str, list[dict[str, Any]]] = {}
    for ent in entities:
        ent.columns = [c for c in ent.columns if not c.ref]
        ent.parent = None
        coll = ent.table
        props = {c.name: column_schema(c) for c in ent.columns}
        doc_schema = {
            "type": "object",
            "properties": {"_id": {"type": "string"}} | props,
            "required": ["_id", *[c.name for c in ent.columns if c.required and c.name != "created_at"]],
        }
        date = ent.date_column
        status = ent.enum_column
        list_props: dict[str, Any] = {"limit": _paging()["limit"]}
        filt: dict[str, Any] = {}
        if status is not None:
            list_props[status.name] = column_schema(status) | {
                "description": f"Only {ent.label}s with this {status.name}."
            }
            filt[status.name] = "{" + status.name + "}"
        by_status = f", optionally only those with a given {status.name}" if status is not None else ""
        tools.append(
            {
                "name": f"list_{coll}",
                "title": f"List {ent.label}s",
                "description": f"List {ent.label}s{', newest first' if date else ''}{by_status}. Use limit to cap the "
                "number of documents returned.",
                "input": {"type": "object", "properties": list_props},
                "output": {"type": "array", "items": doc_schema},
                "handler": {
                    "type": "mongo",
                    "integration": integ_id,
                    "collection": coll,
                    "operation": "find",
                    "filter": filt,
                    "limit": "{limit}",
                    **({"sort": {date.name: -1}} if date else {}),
                },
                "tags": [coll],
            }
        )
        tools.append(
            {
                "name": f"get_{ent.key}",
                "title": f"Get {ent.label}",
                "description": f"Fetch one {ent.label} by its document id.",
                "input": {
                    "type": "object",
                    "properties": {
                        "id": {
                            "type": "string",
                            "pattern": "^[a-f0-9]{24}$",
                            "description": "Document id (24 hex characters).",
                        }
                    },
                    "required": ["id"],
                },
                "output": doc_schema,
                "handler": {
                    "type": "mongo",
                    "integration": integ_id,
                    "collection": coll,
                    "operation": "find_one",
                    "filter": {"_id": "{id}"},
                },
                "tags": [coll],
            }
        )
        texts = _search_columns(ent, 2)
        if "search" in ent.ops and texts:
            matches = [{c.name: {"$regex": "{query}", "$options": "i"}} for c in texts]
            tools.append(
                {
                    "name": f"search_{coll}",
                    "title": f"Search {ent.label}s",
                    "description": f"Find {ent.label}s whose {' or '.join(c.name.replace('_', ' ') for c in texts)} "
                    "contains the given text (case-insensitive).",
                    "input": {
                        "type": "object",
                        "properties": {
                            "query": {
                                "type": "string",
                                "minLength": 1,
                                "maxLength": 200,
                                "description": "Text to look for; matched literally, not as a pattern.",
                            },
                            "limit": _paging()["limit"],
                        },
                        "required": ["query"],
                    },
                    "output": {"type": "array", "items": doc_schema},
                    "handler": {
                        "type": "mongo",
                        "integration": integ_id,
                        "collection": coll,
                        "operation": "find",
                        "filter": matches[0] if len(matches) == 1 else {"$or": matches},
                        "limit": "{limit}",
                    },
                    "tags": [coll],
                }
            )
        if "create" in ent.ops:
            writable = [c for c in ent.columns if c.name != "created_at"]
            tools.append(
                {
                    "name": f"add_{ent.key}",
                    "title": f"Add {ent.label}",
                    "description": f"Insert a new {ent.label} document.",
                    "operation": "write",
                    "approval": {"status": "pending", "note": APPROVAL_NOTE},
                    "access": {"scopes": [f"{coll}:write"]},
                    "input": {
                        "type": "object",
                        "properties": {
                            c.name: column_schema(c, for_input=True) | {"description": describe_column(c, ent)}
                            for c in writable
                        },
                        "required": [c.name for c in writable if c.required],
                    },
                    "output": {"type": "object", "properties": {"inserted_id": {"type": "string"}}},
                    "handler": {
                        "type": "mongo",
                        "integration": integ_id,
                        "collection": coll,
                        "operation": "insert_one",
                        "document": {c.name: "{" + c.name + "}" for c in writable},
                    },
                    "tags": [coll],
                }
            )
        stock = ent.stock_column
        if stock is not None and any(re.search(r"stock|inventor|level", m) for m in ent.metrics):
            shown = {"_id": {"type": "string"}, stock.name: {"type": "integer"}}
            label_col = next((c for c in ent.columns if c.name in ("name", "title", "sku")), None)
            if label_col is not None:
                shown[label_col.name] = {"type": "string"}
            tools.append(
                {
                    "name": "check_stock_levels",
                    "title": "Check stock levels",
                    "description": f"List {ent.label}s that are low on stock, lowest {stock.name} first.",
                    "input": {
                        "type": "object",
                        "properties": {
                            "threshold": {
                                "type": "integer",
                                "minimum": 0,
                                "maximum": 1000000,
                                "default": 5,
                                "description": f"Report {ent.label}s whose {stock.name} is at or below this.",
                            },
                            "limit": _paging()["limit"],
                        },
                    },
                    "output": {
                        "type": "array",
                        "items": {"type": "object", "properties": shown, "required": ["_id", stock.name]},
                    },
                    "handler": {
                        "type": "mongo",
                        "integration": integ_id,
                        "collection": coll,
                        "operation": "find",
                        "filter": {stock.name: {"$lte": "{threshold}"}},
                        "sort": {stock.name: 1},
                        "projection": {k: 1 for k in shown},
                        "limit": "{limit}",
                    },
                    "tags": [coll],
                }
            )
        rows = _rows(ent, Dialect("postgres"), 4, {})
        if any(c.name == "created_at" for c in ent.columns):
            for k, r in enumerate(rows):
                r.setdefault("created_at", Raw("", timedelta(days=len(rows) - k, hours=3 * k)))
        docs[coll] = [{k: _json_value(v, ent, k) for k, v in r.items()} for r in rows]
    has_writes = any(t.get("operation") == "write" for t in tools)
    manifest = _base(
        slug, display, f"{display}: " + ", ".join(e.label + "s" for e in entities) + ".", draft.domain, language
    )
    manifest |= {
        "integrations": [
            {
                "id": integ_id,
                "type": "mongodb",
                "name": f"{display} database",
                "database": slug.replace("-", "_")[:60],
                "readOnly": not has_writes,
            }
        ],
        "tools": tools,
        "resources": [
            {
                "uri": f"{slug}://{ent.table}/{{id}}",
                "name": ent.key if ent.key.endswith("_record") else f"{ent.key}_record",
                "title": f"{ent.label.capitalize()} record",
                "description": f"A single {ent.label} document as JSON.",
                "handler": {
                    "type": "mongo",
                    "integration": integ_id,
                    "collection": ent.table,
                    "operation": "find_one",
                    "filter": {"_id": "{id}"},
                },
            }
            for ent in entities[:4]
        ],
        "prompts": _prompts(display, tools),
        "devFixtures": {"mongo": {integ_id: docs}},
    }
    return manifest, ["Relationships between collections are not modelled; add reference fields if you need them."]


def _json_value(value: Any, ent: Entity, name: str) -> Any:
    if isinstance(value, Raw):
        col = next(c for c in ent.columns if c.name == name)
        when = datetime.now(UTC).replace(minute=0, second=0, microsecond=0) - value.ago
        return when.date().isoformat() if col.kind == "date" else when.isoformat()
    return value


def _merge(existing: dict[str, Any], drafted: dict[str, Any]) -> dict[str, Any]:
    merged = {k: v for k, v in existing.items()}
    have = {t["name"] for t in existing.get("tools", [])}
    merged["tools"] = [*existing.get("tools", []), *[t for t in drafted["tools"] if t["name"] not in have]]
    have_uris = {r["uri"] for r in existing.get("resources", [])}
    merged["resources"] = [
        *existing.get("resources", []),
        *[r for r in drafted.get("resources", []) if r["uri"] not in have_uris],
    ]
    if not existing.get("integrations"):
        merged["integrations"] = drafted["integrations"]
    if any(t.get("operation") in ("write", "destructive") for t in merged["tools"]):
        for integ in merged.get("integrations", []):
            if integ["id"] in {t["handler"].get("integration") for t in drafted["tools"]}:
                integ["readOnly"] = False
    return merged
