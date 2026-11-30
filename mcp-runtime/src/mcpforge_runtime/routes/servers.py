"""Server lifecycle routes: list, start, stop, restart, delete, logs."""

from __future__ import annotations

import threading
from typing import Any

from fastapi import APIRouter, Query, Request, Response

from ..drivers import docker_driver, process_driver
from ..errors import ApiError
from ..models import SERVER_ID_RE, RuntimeServer, StartRequest
from ..state import ServerEntry

router = APIRouter(prefix="/v1/servers", tags=["servers"])


def _validate_server_id(server_id: str) -> None:
    if not SERVER_ID_RE.match(server_id):
        raise ApiError(400, "bad_request", f"Invalid serverId: must match {SERVER_ID_RE.pattern}")


@router.get("")
async def list_servers(request: Request) -> list[RuntimeServer]:
    registry = request.app.state.registry
    return registry.all_servers()


@router.post("/{server_id}/start", status_code=202)
async def start_server(server_id: str, body: StartRequest, request: Request) -> RuntimeServer:
    _validate_server_id(server_id)
    settings = request.app.state.settings
    registry = request.app.state.registry
    metrics = request.app.state.metrics

    driver = settings.driver

    if driver == "docker":
        info = docker_driver.docker_info()
        if not info.get("available"):
            raise ApiError(503, "driver_unavailable", f"Docker is not available: {info.get('error', 'unknown')}")
    elif driver == "process":
        process_driver.ensure_allowed(settings)

    existing = registry.get(server_id)
    if existing and existing.server.status == "RUNNING":
        if driver == "docker":
            docker_driver.stop_container(server_id, registry)
        else:
            process_driver.stop_process(server_id, registry)

    server = RuntimeServer(
        serverId=server_id,
        projectId=body.projectId,
        versionId=body.versionId,
        status="BUILDING",
        driver="docker" if driver == "docker" else "process",
        isolation="container" if driver == "docker" else "process",
    )
    entry = ServerEntry(server, start_request=body)
    registry.put(server_id, entry)

    if driver == "docker":
        t = threading.Thread(
            target=docker_driver.build_and_start,
            args=(server_id, body, settings, registry, entry.logs),
            daemon=True,
        )
        t.start()
    else:
        t = threading.Thread(
            target=process_driver.build_and_start,
            args=(server_id, body, settings, registry, entry.logs),
            daemon=True,
        )
        t.start()

    metrics.builds_total.labels("started").inc()
    return server


@router.get("/{server_id}")
async def get_server(server_id: str, request: Request) -> RuntimeServer:
    _validate_server_id(server_id)
    entry = request.app.state.registry.get(server_id)
    if entry is None:
        raise ApiError(404, "server_not_found", f"Server {server_id} not found.")
    return entry.server


@router.post("/{server_id}/stop")
async def stop_server(server_id: str, request: Request) -> RuntimeServer:
    _validate_server_id(server_id)
    registry = request.app.state.registry
    settings = request.app.state.settings
    entry = registry.get(server_id)
    if entry is None:
        raise ApiError(404, "server_not_found", f"Server {server_id} not found.")

    if settings.driver == "docker":
        result = docker_driver.stop_container(server_id, registry)
    else:
        result = process_driver.stop_process(server_id, registry)
    if result is None:
        raise ApiError(404, "server_not_found", f"Server {server_id} not found.")
    return result


@router.post("/{server_id}/restart", status_code=202)
async def restart_server(server_id: str, request: Request) -> RuntimeServer:
    _validate_server_id(server_id)
    registry = request.app.state.registry
    settings = request.app.state.settings
    entry = registry.get(server_id)
    if entry is None:
        raise ApiError(404, "server_not_found", f"Server {server_id} not found.")
    if entry.start_request is None:
        raise ApiError(409, "invalid_state", "No previous start request to restart from.")

    if settings.driver == "docker":
        docker_driver.stop_container(server_id, registry)
        t = threading.Thread(
            target=docker_driver.build_and_start,
            args=(server_id, entry.start_request, settings, registry, entry.logs),
            daemon=True,
        )
    else:
        process_driver.stop_process(server_id, registry)
        t = threading.Thread(
            target=process_driver.build_and_start,
            args=(server_id, entry.start_request, settings, registry, entry.logs),
            daemon=True,
        )
    t.start()
    return registry.update_status(server_id, "BUILDING") or entry.server


@router.delete("/{server_id}", status_code=204)
async def delete_server(server_id: str, request: Request) -> Response:
    _validate_server_id(server_id)
    registry = request.app.state.registry
    settings = request.app.state.settings
    entry = registry.get(server_id)
    if entry is None:
        raise ApiError(404, "server_not_found", f"Server {server_id} not found.")

    if settings.driver == "docker":
        docker_driver.delete_container(server_id, registry)
    else:
        process_driver.delete_process(server_id, registry)

    return Response(status_code=204)


@router.get("/{server_id}/logs")
async def get_logs(server_id: str, request: Request, tail: int = Query(200, ge=1, le=2000)) -> dict[str, Any]:
    _validate_server_id(server_id)
    entry = request.app.state.registry.get(server_id)
    if entry is None:
        raise ApiError(404, "server_not_found", f"Server {server_id} not found.")
    return {"lines": entry.logs.tail(tail)}
