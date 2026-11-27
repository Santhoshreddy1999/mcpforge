"""Prometheus metrics. Served at ``/metrics`` on HTTP transports when ``MCP_METRICS`` is on."""

from __future__ import annotations

from prometheus_client import CONTENT_TYPE_LATEST, Counter, Gauge, Histogram, disable_created_metrics, generate_latest

from . import config

disable_created_metrics()

CALLS = Counter("mcp_calls_total", "Tool and resource calls handled by this server.", ["kind", "name", "status"])
DURATION = Histogram(
    "mcp_call_duration_seconds",
    "Duration of tool and resource calls.",
    ["kind", "name"],
    buckets=(0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0, 30.0, 60.0),
)
AUTH_FAILURES = Counter("mcp_auth_failures_total", "HTTP requests rejected by authentication.", ["reason"])
RATE_LIMITED = Counter("mcp_rate_limited_total", "HTTP requests rejected by the rate limiter.")
INTEGRATION_ERRORS = Counter("mcp_integration_errors_total", "Errors raised by integration adapters.", ["integration"])
INFO = Gauge("mcp_server_info", "Static server metadata.", ["name", "version", "language"])
INFO.labels(config.SERVER_NAME, config.VERSION, "python").set(1)


def observe_call(kind: str, name: str, status: str, seconds: float) -> None:
    CALLS.labels(kind, name, status).inc()
    DURATION.labels(kind, name).observe(seconds)


def render() -> tuple[bytes, str]:
    return generate_latest(), CONTENT_TYPE_LATEST
