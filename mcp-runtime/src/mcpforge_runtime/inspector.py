"""Inspector session management: connect to MCP servers, catalog, call tools, etc."""

from __future__ import annotations

import logging
import time
import uuid
from collections import deque
from datetime import datetime, timezone
from typing import Any

import httpx

from .errors import ApiError
from .models import CreateSessionRequest
from .redact import redact_value
from .state import ServerRegistry

log = logging.getLogger("mcpforge.runtime.inspector")

IDLE_TIMEOUT_SECONDS = 30 * 60
MAX_TRACE_EVENTS = 500


def _trace_event(
    direction: str,
    kind: str,
    *,
    method: str | None = None,
    req_id: str | int | None = None,
    payload: Any = None,
    duration_ms: float | None = None,
) -> "TraceEvent":
    return TraceEvent(
        direction, kind, method=method, req_id=req_id,
        payload=payload, duration_ms=duration_ms,
    )


class TraceEvent:
    def __init__(
        self,
        direction: str,
        kind: str,
        *,
        method: str | None = None,
        req_id: str | int | None = None,
        payload: Any = None,
        duration_ms: float | None = None,
    ) -> None:
        self.seq = 0
        self.ts = datetime.now(timezone.utc).isoformat()
        self.direction = direction
        self.kind = kind
        self.method = method
        self.id = req_id
        self.payload = redact_value(payload)
        self.durationMs = duration_ms

    def to_dict(self) -> dict[str, Any]:
        d: dict[str, Any] = {
            "seq": self.seq, "ts": self.ts,
            "direction": self.direction, "kind": self.kind,
        }
        if self.method is not None:
            d["method"] = self.method
        if self.id is not None:
            d["id"] = self.id
        d["payload"] = self.payload
        if self.durationMs is not None:
            d["durationMs"] = self.durationMs
        return d


class InspectorSession:
    def __init__(
        self,
        session_id: str,
        target_kind: str,
        url: str,
        transport: str,
        server_id: str | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        self.session_id = session_id
        self.target_kind = target_kind
        self.server_id = server_id
        self.url = url
        self.transport = transport
        self.headers = headers or {}
        self.server_info: dict[str, Any] = {
            "name": "unknown", "version": "unknown",
        }
        self.protocol_version = "unknown"
        self.capabilities: dict[str, Any] = {}
        self.instructions: str | None = None
        self.created_at = datetime.now(timezone.utc).isoformat()
        self.last_active = time.monotonic()
        self._trace: deque[TraceEvent] = deque(maxlen=MAX_TRACE_EVENTS)
        self._seq = 0
        self._catalog_cache: dict[str, Any] | None = None

    def touch(self) -> None:
        self.last_active = time.monotonic()

    def is_expired(self) -> bool:
        return (time.monotonic() - self.last_active) > IDLE_TIMEOUT_SECONDS

    def add_trace(self, event: TraceEvent) -> None:
        self._seq += 1
        event.seq = self._seq
        self._trace.append(event)

    def get_trace(self, after: int = 0) -> list[dict[str, Any]]:
        return [e.to_dict() for e in self._trace if e.seq > after]

    def to_dict(self) -> dict[str, Any]:
        target: dict[str, Any] = {
            "kind": self.target_kind,
            "url": self.url,
            "transport": self.transport,
        }
        if self.server_id:
            target["serverId"] = self.server_id
        d: dict[str, Any] = {
            "sessionId": self.session_id,
            "target": target,
            "serverInfo": self.server_info,
            "protocolVersion": self.protocol_version,
            "capabilities": self.capabilities,
            "createdAt": self.created_at,
        }
        if self.instructions:
            d["instructions"] = self.instructions
        return d


class SessionManager:
    def __init__(self) -> None:
        self._sessions: dict[str, InspectorSession] = {}

    def get(self, sid: str) -> InspectorSession | None:
        sess = self._sessions.get(sid)
        if sess and sess.is_expired():
            del self._sessions[sid]
            return None
        return sess

    def remove(self, sid: str) -> bool:
        return self._sessions.pop(sid, None) is not None

    def all_sessions(self) -> list[InspectorSession]:
        self._cleanup()
        return list(self._sessions.values())

    def _cleanup(self) -> None:
        expired = [
            sid for sid, s in self._sessions.items() if s.is_expired()
        ]
        for sid in expired:
            del self._sessions[sid]

    async def create_session(
        self,
        req: CreateSessionRequest,
        registry: ServerRegistry,
    ) -> InspectorSession:
        target = req.target
        if target.serverId:
            entry = registry.get(target.serverId)
            if entry is None:
                raise ApiError(
                    404, "server_not_found",
                    f"Server {target.serverId} not found.",
                )
            if entry.server.status != "RUNNING":
                raise ApiError(
                    409, "invalid_state",
                    f"Server {target.serverId} is "
                    f"{entry.server.status}, not RUNNING.",
                )
            url = entry.server.internalUrl or entry.server.endpointUrl
            if not url:
                raise ApiError(
                    409, "invalid_state",
                    f"Server {target.serverId} has no endpoint URL.",
                )
            target_kind = "managed"
            server_id = target.serverId
        elif target.url:
            url = target.url
            target_kind = "remote"
            server_id = None
        else:
            raise ApiError(
                400, "bad_request",
                "Either serverId or url must be provided.",
            )

        transport = target.transport or "streamable-http"
        headers = target.headers or {}

        session_id = uuid.uuid4().hex
        session = InspectorSession(
            session_id=session_id,
            target_kind=target_kind,
            url=url,
            transport=transport,
            server_id=server_id,
            headers=headers,
        )

        try:
            await self._initialize_session(session)
        except httpx.ConnectError as exc:
            raise ApiError(
                502, "connection_failed",
                f"Cannot connect to {url}: {exc}",
            )
        except httpx.TimeoutException:
            raise ApiError(
                504, "timeout", f"Connection to {url} timed out.",
            )
        except Exception as exc:
            raise ApiError(
                502, "mcp_error",
                f"Failed to initialize MCP session: {exc}",
            )

        self._sessions[session_id] = session
        return session

    async def _initialize_session(
        self, session: InspectorSession,
    ) -> None:
        """Send an MCP initialize request via streamable-http."""
        init_payload = {
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": "2025-03-26",
                "capabilities": {},
                "clientInfo": {
                    "name": "mcpforge-inspector",
                    "version": "0.1.0",
                },
            },
        }

        session.add_trace(_trace_event(
            "outgoing", "request",
            method="initialize", req_id=1, payload=init_payload,
        ))
        start = time.monotonic()

        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post(
                session.url,
                json=init_payload,
                headers={
                    **session.headers,
                    "Content-Type": "application/json",
                    "Accept": "application/json",
                },
            )
            resp.raise_for_status()
            data = resp.json()

        duration = (time.monotonic() - start) * 1000
        session.add_trace(_trace_event(
            "incoming", "response",
            method="initialize", req_id=1,
            payload=redact_value(data), duration_ms=duration,
        ))

        result = data.get("result", data)
        session.server_info = result.get(
            "serverInfo", session.server_info,
        )
        session.protocol_version = result.get(
            "protocolVersion", "unknown",
        )
        session.capabilities = result.get("capabilities", {})
        session.instructions = result.get("instructions")

        notify = {
            "jsonrpc": "2.0",
            "method": "notifications/initialized",
            "params": {},
        }
        session.add_trace(_trace_event(
            "outgoing", "notification",
            method="notifications/initialized", payload=notify,
        ))
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                await client.post(
                    session.url,
                    json=notify,
                    headers={
                        **session.headers,
                        "Content-Type": "application/json",
                    },
                )
        except Exception:
            pass

    async def _rpc_call(
        self,
        session: InspectorSession,
        method: str,
        params: dict[str, Any],
        timeout: float = 60.0,
    ) -> Any:
        session.touch()
        req_id = uuid.uuid4().hex[:8]
        payload = {
            "jsonrpc": "2.0", "id": req_id,
            "method": method, "params": params,
        }

        session.add_trace(_trace_event(
            "outgoing", "request",
            method=method, req_id=req_id,
            payload=redact_value(payload),
        ))
        start = time.monotonic()

        try:
            async with httpx.AsyncClient(timeout=timeout) as client:
                resp = await client.post(
                    session.url,
                    json=payload,
                    headers={
                        **session.headers,
                        "Content-Type": "application/json",
                        "Accept": "application/json",
                    },
                )
                resp.raise_for_status()
                data = resp.json()
        except httpx.TimeoutException:
            dur = (time.monotonic() - start) * 1000
            session.add_trace(_trace_event(
                "incoming", "error", method=method,
                req_id=req_id, payload={"error": "timeout"},
                duration_ms=dur,
            ))
            raise ApiError(
                504, "timeout",
                f"MCP call {method} timed out after {timeout}s.",
            )
        except httpx.ConnectError as exc:
            dur = (time.monotonic() - start) * 1000
            session.add_trace(_trace_event(
                "incoming", "error", method=method,
                req_id=req_id, payload={"error": str(exc)},
                duration_ms=dur,
            ))
            raise ApiError(
                502, "connection_failed",
                f"Cannot connect: {exc}",
            )
        except Exception as exc:
            dur = (time.monotonic() - start) * 1000
            session.add_trace(_trace_event(
                "incoming", "error", method=method,
                req_id=req_id, payload={"error": str(exc)},
                duration_ms=dur,
            ))
            raise ApiError(
                502, "mcp_error", f"MCP call failed: {exc}",
            )

        duration = (time.monotonic() - start) * 1000
        session.add_trace(_trace_event(
            "incoming", "response", method=method,
            req_id=req_id, payload=redact_value(data),
            duration_ms=duration,
        ))
        return data

    async def catalog(self, sid: str) -> dict[str, Any]:
        session = self._require(sid)
        tools_resp = await self._rpc_call(session, "tools/list", {})
        resources_resp = await self._rpc_call(
            session, "resources/list", {},
        )
        prompts_resp = await self._rpc_call(
            session, "prompts/list", {},
        )

        tools_result = tools_resp.get("result") or tools_resp
        res_result = resources_resp.get("result") or resources_resp
        prompts_result = prompts_resp.get("result") or prompts_resp
        return {
            "tools": tools_result.get("tools", []),
            "resources": res_result.get("resources", []),
            "resourceTemplates": res_result.get(
                "resourceTemplates", [],
            ),
            "prompts": prompts_result.get("prompts", []),
        }

    async def call_tool(
        self,
        sid: str,
        name: str,
        arguments: dict[str, Any],
        timeout: float = 60.0,
    ) -> dict[str, Any]:
        session = self._require(sid)
        start = time.monotonic()
        resp = await self._rpc_call(
            session, "tools/call",
            {"name": name, "arguments": arguments},
            timeout=timeout,
        )
        duration_ms = (time.monotonic() - start) * 1000
        result = resp.get("result", resp)
        is_error = result.get("isError", False)
        return {
            "ok": not is_error,
            "isError": is_error,
            "durationMs": round(duration_ms, 1),
            "content": redact_value(result.get("content", [])),
            "structuredContent": redact_value(
                result.get("structuredContent"),
            ),
            "error": result.get("error"),
        }

    async def read_resource(
        self, sid: str, uri: str,
    ) -> dict[str, Any]:
        session = self._require(sid)
        start = time.monotonic()
        resp = await self._rpc_call(
            session, "resources/read", {"uri": uri},
        )
        duration_ms = (time.monotonic() - start) * 1000
        result = resp.get("result", resp)
        return {
            "ok": True,
            "isError": False,
            "durationMs": round(duration_ms, 1),
            "content": redact_value(result.get("contents", [])),
            "result": redact_value(result),
        }

    async def get_prompt(
        self,
        sid: str,
        name: str,
        arguments: dict[str, Any],
    ) -> dict[str, Any]:
        session = self._require(sid)
        start = time.monotonic()
        resp = await self._rpc_call(
            session, "prompts/get",
            {"name": name, "arguments": arguments},
        )
        duration_ms = (time.monotonic() - start) * 1000
        result = resp.get("result", resp)
        return {
            "ok": True,
            "isError": False,
            "durationMs": round(duration_ms, 1),
            "content": redact_value(result.get("messages", [])),
            "result": redact_value(result),
        }

    async def ping(self, sid: str) -> dict[str, Any]:
        session = self._require(sid)
        start = time.monotonic()
        try:
            await self._rpc_call(session, "ping", {}, timeout=10.0)
            duration = (time.monotonic() - start) * 1000
            return {"ok": True, "durationMs": round(duration, 1)}
        except Exception:
            duration = (time.monotonic() - start) * 1000
            return {"ok": False, "durationMs": round(duration, 1)}

    def trace(self, sid: str, after: int = 0) -> dict[str, Any]:
        session = self._require(sid)
        session.touch()
        return {"events": session.get_trace(after)}

    def _require(self, sid: str) -> InspectorSession:
        session = self.get(sid)
        if session is None:
            raise ApiError(
                404, "session_not_found",
                f"Inspector session {sid} not found.",
            )
        return session
