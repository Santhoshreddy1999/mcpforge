"""Prometheus metrics for the runtime service."""

from __future__ import annotations

from prometheus_client import (
    CollectorRegistry,
    Counter,
    Gauge,
    GCCollector,
    Histogram,
    PlatformCollector,
    ProcessCollector,
    generate_latest,
)
from prometheus_client.exposition import CONTENT_TYPE_LATEST

_DURATION_BUCKETS = (0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300)


class Metrics:
    content_type = CONTENT_TYPE_LATEST

    def __init__(self) -> None:
        self.registry = CollectorRegistry()
        ProcessCollector(registry=self.registry)
        PlatformCollector(registry=self.registry)
        GCCollector(registry=self.registry)

        self.servers = Gauge(
            "mcpforge_runtime_servers",
            "Current managed servers by status.",
            ["status"],
            registry=self.registry,
        )
        self.builds_total = Counter(
            "mcpforge_runtime_builds_total",
            "Build operations by result.",
            ["result"],
            registry=self.registry,
        )
        self.inspector_calls = Counter(
            "mcpforge_inspector_calls_total",
            "Inspector MCP calls by method and result.",
            ["method", "result"],
            registry=self.registry,
        )
        self.inspector_duration = Histogram(
            "mcpforge_inspector_call_duration_seconds",
            "Inspector MCP call duration.",
            buckets=_DURATION_BUCKETS,
            registry=self.registry,
        )
        self.requests = Counter(
            "mcpforge_runtime_requests_total",
            "HTTP requests by method, route, and status.",
            ["method", "route", "status"],
            registry=self.registry,
        )
        self.latency = Histogram(
            "mcpforge_runtime_request_duration_seconds",
            "HTTP request latency by route.",
            ["method", "route"],
            buckets=_DURATION_BUCKETS,
            registry=self.registry,
        )

    def observe_request(self, method: str, route: str, status: int, seconds: float) -> None:
        self.requests.labels(method, route, str(status)).inc()
        self.latency.labels(method, route).observe(seconds)

    def render(self) -> bytes:
        return generate_latest(self.registry)
