"""MCPForge runtime HTTP service (minimal dev bootstrap; routes expand in mcp-runtime/)."""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Response

from . import __version__
from .errors import install as install_errors
from .metrics import Metrics
from .middleware import ServiceMiddleware
from .settings import Settings

log = logging.getLogger("mcpforge.runtime")


def create_app(settings: Settings | None = None) -> FastAPI:
    if settings is None:
        settings = Settings.from_env()

    metrics = Metrics()

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        if settings.internal_token is None:
            log.warning(
                "RUNTIME_INTERNAL_TOKEN is not set: every request is accepted. Set it outside local development."
            )
        log.info("MCPForge runtime %s ready (driver=%s)", __version__, settings.driver)
        yield

    app = FastAPI(
        title="MCPForge runtime",
        version=__version__,
        description="Internal API: build and supervise generated MCP servers.",
        lifespan=lifespan,
        redoc_url=None,
    )
    app.state.settings = settings
    app.state.metrics = metrics

    install_errors(app)
    app.add_middleware(ServiceMiddleware, settings=settings, metrics=metrics)

    @app.get("/healthz", include_in_schema=False)
    async def healthz() -> dict[str, Any]:
        return {"status": "ok", "version": __version__, "driver": settings.driver}

    @app.get("/metrics", include_in_schema=False)
    async def prometheus() -> Response:
        return Response(metrics.render(), media_type=metrics.content_type)

    return app