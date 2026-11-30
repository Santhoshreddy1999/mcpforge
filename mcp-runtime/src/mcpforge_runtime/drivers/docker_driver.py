"""Docker driver: build images, start/stop/restart/delete containers with strong isolation."""

from __future__ import annotations

import base64
import io
import logging
import os
import random
import shutil
import tempfile
import zipfile
from datetime import datetime, timezone
from typing import Any

from ..log_buffer import LogBuffer
from ..models import Limits, RuntimeServer, StartRequest
from ..settings import Settings
from ..state import ServerRegistry

log = logging.getLogger("mcpforge.runtime.docker")

CONTAINER_PREFIX = "mcpforge-"


def _docker_client() -> Any:
    try:
        import docker  # type: ignore[import-untyped]

        return docker.from_env()
    except Exception:
        return None


def docker_info() -> dict[str, Any]:
    client = _docker_client()
    if client is None:
        return {"available": False, "error": "Docker SDK unavailable or daemon not reachable."}
    try:
        info = client.version()
        return {"available": True, "version": info.get("Version", "unknown")}
    except Exception as exc:
        return {"available": False, "error": str(exc)}


def _pick_host_port() -> int:
    return random.randint(19000, 29999)


def _extract_artifact(artifact_b64: str, dest: str) -> None:
    raw = base64.b64decode(artifact_b64)
    buf = io.BytesIO(raw)
    with zipfile.ZipFile(buf) as zf:
        zf.extractall(dest)


def _write_dockerfile(scratch: str, language: str, port: int) -> str:
    """Write a Dockerfile into scratch dir if one doesn't already exist, return the dir."""
    dockerfile_path = os.path.join(scratch, "Dockerfile")
    if os.path.exists(dockerfile_path):
        return scratch

    if language == "python":
        content = f"""\
FROM python:3.12-slim
RUN groupadd -r app && useradd -r -g app -d /app app
WORKDIR /app
COPY . .
RUN pip install --no-cache-dir -r requirements.txt 2>/dev/null || pip install --no-cache-dir . 2>/dev/null || true
USER app
EXPOSE {port}
CMD ["python", "-m", "uvicorn", "main:app", "--host", "0.0.0.0", "--port", "{port}"]
"""
    else:
        content = f"""\
FROM node:20-slim
RUN groupadd -r app 2>/dev/null; useradd -r -g app -d /app app 2>/dev/null || true
WORKDIR /app
COPY . .
RUN npm install --omit=dev 2>/dev/null || true
USER app
EXPOSE {port}
CMD ["node", "index.js"]
"""
    with open(dockerfile_path, "w") as f:
        f.write(content)
    return scratch


def build_and_start(
    server_id: str,
    req: StartRequest,
    settings: Settings,
    registry: ServerRegistry,
    logs: LogBuffer,
) -> None:
    """Build image and start container. Runs in a background thread."""
    client = _docker_client()
    if client is None:
        registry.update_status(server_id, "FAILED", error="Docker unavailable")
        logs.append("system", "Docker is not available. Cannot start server.")
        return

    scratch = tempfile.mkdtemp(prefix=f"mcpforge-{server_id}-")
    entry = registry.get(server_id)
    if entry:
        entry.scratch_dir = scratch

    try:
        logs.append("system", f"Extracting artifact for {server_id}...")
        _extract_artifact(req.artifact, scratch)
        _write_dockerfile(scratch, req.language, req.port)

        image_tag = f"mcpforge-{server_id}:{req.versionId[:12]}"
        logs.append("system", f"Building image {image_tag}...")
        registry.update_status(server_id, "BUILDING")

        image, build_logs = client.images.build(path=scratch, tag=image_tag, rm=True, forcerm=True)
        for chunk in build_logs:
            if "stream" in chunk:
                logs.append("stdout", chunk["stream"].rstrip("\n"))

        registry.update_status(server_id, "STARTING", image=image_tag)

        container_name = f"{CONTAINER_PREFIX}{server_id}"

        _stop_existing(client, container_name, logs)

        host_port = _pick_host_port()
        limits = req.limits or Limits()
        mem_limit = f"{limits.memoryMb or settings.default_memory_mb}m"
        nano_cpus = int((limits.cpus or settings.default_cpus) * 1e9)
        pids_limit = limits.pids or 256

        env_vars = dict(req.env)
        env_vars["MCP_TRUSTED_HOSTS"] = "127.0.0.1,localhost"

        container = client.containers.run(
            image_tag,
            name=container_name,
            detach=True,
            ports={f"{req.port}/tcp": ("127.0.0.1", host_port)},
            environment=env_vars,
            mem_limit=mem_limit,
            nano_cpus=nano_cpus,
            pids_limit=pids_limit,
            cap_drop=["ALL"],
            security_opt=["no-new-privileges"],
            read_only=True,
            tmpfs={"/tmp": "size=64M"},
            network=settings.sandbox_network if req.network == "internal" else None,
            labels=req.labels or {},
        )

        endpoint = f"http://127.0.0.1:{host_port}{req.path}"
        internal = f"http://{container_name}:{req.port}{req.path}"
        now = datetime.now(timezone.utc).isoformat()

        registry.update_status(
            server_id,
            "RUNNING",
            containerId=container.id,
            endpointUrl=endpoint,
            internalUrl=internal,
            startedAt=now,
            health="UNKNOWN",
            error=None,
            resources={"memoryLimitMb": limits.memoryMb or settings.default_memory_mb},
        )
        if entry:
            entry.host_port = host_port

        logs.append("system", f"Server {server_id} running at {endpoint}")

    except Exception as exc:
        log.error("Failed to start server %s: %s", server_id, exc, exc_info=True)
        registry.update_status(server_id, "FAILED", error=str(exc))
        logs.append("system", f"Failed: {exc}")
    finally:
        try:
            shutil.rmtree(scratch, ignore_errors=True)
        except Exception:
            pass


def _stop_existing(client: Any, container_name: str, logs: LogBuffer) -> None:
    try:
        old = client.containers.get(container_name)
        logs.append("system", f"Stopping existing container {container_name}...")
        old.stop(timeout=10)
        old.remove(force=True)
    except Exception:
        pass


def stop_container(server_id: str, registry: ServerRegistry) -> RuntimeServer | None:
    client = _docker_client()
    entry = registry.get(server_id)
    if entry is None:
        return None
    registry.update_status(server_id, "STOPPING")
    container_name = f"{CONTAINER_PREFIX}{server_id}"
    if client:
        try:
            c = client.containers.get(container_name)
            c.stop(timeout=10)
        except Exception:
            pass
    now = datetime.now(timezone.utc).isoformat()
    return registry.update_status(server_id, "STOPPED", stoppedAt=now, endpointUrl=None, internalUrl=None)


def delete_container(server_id: str, registry: ServerRegistry) -> bool:
    client = _docker_client()
    container_name = f"{CONTAINER_PREFIX}{server_id}"
    if client:
        try:
            c = client.containers.get(container_name)
            c.stop(timeout=10)
            c.remove(force=True)
        except Exception:
            pass
        entry = registry.get(server_id)
        if entry and entry.server.image:
            try:
                client.images.remove(entry.server.image, force=True)
            except Exception:
                pass
    registry.remove(server_id)
    return True


def fetch_container_logs(server_id: str, registry: ServerRegistry, tail: int = 200) -> list[str]:
    client = _docker_client()
    if client is None:
        return []
    container_name = f"{CONTAINER_PREFIX}{server_id}"
    try:
        c = client.containers.get(container_name)
        raw = c.logs(tail=tail, timestamps=True).decode("utf-8", errors="replace")
        return raw.splitlines()
    except Exception:
        return []
