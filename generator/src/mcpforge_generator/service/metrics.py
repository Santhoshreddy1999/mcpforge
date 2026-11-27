"""Prometheus metrics, kept in a per-app registry so several apps (tests) can coexist."""

from __future__ import annotations

from prometheus_client import (
    CollectorRegistry,
    Counter,
    GCCollector,
    Histogram,
    PlatformCollector,
    ProcessCollector,
    generate_latest,
)
from prometheus_client.exposition import CONTENT_TYPE_LATEST

_BUCKETS = (0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120, 300)


class Metrics:
    content_type = CONTENT_TYPE_LATEST

    def __init__(self) -> None:
        self.registry = CollectorRegistry()
        ProcessCollector(registry=self.registry)
        PlatformCollector(registry=self.registry)
        GCCollector(registry=self.registry)
        self.requests = Counter(
            "mcpforge_generator_requests_total",
            "HTTP requests by route template and status.",
            ["method", "route", "status"],
            registry=self.registry,
        )
        self.latency = Histogram(
            "mcpforge_generator_request_duration_seconds",
            "HTTP request latency by route template.",
            ["method", "route"],
            buckets=_BUCKETS,
            registry=self.registry,
        )
        self.generations = Counter(
            "mcpforge_generator_generations_total",
            "Project generations by target language and outcome.",
            ["language", "outcome"],
            registry=self.registry,
        )
        self.generated_bytes = Histogram(
            "mcpforge_generator_generated_bytes",
            "Size of generated projects.",
            buckets=(16e3, 64e3, 256e3, 1e6, 4e6, 16e6),
            registry=self.registry,
        )
        self.ai_requests = Counter(
            "mcpforge_generator_ai_requests_total",
            "AI builder and assistant requests by endpoint, provider and outcome.",
            ["endpoint", "provider", "outcome"],
            registry=self.registry,
        )
        self.ai_tokens = Counter(
            "mcpforge_generator_ai_tokens_total",
            "Tokens reported by AI providers.",
            ["provider", "direction"],
            registry=self.registry,
        )

    def observe_request(self, method: str, route: str, status: int, seconds: float) -> None:
        self.requests.labels(method, route, str(status)).inc()
        self.latency.labels(method, route).observe(seconds)

    def observe_ai(self, endpoint: str, provider: str, outcome: str, usage: dict[str, int] | None = None) -> None:
        self.ai_requests.labels(endpoint, provider, outcome).inc()
        for direction, key in (("input", "inputTokens"), ("output", "outputTokens")):
            count = int((usage or {}).get(key, 0) or 0)
            if count:
                self.ai_tokens.labels(provider, direction).inc(count)

    def render(self) -> bytes:
        return generate_latest(self.registry)
