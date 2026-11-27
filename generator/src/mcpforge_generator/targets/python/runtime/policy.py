"""Per-call policy enforcement: authorization, timeouts, error mapping and observability.

Every generated tool and resource runs inside :func:`guard`. Errors reaching MCP clients are
either deliberate, user-facing messages or a generic message with a reference id; stack
traces and driver errors only go to the server log.
"""

from __future__ import annotations

import json
import logging
import time
import uuid
from collections.abc import AsyncIterator, Mapping
from contextlib import asynccontextmanager
from dataclasses import dataclass
from typing import Any, TypeVar, cast

import anyio
from mcp.server.mcpserver.exceptions import ResourceError, ToolError
from pydantic import TypeAdapter, ValidationError

from . import metrics
from .adapters.base import Adapter, AdapterError
from .auth import Principal, current_principal
from .jsonutil import clock_values, to_jsonable
from .settings import ConfigError
from .telemetry import telemetry

log = logging.getLogger("mcp.calls")

T = TypeVar("T")
A = TypeVar("A", bound=Adapter)

_server: Any = None


def bind_server(server: Any) -> None:
    global _server
    _server = server


@dataclass(frozen=True)
class CallPolicy:
    name: str
    kind: str = "tool"
    scopes: tuple[str, ...] = ()
    auth_required: bool = True
    timeout_seconds: float = 30.0
    operation: str = "read"
    depends_on: tuple[str, ...] = ()


class HandlerContext:
    """What a handler can reach: its principal, integration adapters and declared dependencies."""

    def __init__(self, policy: CallPolicy, principal: Principal, ctx: Any) -> None:
        self.policy = policy
        self.principal = principal
        self.ctx = ctx

    def context_args(self, args: Mapping[str, Any]) -> dict[str, Any]:
        """Arguments plus the built-in values templates may reference ($now, $today, $time, $principal)."""
        return {**args, **clock_values(), "$principal": self.principal.subject}

    def adapter(self, integration_id: str, expected: type[A] = Adapter) -> A:  # type: ignore[assignment]
        from .adapters import registry

        return cast(A, registry.get(integration_id, expected))

    def output(self, schema: TypeAdapter[T], value: Any) -> T:
        try:
            return schema.validate_python(to_jsonable(value))
        except ValidationError as exc:
            first = exc.errors()[0]
            where = ".".join(str(p) for p in first.get("loc", ())) or "(root)"
            detail = first.get("msg")
            raise ToolError(
                f"{self.policy.name} produced data that does not match its output schema at {where}: {detail}."
            ) from None

    async def call_tool(self, name: str, arguments: Mapping[str, Any] | None = None) -> Any:
        if name not in self.policy.depends_on:
            raise ToolError(f"{self.policy.name} may only call tools listed in its depends_on (not {name!r}).")
        if _server is None:
            raise ToolError("Server is not initialised.")
        from mcp.server.mcpserver import Context

        from .tools import WRAPPED_OUTPUTS

        context = self.ctx if isinstance(self.ctx, Context) else None
        result = await _server.call_tool(name, to_jsonable(dict(arguments or {})), context=context)
        text = "".join(getattr(c, "text", "") for c in result.content)
        if result.is_error:
            raise ToolError(text or f"{name} failed.")
        if result.structured_content is not None:
            data = result.structured_content
            return data.get("result") if name in WRAPPED_OUTPUTS else data
        try:
            return json.loads(text)
        except ValueError:
            return text


def _fail(policy: CallPolicy, message: str) -> ToolError | ResourceError:
    """The SDK only forwards ResourceError messages for resources (anything else becomes a generic error)."""
    return ResourceError(message) if policy.kind == "resource" else ToolError(message)


def _not_implemented(policy: CallPolicy) -> ToolError | ResourceError:
    return _fail(policy, f"{policy.name} is scaffolded but not implemented yet. Implement its handler and regenerate.")


@asynccontextmanager
async def guard(policy: CallPolicy, ctx: Any = None) -> AsyncIterator[HandlerContext]:
    principal = current_principal(ctx)
    started = time.perf_counter()
    status, code, message = "success", None, None
    try:
        if policy.auth_required and not principal.authenticated:
            status, code = "denied", "unauthenticated"
            raise _fail(policy, "Authentication required.")
        missing = principal.missing(policy.scopes)
        if missing:
            status, code = "denied", "insufficient_scope"
            raise _fail(policy, f"Permission denied: {policy.name} requires scope(s) {', '.join(missing)}.")
        with anyio.fail_after(policy.timeout_seconds):
            yield HandlerContext(policy, principal, ctx)
    except TimeoutError:
        status, code = "timeout", "timeout"
        message = f"{policy.name} timed out after {policy.timeout_seconds:g}s."
        raise _fail(policy, message) from None
    except (ToolError, ResourceError) as exc:
        if status == "success":
            status, code = "error", "tool_error"
        message = str(exc)
        if policy.kind == "resource" and not isinstance(exc, ResourceError):
            raise ResourceError(message) from None
        raise
    except AdapterError as exc:
        status, code, message = "error", exc.code, str(exc)
        raise _fail(policy, message) from None
    except ConfigError as exc:
        status, code = "error", "config_error"
        message = f"Server configuration error: {exc}"
        raise _fail(policy, message) from None
    except NotImplementedError:
        status, code = "error", "not_implemented"
        error = _not_implemented(policy)
        message = str(error)
        raise error from None
    except anyio.get_cancelled_exc_class():
        status, code, message = "error", "cancelled", "Call was cancelled."
        raise
    except Exception:
        reference = uuid.uuid4().hex[:12]
        status, code = "error", "internal_error"
        message = f"Internal error in {policy.name} (reference {reference})."
        log.exception("unhandled error", extra={"target": policy.name, "reference": reference})
        raise _fail(policy, message) from None
    finally:
        elapsed = time.perf_counter() - started
        metrics.observe_call(policy.kind, policy.name, status, elapsed)
        telemetry.record(
            policy.kind,
            policy.name,
            {"success": "SUCCESS", "denied": "DENIED", "timeout": "TIMEOUT"}.get(status, "ERROR"),
            elapsed * 1000,
            error_code=code,
            error_message=message,
            principal=principal.subject,
        )
        log.log(
            logging.INFO if status == "success" else logging.WARNING,
            f"{policy.kind} {status}",
            extra={
                "target": policy.name,
                "status": status,
                "duration_ms": round(elapsed * 1000, 2),
                "principal": principal.subject,
                "auth_method": principal.method,
                "error_code": code,
            },
        )
