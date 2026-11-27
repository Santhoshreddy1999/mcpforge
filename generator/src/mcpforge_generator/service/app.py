"""The generator HTTP service: a stateless FastAPI app that only the management backend calls."""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

import anyio
from fastapi import FastAPI, Response

from .. import __version__
from ..targets import available_targets
from ..templates_catalog import TemplateCatalog
from . import errors
from .logs import configure_logging
from .metrics import Metrics
from .middleware import ServiceMiddleware
from .routes import routers
from .settings import Settings

log = logging.getLogger("mcpforge.generator")


def create_app(settings: Settings | None = None, *, catalog: TemplateCatalog | None = None) -> FastAPI:
    """Build the app. Without ``settings`` the environment is read and logging is configured."""
    if settings is None:
        settings = Settings.from_env()
        configure_logging(settings.log_level, settings.log_format)
    metrics = Metrics()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        app.state.limiter = anyio.CapacityLimiter(settings.max_concurrency)
        if settings.internal_token is None:
            log.warning(
                "GENERATOR_INTERNAL_TOKEN is not set: every request is accepted. Set it anywhere other than "
                "a local development machine."
            )
        log.info("MCPForge generator %s ready (targets: %s)", __version__, ", ".join(available_targets()))
        yield

    app = FastAPI(
        title="MCPForge generator",
        version=__version__,
        description="Internal API: manifest validation, MCP server generation, importers and the AI builder.",
        lifespan=lifespan,
        redoc_url=None,
    )
    app.state.settings = settings
    app.state.metrics = metrics
    app.state.catalog = catalog or TemplateCatalog.default()

    errors.install(app)
    app.add_middleware(ServiceMiddleware, settings=settings, metrics=metrics)

    @app.get("/healthz", include_in_schema=False)
    async def healthz() -> dict[str, Any]:
        return {"status": "ok", "version": __version__, "targets": available_targets()}

    @app.get("/metrics", include_in_schema=False)
    async def prometheus() -> Response:
        return Response(metrics.render(), media_type=metrics.content_type)

    for router in routers:
        app.include_router(router)
    return app
