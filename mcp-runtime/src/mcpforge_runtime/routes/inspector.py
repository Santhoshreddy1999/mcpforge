"""Inspector session routes."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Query, Request, Response

from ..errors import ApiError
from ..models import CallToolRequest, CreateSessionRequest, GetPromptRequest, ReadResourceRequest

router = APIRouter(prefix="/v1/inspector", tags=["inspector"])


@router.post("/sessions", status_code=201)
async def create_session(body: CreateSessionRequest, request: Request) -> dict[str, Any]:
    mgr = request.app.state.session_manager
    registry = request.app.state.registry
    session = await mgr.create_session(body, registry)
    return session.to_dict()


@router.get("/sessions/{sid}")
async def get_session(sid: str, request: Request) -> dict[str, Any]:
    mgr = request.app.state.session_manager
    session = mgr.get(sid)
    if session is None:
        raise ApiError(404, "session_not_found", f"Inspector session {sid} not found.")
    session.touch()
    return session.to_dict()


@router.get("/sessions/{sid}/catalog")
async def get_catalog(sid: str, request: Request) -> dict[str, Any]:
    mgr = request.app.state.session_manager
    metrics = request.app.state.metrics
    try:
        result = await mgr.catalog(sid)
        metrics.inspector_calls.labels("catalog", "ok").inc()
        return result
    except ApiError:
        metrics.inspector_calls.labels("catalog", "error").inc()
        raise


@router.post("/sessions/{sid}/call-tool")
async def call_tool(sid: str, body: CallToolRequest, request: Request) -> dict[str, Any]:
    mgr = request.app.state.session_manager
    metrics = request.app.state.metrics
    import time

    start = time.monotonic()
    try:
        result = await mgr.call_tool(sid, body.name, body.arguments, timeout=float(body.timeoutSeconds))
        metrics.inspector_calls.labels("call-tool", "ok").inc()
        metrics.inspector_duration.observe(time.monotonic() - start)
        return result
    except ApiError:
        metrics.inspector_calls.labels("call-tool", "error").inc()
        metrics.inspector_duration.observe(time.monotonic() - start)
        raise


@router.post("/sessions/{sid}/read-resource")
async def read_resource(sid: str, body: ReadResourceRequest, request: Request) -> dict[str, Any]:
    mgr = request.app.state.session_manager
    metrics = request.app.state.metrics
    try:
        result = await mgr.read_resource(sid, body.uri)
        metrics.inspector_calls.labels("read-resource", "ok").inc()
        return result
    except ApiError:
        metrics.inspector_calls.labels("read-resource", "error").inc()
        raise


@router.post("/sessions/{sid}/get-prompt")
async def get_prompt(sid: str, body: GetPromptRequest, request: Request) -> dict[str, Any]:
    mgr = request.app.state.session_manager
    metrics = request.app.state.metrics
    try:
        result = await mgr.get_prompt(sid, body.name, body.arguments)
        metrics.inspector_calls.labels("get-prompt", "ok").inc()
        return result
    except ApiError:
        metrics.inspector_calls.labels("get-prompt", "error").inc()
        raise


@router.post("/sessions/{sid}/ping")
async def ping(sid: str, request: Request) -> dict[str, Any]:
    mgr = request.app.state.session_manager
    metrics = request.app.state.metrics
    result = await mgr.ping(sid)
    metrics.inspector_calls.labels("ping", "ok" if result["ok"] else "error").inc()
    return result


@router.get("/sessions/{sid}/trace")
async def get_trace(sid: str, request: Request, after: int = Query(0, ge=0)) -> dict[str, Any]:
    mgr = request.app.state.session_manager
    return mgr.trace(sid, after)


@router.delete("/sessions/{sid}", status_code=204)
async def delete_session(sid: str, request: Request) -> Response:
    mgr = request.app.state.session_manager
    if not mgr.remove(sid):
        raise ApiError(404, "session_not_found", f"Inspector session {sid} not found.")
    return Response(status_code=204)
