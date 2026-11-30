"""FastAPI application factory."""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Response

from . import __version__, errors
from .drivers import docker_driver
from .inspector import SessionManager
from .metrics import Metrics
from .middleware import ServiceMiddleware
from .routes import routers
from .settings import Settings
from .state import ServerRegistry

log = logging.getLogger("mcpforge.runtime")


def create_app(settings: Settings | None = None) -> FastAPI:
    if settings is None:
        settings = Settings.from_env()
        logging.basicConfig(
            level=getattr(logging, settings.log_level, logging.INFO),
            format="%(asctime)s %(levelname)s %(name)s %(message)s",
        )

    metrics = Metrics()
    registry = ServerRegistry()
    session_manager = SessionManager()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        if settings.internal_token is None:
            log.warning(
                "RUNTIME_INTERNAL_TOKEN is not set: every request is accepted. "
                "Set it anywhere other than a local dev machine."
            )
        log.info("MCPForge runtime %s ready (driver=%s)", __version__, settings.driver)
        yield

    app = FastAPI(
        title="MCPForge runtime",
        version=__version__,
        description="Internal API: build, supervise generated MCP servers, and host inspector sessions.",
        lifespan=lifespan,
        redoc_url=None,
    )
    app.state.settings = settings
    app.state.metrics = metrics
    app.state.registry = registry
    app.state.session_manager = session_manager

    errors.install(app)
    app.add_middleware(ServiceMiddleware, settings=settings, metrics=metrics)

    @app.get("/healthz", include_in_schema=False)
    async def healthz() -> dict[str, Any]:
        return {
            "status": "ok",
            "version": __version__,
            "driver": settings.driver,
            "docker": docker_driver.docker_info(),
        }

    @app.get("/metrics", include_in_schema=False)
    async def prometheus_metrics() -> Response:
        for status_name, count in registry.status_counts().items():
            metrics.servers.labels(status_name).set(count)
        return Response(metrics.render(), media_type=metrics.content_type)

    for r in routers:
        app.include_router(r)

    return app
