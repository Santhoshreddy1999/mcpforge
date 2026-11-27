from __future__ import annotations

import datetime
import decimal
from collections import Counter
from typing import Any

from . import Column, IntrospectionError, Snapshot, Table

SAMPLE_SIZE = 50


def _bson_type(value: Any) -> tuple[str, str | None]:
    from bson import Decimal128, Int64, ObjectId

    if isinstance(value, bool):
        return "boolean", None
    if isinstance(value, (int, Int64)):
        return "integer", None
    if isinstance(value, (float, Decimal128, decimal.Decimal)):
        return "number", None
    if isinstance(value, datetime.datetime):
        return "string", "date-time"
    if isinstance(value, ObjectId):
        return "string", "objectid"
    if isinstance(value, dict):
        return "object", None
    if isinstance(value, list):
        return "array", None
    return "string", None


def infer_columns(documents: list[dict[str, Any]]) -> list[Column]:
    types: dict[str, Counter[tuple[str, str | None]]] = {}
    present: Counter[str] = Counter()
    item_types: dict[str, Counter[str]] = {}
    for doc in documents:
        for key, value in doc.items():
            if value is None:
                continue
            present[key] += 1
            types.setdefault(key, Counter())[_bson_type(value)] += 1
            if isinstance(value, list):
                for item in value[:20]:
                    item_types.setdefault(key, Counter())[_bson_type(item)[0]] += 1
    columns = []
    total = len(documents)
    ordered = ["_id", *[k for k in types if k != "_id"]]
    for key in ordered:
        if key not in types:
            continue
        counts = types[key]
        (json_type, fmt), _ = counts.most_common(1)[0]
        if len({t for t, _ in counts}) > 1 and {t for t, _ in counts} != {"integer", "number"}:
            json_type, fmt = "string", None
        elif {t for t, _ in counts} == {"integer", "number"}:
            json_type = "number"
        label = "objectId" if fmt == "objectid" else json_type if fmt is None else f"{json_type}:{fmt}"
        columns.append(
            Column(
                name=key,
                type=label,
                nullable=present[key] < total,
                primary_key=key == "_id",
                json_type=json_type,
                format=fmt if fmt in ("date-time",) else None,
                items=item_types[key].most_common(1)[0][0] if key in item_types else None,
            )
        )
    return columns


async def introspect_mongo(dsn: str, *, database: str | None, max_collections: int) -> Snapshot:
    from pymongo import AsyncMongoClient
    from pymongo.errors import ConfigurationError, PyMongoError

    client: AsyncMongoClient[dict[str, Any]] = AsyncMongoClient(
        dsn,
        serverSelectionTimeoutMS=8000,
        connectTimeoutMS=8000,
        socketTimeoutMS=10000,
        appname="mcpforge-introspect",
        readPreference="secondaryPreferred",
    )
    try:
        db_name = database
        if not db_name:
            try:
                db_name = client.get_default_database().name
            except ConfigurationError:
                db_name = None
        if not db_name:
            raise IntrospectionError(
                "A database name is required (in the connection string or the database field).", code="invalid_dsn"
            )
        db = client[db_name]
        snapshot = Snapshot("mongodb", db_name)
        infos = [c async for c in await db.list_collections()]
        infos = [c for c in infos if not str(c["name"]).startswith("system.")]
        infos.sort(key=lambda c: c["name"])
        if len(infos) > max_collections:
            snapshot.warnings.append(f"Only the first {max_collections} collections were sampled.")
            infos = infos[:max_collections]
        for info in infos:
            name = str(info["name"])
            kind = "view" if info.get("type") == "view" else "collection"
            coll = db[name]
            estimate = None
            if kind == "collection":
                try:
                    estimate = int(await coll.estimated_document_count(maxTimeMS=5000))
                except PyMongoError:
                    estimate = None
            docs = [d async for d in coll.find({}, limit=SAMPLE_SIZE, max_time_ms=5000)]
            columns = infer_columns(docs)
            if not columns:
                columns = [Column("_id", "objectId", False, None, True, "string")]
            snapshot.tables.append(Table(name, kind, None, estimate, columns))
        if not snapshot.tables:
            snapshot.warnings.append(f"No collections were found in database {db_name}.")
        return snapshot
    finally:
        await client.close()
