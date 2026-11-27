"""PostgreSQL (asyncpg) and MySQL (aiomysql) adapter.

Statements are fixed at generation time and only ever receive values through bind
parameters. ``:name`` placeholders are compiled to the driver's positional syntax. Read
statements run inside read-only transactions, and read-only integrations additionally put
every session into read-only mode, so a misconfigured statement cannot modify data.
"""

from __future__ import annotations

import asyncio
import json
import re
import ssl
from collections.abc import Mapping
from datetime import UTC, date, datetime, time
from functools import lru_cache
from typing import Any
from urllib.parse import parse_qs, unquote, urlsplit

from .. import config
from ..settings import ConfigError, require_env
from .base import Adapter

_PARAM = re.compile(r"\$?[A-Za-z_][A-Za-z0-9_]*")
_MYSQL_JSON = 245


def _parse_date(value: str) -> date:
    return datetime.fromisoformat(value).date() if len(value) > 10 else date.fromisoformat(value)


def _parse_naive_timestamp(value: str) -> datetime:
    parsed = datetime.fromisoformat(value)
    return parsed.astimezone(UTC).replace(tzinfo=None) if parsed.tzinfo else parsed


def _parse_naive_time(value: str) -> time:
    return time.fromisoformat(value).replace(tzinfo=None)


_PG_TEMPORAL = {
    "date": _parse_date,
    "timestamp": _parse_naive_timestamp,
    "timestamptz": datetime.fromisoformat,
    "time": _parse_naive_time,
    "timetz": time.fromisoformat,
}


def _encode_json(value: Any) -> str:
    return value if isinstance(value, str) else json.dumps(value)


async def _init_pg_connection(conn: Any) -> None:
    # asyncpg returns json/jsonb as text by default; tools expose them as structured values.
    for name in ("json", "jsonb"):
        await conn.set_type_codec(name, encoder=_encode_json, decoder=json.loads, schema="pg_catalog")


def _utc_row(row: dict[str, Any]) -> dict[str, Any]:
    # Timestamps without a zone are UTC by convention (MySQL sessions run in UTC); tagging them keeps
    # outputs valid RFC 3339 date-times, which strict clients require.
    for key, value in row.items():
        if isinstance(value, datetime) and value.tzinfo is None:
            row[key] = value.replace(tzinfo=UTC)
    return row


def _decode_json_columns(row: dict[str, Any], columns: list[str]) -> dict[str, Any]:
    for column in columns:
        value = row.get(column)
        if isinstance(value, (str, bytes)):
            try:
                row[column] = json.loads(value)
            except ValueError:
                pass
    return row


@lru_cache(maxsize=512)
def compile_statement(statement: str, dialect: str) -> tuple[str, tuple[str, ...]]:
    """Rewrite ``:name`` parameters outside literals/comments into driver placeholders.

    Returns the rewritten SQL and the argument names in positional order. PostgreSQL reuses
    ``$n`` for repeated names; MySQL repeats the value and escapes literal ``%``.
    """
    out: list[str] = []
    order: list[str] = []
    index: dict[str, int] = {}
    i, n = 0, len(statement)
    while i < n:
        c = statement[i]
        if c in ("'", '"', "`"):
            j = i + 1
            while j < n:
                if statement[j] == c:
                    if j + 1 < n and statement[j + 1] == c:
                        j += 2
                        continue
                    break
                if statement[j] == "\\" and c == "'":
                    j += 2
                    continue
                j += 1
            chunk = statement[i : j + 1]
            out.append(chunk.replace("%", "%%") if dialect == "mysql" else chunk)
            i = j + 1
            continue
        if statement.startswith("--", i):
            end = statement.find("\n", i)
            end = n if end == -1 else end
            out.append(statement[i:end].replace("%", "%%") if dialect == "mysql" else statement[i:end])
            i = end
            continue
        if statement.startswith("/*", i):
            end = statement.find("*/", i + 2)
            end = n if end == -1 else end + 2
            out.append(statement[i:end].replace("%", "%%") if dialect == "mysql" else statement[i:end])
            i = end
            continue
        if c == ":" and statement.startswith("::", i):
            out.append("::")
            i += 2
            continue
        if c == ":" and (i == 0 or statement[i - 1] != ":"):
            m = _PARAM.match(statement, i + 1)
            if m:
                name = m.group(0)
                if dialect == "postgres":
                    if name not in index:
                        order.append(name)
                        index[name] = len(order)
                    out.append(f"${index[name]}")
                else:
                    order.append(name)
                    out.append("%s")
                i = m.end()
                continue
        out.append("%%" if c == "%" and dialect == "mysql" else c)
        i += 1
    return "".join(out), tuple(order)


def _rowcount(status: str) -> int:
    parts = status.split()
    return int(parts[-1]) if parts and parts[-1].isdigit() else 0


class SqlDatabase(Adapter):
    kind = "sql"

    def __init__(
        self,
        integration_id: str,
        name: str,
        *,
        dialect: str,
        dsn_env: str,
        read_only: bool,
        pool_min: int,
        pool_max: int,
        statement_timeout_ms: int,
        default_schema: str | None,
    ) -> None:
        super().__init__(integration_id, name)
        if dialect not in ("postgres", "mysql"):
            raise ValueError(f"Unsupported SQL dialect {dialect!r}")
        self.dialect = dialect
        self.dsn_env = dsn_env
        self.read_only = read_only
        self.pool_min = pool_min
        self.pool_max = pool_max
        self.statement_timeout_ms = statement_timeout_ms
        self.default_schema = default_schema
        self._pool: Any = None
        self._lock = asyncio.Lock()

    def _bind(self, statement: str, args: Mapping[str, Any]) -> tuple[str, list[Any]]:
        sql, names = compile_statement(statement, self.dialect)
        return sql, [args.get(name) for name in names]

    async def _get_pool(self) -> Any:
        if self._pool is not None:
            return self._pool
        async with self._lock:
            if self._pool is None:
                dsn = require_env(self.dsn_env)
                try:
                    self._pool = await (self._pg_pool(dsn) if self.dialect == "postgres" else self._mysql_pool(dsn))
                except ConfigError:
                    raise
                except Exception as exc:
                    raise self.error(
                        f"Cannot connect to {self.name} ({type(exc).__name__}).", code="database_unavailable"
                    ) from exc
        return self._pool

    async def _pg_pool(self, dsn: str) -> Any:
        import asyncpg

        server_settings = {
            "application_name": config.SERVER_NAME[:63],
            "statement_timeout": str(self.statement_timeout_ms),
        }
        if self.read_only:
            server_settings["default_transaction_read_only"] = "on"
        if self.default_schema:
            server_settings["search_path"] = self.default_schema
        return await asyncpg.create_pool(
            dsn,
            min_size=self.pool_min,
            max_size=self.pool_max,
            command_timeout=self.statement_timeout_ms / 1000 + 5,
            server_settings=server_settings,
            timeout=10,
            init=_init_pg_connection,
        )

    async def _mysql_pool(self, dsn: str) -> Any:
        import aiomysql
        from pymysql.constants import CLIENT

        parts = urlsplit(dsn)
        if parts.scheme not in ("mysql", "mysql+aiomysql"):
            raise ConfigError(f"{self.dsn_env} must be a mysql:// URL")
        options = {k: v[-1] for k, v in parse_qs(parts.query).items()}
        ssl_ctx = None
        if options.get("ssl", options.get("ssl-mode", "")).lower() in ("1", "true", "required", "verify_identity"):
            ssl_ctx = ssl.create_default_context()
        init = f"SET SESSION max_execution_time = {int(self.statement_timeout_ms)}, SESSION time_zone = '+00:00'"
        if self.read_only:
            init += ", SESSION transaction_read_only = 1"
        return await aiomysql.create_pool(
            host=parts.hostname or "localhost",
            port=parts.port or 3306,
            user=unquote(parts.username or ""),
            password=unquote(parts.password or ""),
            db=(parts.path or "/").lstrip("/") or None,
            minsize=self.pool_min,
            maxsize=self.pool_max,
            autocommit=False,
            charset="utf8mb4",
            connect_timeout=10,
            init_command=init,
            ssl=ssl_ctx,
            # Row counts report matched rows, as in PostgreSQL, so an UPDATE that changes nothing still counts.
            client_flag=CLIENT.FOUND_ROWS,
        )

    # -- public API used by generated tools ----------------------------------------------------

    async def fetch_many(
        self, statement: str, args: Mapping[str, Any], *, max_rows: int = 200, write: bool = False
    ) -> list[dict[str, Any]]:
        return await self._run(statement, args, mode="many", max_rows=max_rows, write=write)

    async def fetch_one(self, statement: str, args: Mapping[str, Any], *, write: bool = False) -> dict[str, Any] | None:
        rows = await self._run(statement, args, mode="many", max_rows=1, write=write)
        return rows[0] if rows else None

    async def fetch_scalar(self, statement: str, args: Mapping[str, Any], *, write: bool = False) -> Any:
        row = await self.fetch_one(statement, args, write=write)
        return next(iter(row.values())) if row else None

    async def execute(self, statement: str, args: Mapping[str, Any], *, require_match: bool = False) -> dict[str, Any]:
        result = await self._run(statement, args, mode="execute", max_rows=0, write=True)
        if require_match and not result.get("rowcount"):
            raise self.error("No matching record was found.", code="not_found")
        return result

    async def _run(self, statement: str, args: Mapping[str, Any], *, mode: str, max_rows: int, write: bool) -> Any:
        if write and self.read_only:
            raise self.error(f"{self.name} is configured as read-only.", code="read_only")
        pool = await self._get_pool()
        sql, params = self._bind(statement, args)
        try:
            if self.dialect == "postgres":
                return await self._run_pg(pool, sql, params, mode=mode, max_rows=max_rows, write=write)
            return await self._run_mysql(pool, sql, params, mode=mode, max_rows=max_rows, write=write)
        except Exception as exc:
            if getattr(exc, "integration", None):
                raise
            raise self.error(self._describe(exc), code="database_error") from exc

    async def _run_pg(self, pool: Any, sql: str, params: list[Any], *, mode: str, max_rows: int, write: bool) -> Any:
        async with pool.acquire() as conn:
            async with conn.transaction(readonly=not write):
                statement = await conn.prepare(sql)
                params = self._coerce_pg_params(statement.get_parameters(), params)
                if mode == "execute":
                    await statement.fetch(*params)
                    return {"rowcount": _rowcount(statement.get_statusmsg())}
                cursor = await statement.cursor(*params)
                records = await cursor.fetch(max_rows)
                return [_utc_row(dict(r)) for r in records]

    def _coerce_pg_params(self, types: Any, params: list[Any]) -> list[Any]:
        """asyncpg needs date/time objects for temporal parameters; tool inputs carry ISO 8601 strings."""
        out = list(params)
        for i, (pg_type, value) in enumerate(zip(types, params, strict=False)):
            parse = _PG_TEMPORAL.get(pg_type.name)
            if parse is None or not isinstance(value, str):
                continue
            try:
                out[i] = parse(value.strip())
            except ValueError:
                raise self.error(
                    f"'{value[:40]}' is not a valid {pg_type.name} value; use ISO 8601 (for example 2026-01-31).",
                    code="invalid_argument",
                ) from None
        return out

    async def _run_mysql(self, pool: Any, sql: str, params: list[Any], *, mode: str, max_rows: int, write: bool) -> Any:
        import aiomysql

        async with pool.acquire() as conn:
            async with conn.cursor(aiomysql.DictCursor) as cur:
                await cur.execute("START TRANSACTION" if write else "START TRANSACTION READ ONLY")
                try:
                    await cur.execute(sql, tuple(params))
                    if mode == "execute":
                        result: Any = {"rowcount": cur.rowcount}
                        if cur.lastrowid:
                            result["last_insert_id"] = cur.lastrowid
                    else:
                        rows = await cur.fetchmany(max_rows)
                        json_columns = [d[0] for d in cur.description or () if d[1] == _MYSQL_JSON]
                        result = [_utc_row(_decode_json_columns(dict(r), json_columns)) for r in rows]
                    await conn.commit()
                    return result
                except BaseException:
                    await conn.rollback()
                    raise

    def _describe(self, exc: Exception) -> str:
        """Database errors are summarised by class, SQLSTATE and constraint name; driver messages may echo data."""
        errno = exc.args[0] if exc.args and isinstance(exc.args[0], int) else None
        sqlstate = getattr(exc, "sqlstate", None)
        # MySQL error numbers are more specific than its SQLSTATEs (42000 covers syntax and permission errors).
        code = errno if self.dialect == "mysql" and errno is not None else (sqlstate or errno)
        hints = {
            "23505": "a record with the same unique value already exists",
            "23503": "a referenced record does not exist, or the record is still referenced",
            "23502": "a required value is missing",
            "23514": "a value violates a check constraint",
            "22001": "a value is too long for its column",
            "22003": "a number is out of range for its column",
            "22007": "a date or time has an invalid format",
            "22P02": "a value has an invalid format",
            "40001": "the transaction conflicted with a concurrent one; retry it",
            "40P01": "the transaction was aborted to resolve a deadlock; retry it",
            "57014": "the statement timed out",
            "25006": "the database rejected a write in a read-only transaction",
            "42501": "the database user lacks permission for this statement",
            "42601": "the statement has a syntax error",
            "42P01": "a table in the statement does not exist",
            "42703": "a column in the statement does not exist",
            "42883": "no function or operator matches these argument types; add a CAST",
            "42P18": "the type of a parameter could not be determined; add a CAST",
            "42804": "a value has the wrong data type; add a CAST",
            1048: "a required value is missing",
            1054: "a column in the statement does not exist",
            1064: "the statement has a syntax error or uses a reserved word as a name",
            1146: "a table in the statement does not exist",
            1062: "a record with the same unique value already exists",
            1213: "the transaction was aborted to resolve a deadlock; retry it",
            1264: "a number is out of range for its column",
            1366: "a value has an invalid format",
            1406: "a value is too long for its column",
            1451: "other records still reference this record",
            1452: "a referenced record does not exist",
            3024: "the statement timed out",
            3819: "a value violates a check constraint",
            1792: "the database rejected a write in a read-only transaction",
            1142: "the database user lacks permission for this statement",
        }
        reason = hints.get(code) if code is not None else None
        constraint = getattr(exc, "constraint_name", None)
        if constraint is None and code == 3819 and len(exc.args) > 1:
            match = re.search(r"constraint '([\w$]+)'", str(exc.args[1]))
            constraint = match.group(1) if match else None
        details = [f'constraint "{constraint}"'] if constraint else []
        if code is not None:
            details.append(f"code {code}")
        label = f" ({', '.join(details)})" if details else ""
        return f"{self.name} rejected the operation: {reason or type(exc).__name__}{label}."

    async def check(self) -> dict[str, Any]:
        try:
            await asyncio.wait_for(self.fetch_scalar("SELECT 1", {}), timeout=5)
            return {"ok": True, "detail": "connected"}
        except ConfigError as exc:
            return {"ok": False, "detail": str(exc)}
        except Exception as exc:  # noqa: BLE001 - readiness must not raise
            return {"ok": False, "detail": str(exc) if getattr(exc, "integration", None) else type(exc).__name__}

    async def aclose(self) -> None:
        if self._pool is None:
            return
        pool, self._pool = self._pool, None
        if self.dialect == "postgres":
            await pool.close()
        else:
            pool.close()
            await pool.wait_closed()
