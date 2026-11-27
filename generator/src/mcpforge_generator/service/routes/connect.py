"""OpenAPI import, database introspection and integration connection tests."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Request

from ...conntest import test_integration
from ...importers.openapi import OpenApiImportError, import_openapi
from ...introspect import IntrospectionError, introspect
from ...introspect.suggest import suggest
from ...netguard import EgressDeniedError, FetchError, fetch_text, private_networks_allowed
from ..errors import ApiError
from ..jobs import run_async, run_sync, settings_of
from ..models import IntegrationTestRequest, IntrospectRequest, OpenApiImportRequest

router = APIRouter(prefix="/v1")


@router.post("/import/openapi")
async def import_openapi_document(body: OpenApiImportRequest, request: Request) -> dict[str, Any]:
    if bool(body.spec) == bool(body.url):
        raise ApiError(400, "invalid_request", "Provide exactly one of spec (the document text) or url.")
    text = body.spec or ""
    if body.url:
        allow = private_networks_allowed(body.allow_private_networks)
        try:
            text = (await run_sync(request, fetch_text, body.url, allow_private=allow)).text
        except EgressDeniedError as exc:
            raise ApiError(400, "egress_denied", str(exc)) from None
        except FetchError as exc:
            raise ApiError(502, "fetch_failed", str(exc)) from None
    try:
        preview = await run_sync(
            request,
            import_openapi,
            text,
            integration_key=body.integration_key,
            base_url=body.base_url,
            max_tools=body.max_tools,
            source_url=body.url,
            reserved_tool_names=set(body.existing_tool_names) or None,
        )
    except OpenApiImportError as exc:
        raise ApiError(400, "invalid_openapi", str(exc)) from None
    return preview.to_dict()


@router.post("/introspect")
async def introspect_database(body: IntrospectRequest, request: Request) -> dict[str, Any]:
    allow = private_networks_allowed(body.allow_private_networks)
    try:
        snapshot = await run_async(
            introspect(body.engine, body.dsn, schema=body.db_schema, database=body.database, allow_private=allow),
            seconds=settings_of(request).request_timeout,
        )
    except IntrospectionError as exc:
        status = 400 if exc.code in ("invalid_dsn", "egress_denied") else 502
        raise ApiError(status, exc.code, str(exc)) from None
    suggestions = await run_sync(request, suggest, snapshot, body.integration_key, include_writes=body.include_writes)
    return {
        "snapshot": snapshot.to_dict(),
        "tools": suggestions.tools,
        "resources": suggestions.resources,
        "warnings": suggestions.warnings,
    }


@router.post("/integrations/test")
async def test_connection(body: IntegrationTestRequest, request: Request) -> dict[str, Any]:
    allow = private_networks_allowed(body.allow_private_networks)
    return await run_async(
        test_integration(body.integration, body.env, allow_private=allow),
        seconds=settings_of(request).request_timeout,
    )
