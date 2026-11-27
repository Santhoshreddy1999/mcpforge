"""MongoDB adapter (PyMongo async API).

Filters, documents and pipelines are fixed at generation time; tool arguments are only
substituted into values. ``_id`` values that look like ObjectIds match both the ObjectId and
the plain string form, so tools work whichever id style a collection uses.
"""

from __future__ import annotations

import asyncio
import datetime
import decimal
import uuid
from collections.abc import Mapping
from typing import Any

from ..jsonutil import render_structured
from ..settings import ConfigError, require_env
from .base import Adapter

_WRITE_STAGES = {"$out", "$merge"}


def _id_forms(value: Any) -> list[Any]:
    from bson import ObjectId

    if isinstance(value, str) and ObjectId.is_valid(value):
        return [ObjectId(value), value]
    return [value]


def _coerce_id_condition(condition: Any) -> Any:
    if not isinstance(condition, Mapping):
        forms = _id_forms(condition)
        return {"$in": forms} if len(forms) > 1 else condition
    out: dict[str, Any] = {}
    for op, value in condition.items():
        if op in ("$eq", "$ne"):
            out["$in" if op == "$eq" else "$nin"] = _id_forms(value)
        elif op in ("$in", "$nin") and isinstance(value, list):
            out[op] = [form for item in value for form in _id_forms(item)]
        else:
            out[op] = value
    return out


def _coerce_ids(node: Any) -> Any:
    if isinstance(node, Mapping):
        return {k: _coerce_id_condition(v) if k == "_id" else _coerce_ids(v) for k, v in node.items()}
    if isinstance(node, list):
        return [_coerce_ids(v) for v in node]
    return node


def _bson(node: Any) -> Any:
    """Convert argument values BSON cannot encode: dates become UTC midnight, UUIDs strings."""
    if isinstance(node, Mapping):
        return {k: _bson(v) for k, v in node.items()}
    if isinstance(node, list):
        return [_bson(v) for v in node]
    if isinstance(node, datetime.date) and not isinstance(node, datetime.datetime):
        return datetime.datetime(node.year, node.month, node.day, tzinfo=datetime.UTC)
    if isinstance(node, uuid.UUID):
        return str(node)
    if isinstance(node, decimal.Decimal):
        from bson.decimal128 import Decimal128

        return Decimal128(node)
    return node


def _reject_operator_keys(node: Any) -> None:
    """Rendered values must not introduce query operators (``$where`` etc.) via string keys."""
    if isinstance(node, Mapping):
        for k, v in node.items():
            if k in ("$where", "$function", "$accumulator"):
                raise ValueError(f"Operator {k} is not allowed")
            _reject_operator_keys(v)
    elif isinstance(node, list):
        for v in node:
            _reject_operator_keys(v)


class MongoDatabase(Adapter):
    kind = "mongo"

    def __init__(self, integration_id: str, name: str, *, uri_env: str, database: str | None, read_only: bool) -> None:
        super().__init__(integration_id, name)
        self.uri_env = uri_env
        self.database_name = database
        self.read_only = read_only
        self._client: Any = None
        self._lock = asyncio.Lock()

    async def _db(self) -> Any:
        if self._client is None:
            async with self._lock:
                if self._client is None:
                    from pymongo import AsyncMongoClient

                    self._client = AsyncMongoClient(
                        require_env(self.uri_env),
                        serverSelectionTimeoutMS=5000,
                        connectTimeoutMS=5000,
                        timeoutMS=30000,
                        appname=self.name[:120],
                        # BSON dates are UTC; aware values serialize as RFC 3339 with an offset.
                        tz_aware=True,
                    )
        if self.database_name:
            return self._client[self.database_name]
        default = self._client.get_default_database(default=None)
        if default is None:
            raise ConfigError(f"{self.uri_env} must include a database name, or set it in the manifest")
        return default

    async def run(
        self,
        collection: str,
        operation: str,
        args: Mapping[str, Any],
        *,
        filter: Mapping[str, Any] | None = None,  # noqa: A002 - mirrors the MongoDB term
        projection: Mapping[str, int] | None = None,
        sort: Mapping[str, int] | None = None,
        limit: int | str | None = None,
        document: Mapping[str, Any] | None = None,
        update: Mapping[str, Any] | None = None,
        pipeline: list[Mapping[str, Any]] | None = None,
        require_match: bool = False,
    ) -> Any:
        writes = operation in ("insert_one", "update_one", "delete_one")
        if writes and self.read_only:
            raise self.error(f"{self.name} is configured as read-only.", code="read_only")
        try:
            query = _coerce_ids(_bson(render_structured(dict(filter or {}), args)))
            _reject_operator_keys(query)
            coll = (await self._db())[collection]
            if operation == "find":
                n = self._limit(limit, args)
                cursor = coll.find(query, projection=dict(projection) if projection else None, limit=n)
                if sort:
                    cursor = cursor.sort(list(sort.items()))
                return [doc async for doc in cursor]
            if operation == "find_one":
                return await coll.find_one(query, projection=dict(projection) if projection else None)
            if operation == "count":
                return await coll.count_documents(query)
            if operation == "aggregate":
                stages = _bson(render_structured(list(pipeline or []), args) or [])
                _reject_operator_keys(stages)
                if any(set(stage) & _WRITE_STAGES for stage in stages if isinstance(stage, Mapping)):
                    raise self.error("Aggregation pipelines must not write ($out/$merge).", code="forbidden")
                stages.append({"$limit": self._limit(limit, args)})
                cursor = await coll.aggregate(stages)
                return [doc async for doc in cursor]
            if operation == "insert_one":
                doc = _bson(render_structured(dict(document or {}), args))
                result = await coll.insert_one(doc)
                return {"inserted_id": str(result.inserted_id)}
            if operation == "update_one":
                changes = _bson(render_structured(dict(update or {}), args))
                if not changes or not all(str(k).startswith("$") for k in changes):
                    raise self.error("Updates must use update operators such as $set.", code="invalid_update")
                result = await coll.update_one(query, changes)
                if require_match and result.matched_count == 0:
                    raise self.error("No matching record was found.", code="not_found")
                return {"matched": result.matched_count, "modified": result.modified_count}
            if operation == "delete_one":
                if not query:
                    raise self.error("delete_one requires a non-empty filter.", code="invalid_filter")
                result = await coll.delete_one(query)
                if require_match and result.deleted_count == 0:
                    raise self.error("No matching record was found.", code="not_found")
                return {"deleted": result.deleted_count}
        except ConfigError:
            raise
        except ValueError as exc:
            raise self.error(str(exc), code="invalid_query") from exc
        except Exception as exc:
            if getattr(exc, "integration", None):
                raise
            code = getattr(exc, "code", None)
            label = f" (code {code})" if code is not None else ""
            if code == 11000:
                raise self.error(
                    f"{self.name}: a document with the same unique value already exists.", code="duplicate"
                ) from exc
            raise self.error(
                f"{self.name} rejected the operation: {type(exc).__name__}{label}.", code="database_error"
            ) from exc
        raise self.error(f"Unsupported MongoDB operation {operation!r}.", code="unsupported")

    @staticmethod
    def _limit(limit: int | str | None, args: Mapping[str, Any]) -> int:
        value = render_structured(limit, args) if isinstance(limit, str) else limit
        try:
            n = int(value) if value is not None else 50
        except (TypeError, ValueError):
            n = 50
        return max(1, min(n, 1000))

    async def check(self) -> dict[str, Any]:
        try:
            db = await self._db()
            await asyncio.wait_for(db.command("ping"), timeout=5)
            return {"ok": True, "detail": "connected"}
        except ConfigError as exc:
            return {"ok": False, "detail": str(exc)}
        except Exception as exc:  # noqa: BLE001 - readiness must not raise
            return {"ok": False, "detail": type(exc).__name__}

    async def aclose(self) -> None:
        if self._client is not None:
            client, self._client = self._client, None
            await client.close()
