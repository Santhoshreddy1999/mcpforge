"""Read-only database introspection: catalog snapshot plus suggested tools and resources.

Connections are opened read-only, use short timeouts and read catalog metadata (MongoDB
collections are sampled to infer field types; values never leave this module). DSNs are used
for the duration of a call and never logged or returned.
"""

from __future__ import annotations

import asyncio
import re
from dataclasses import dataclass, field
from typing import Any, Literal
from urllib.parse import unquote, urlsplit

from ..netguard import EgressDeniedError, check_host

Engine = Literal["postgres", "mysql", "mongodb"]
ENGINES: tuple[str, ...] = ("postgres", "mysql", "mongodb")
DEFAULT_PORTS = {"postgres": 5432, "mysql": 3306, "mongodb": 27017}
MAX_TABLES = 200


class IntrospectionError(Exception):
    """Connection or catalog failure; the message never contains credentials.

    ``code`` is ``invalid_dsn`` or ``egress_denied`` for problems with the request itself and
    ``introspection_failed`` when the database could not be reached or read.
    """

    def __init__(self, message: str, *, code: str = "introspection_failed") -> None:
        super().__init__(message)
        self.code = code


@dataclass
class Column:
    name: str
    type: str
    nullable: bool = True
    default: str | None = None
    primary_key: bool = False
    json_type: str = "string"
    format: str | None = None
    enum: list[str] | None = None
    items: str | None = None

    def to_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {
            "name": self.name,
            "type": self.type,
            "nullable": self.nullable,
            "primaryKey": self.primary_key,
        }
        if self.default is not None:
            out["default"] = self.default
        return out


@dataclass
class ForeignKey:
    columns: list[str]
    ref_table: str
    ref_columns: list[str]

    def to_dict(self) -> dict[str, Any]:
        return {"columns": self.columns, "refTable": self.ref_table, "refColumns": self.ref_columns}


@dataclass
class Table:
    name: str
    kind: Literal["table", "view", "collection"] = "table"
    schema: str | None = None
    row_estimate: int | None = None
    columns: list[Column] = field(default_factory=list)
    foreign_keys: list[ForeignKey] = field(default_factory=list)

    @property
    def primary_key(self) -> list[Column]:
        return [c for c in self.columns if c.primary_key]

    def to_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {
            "name": self.name,
            "kind": self.kind,
            "columns": [c.to_dict() for c in self.columns],
            "foreignKeys": [f.to_dict() for f in self.foreign_keys],
        }
        if self.schema is not None:
            out["schema"] = self.schema
        if self.row_estimate is not None and self.row_estimate >= 0:
            out["rowEstimate"] = self.row_estimate
        return out


@dataclass
class Snapshot:
    engine: str
    database: str | None = None
    tables: list[Table] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {"engine": self.engine, "tables": [t.to_dict() for t in self.tables]}
        if self.database:
            out["database"] = self.database
        return out


def redact(message: str, dsn: str) -> str:
    """Strip the password (and the DSN itself) from driver error messages."""
    parts = urlsplit(dsn)
    for secret in {dsn, parts.password or "", unquote(parts.password or "")}:
        if secret and len(secret) >= 3:
            message = message.replace(secret, "[REDACTED]")
    return re.sub(r"://[^@\s/]+@", "://[REDACTED]@", message)


def dsn_hosts(engine: str, dsn: str) -> list[tuple[str, int]]:
    parts = urlsplit(dsn)
    schemes = {"postgres": ("postgres", "postgresql"), "mysql": ("mysql",), "mongodb": ("mongodb", "mongodb+srv")}
    if parts.scheme not in schemes[engine]:
        raise IntrospectionError(f"DSN scheme must be one of {', '.join(schemes[engine])}://", code="invalid_dsn")
    netloc = parts.netloc.rsplit("@", 1)[-1]
    if not netloc:
        raise IntrospectionError("DSN has no host.", code="invalid_dsn")
    if parts.scheme == "mongodb+srv":
        return _srv_targets(netloc)
    hosts = []
    for item in netloc.split(","):
        if item.startswith("["):
            host, _, rest = item[1:].partition("]")
            port = rest.lstrip(":")
        else:
            host, _, port = item.partition(":")
        hosts.append((host, int(port) if port.isdigit() else DEFAULT_PORTS[engine]))
    return hosts


def _srv_targets(name: str) -> list[tuple[str, int]]:
    import dns.resolver

    try:
        answers = dns.resolver.resolve(f"_mongodb._tcp.{name}", "SRV", lifetime=5)
    except Exception as exc:  # noqa: BLE001 - dnspython raises many unrelated exception types
        raise IntrospectionError(f"Cannot resolve SRV record for {name}: {exc.__class__.__name__}") from None
    return [(str(a.target).rstrip("."), int(a.port)) for a in answers]


def check_dsn(engine: str, dsn: str, *, allow_private: bool) -> None:
    for host, port in dsn_hosts(engine, dsn):
        try:
            check_host(host, port, allow_private=allow_private)
        except EgressDeniedError as exc:
            raise IntrospectionError(str(exc), code="egress_denied") from None


async def introspect(
    engine: str,
    dsn: str,
    *,
    schema: str | None = None,
    database: str | None = None,
    allow_private: bool = False,
    timeout: float = 20.0,
    max_tables: int = MAX_TABLES,
) -> Snapshot:
    if engine not in ENGINES:
        raise IntrospectionError(f"engine must be one of: {', '.join(ENGINES)}.", code="invalid_dsn")
    if schema is not None and not re.fullmatch(r"[A-Za-z_][A-Za-z0-9_$]{0,62}", schema):
        raise IntrospectionError("schema must be a plain identifier.", code="invalid_dsn")
    await asyncio.to_thread(check_dsn, engine, dsn, allow_private=allow_private)
    try:
        async with asyncio.timeout(timeout):
            if engine == "postgres":
                from .postgres import introspect_postgres

                return await introspect_postgres(dsn, schema=schema, max_tables=max_tables)
            if engine == "mysql":
                from .mysql import introspect_mysql

                return await introspect_mysql(dsn, database=database or schema, max_tables=max_tables)
            from .mongo import introspect_mongo

            return await introspect_mongo(dsn, database=database, max_collections=min(max_tables, 50))
    except TimeoutError:
        raise
    except IntrospectionError as exc:
        raise IntrospectionError(redact(str(exc), dsn), code=exc.code) from None
    except Exception as exc:  # noqa: BLE001 - driver errors are reported, never raised raw
        raise IntrospectionError(redact(f"{exc.__class__.__name__}: {exc}", dsn)) from None
