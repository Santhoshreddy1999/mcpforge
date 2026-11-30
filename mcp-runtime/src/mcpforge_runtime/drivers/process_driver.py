"""Process driver: run servers as local processes (dev-only, unsafe)."""

from __future__ import annotations

import base64
import io
import logging
import os
import shutil
import subprocess
import tempfile
import zipfile
from datetime import datetime, timezone

from ..errors import ApiError
from ..log_buffer import LogBuffer
from ..models import RuntimeServer, StartRequest
from ..settings import Settings
from ..state import ServerRegistry

log = logging.getLogger("mcpforge.runtime.process")

_PROCESSES: dict[str, subprocess.Popen[bytes]] = {}


def ensure_allowed(settings: Settings) -> None:
    if not settings.allow_unsafe_process_driver:
        raise ApiError(
            403,
            "process_driver_disabled",
            "Process driver is disabled. Set RUNTIME_ALLOW_UNSAFE_PROCESS_DRIVER=true to enable (unsafe, dev only).",
        )


def _extract_artifact(artifact_b64: str, dest: str) -> None:
    raw = base64.b64decode(artifact_b64)
    buf = io.BytesIO(raw)
    with zipfile.ZipFile(buf) as zf:
        zf.extractall(dest)


def build_and_start(
    server_id: str,
    req: StartRequest,
    settings: Settings,
    registry: ServerRegistry,
    logs: LogBuffer,
) -> None:
    ensure_allowed(settings)
    scratch = tempfile.mkdtemp(prefix=f"mcpforge-proc-{server_id}-")
    entry = registry.get(server_id)
    if entry:
        entry.scratch_dir = scratch

    try:
        logs.append("system", f"Extracting artifact for {server_id} (process driver)...")
        _extract_artifact(req.artifact, scratch)
        registry.update_status(server_id, "BUILDING")

        if req.language == "python":
            logs.append("system", "Installing dependencies with pip...")
            subprocess.run(
                ["pip", "install", "-q", "-r", "requirements.txt"],
                cwd=scratch,
                capture_output=True,
                timeout=120,
            )
            cmd = ["python", "-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", str(req.port)]
        else:
            subprocess.run(["npm", "install", "--omit=dev"], cwd=scratch, capture_output=True, timeout=120)
            cmd = ["node", "index.js"]

        env = {**os.environ, **req.env, "PORT": str(req.port)}
        registry.update_status(server_id, "STARTING")

        proc = subprocess.Popen(cmd, cwd=scratch, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        _PROCESSES[server_id] = proc

        endpoint = f"http://127.0.0.1:{req.port}{req.path}"
        now = datetime.now(timezone.utc).isoformat()

        registry.update_status(
            server_id,
            "RUNNING",
            endpointUrl=endpoint,
            internalUrl=endpoint,
            startedAt=now,
            health="UNKNOWN",
            error=None,
        )
        logs.append("system", f"Process server {server_id} running at {endpoint}")

    except Exception as exc:
        log.error("Failed to start process server %s: %s", server_id, exc, exc_info=True)
        registry.update_status(server_id, "FAILED", error=str(exc))
        logs.append("system", f"Failed: {exc}")


def stop_process(server_id: str, registry: ServerRegistry) -> RuntimeServer | None:
    proc = _PROCESSES.pop(server_id, None)
    if proc:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()
    now = datetime.now(timezone.utc).isoformat()
    return registry.update_status(server_id, "STOPPED", stoppedAt=now, endpointUrl=None, internalUrl=None)


def delete_process(server_id: str, registry: ServerRegistry) -> bool:
    stop_process(server_id, registry)
    entry = registry.get(server_id)
    if entry and entry.scratch_dir:
        shutil.rmtree(entry.scratch_dir, ignore_errors=True)
    registry.remove(server_id)
    return True
