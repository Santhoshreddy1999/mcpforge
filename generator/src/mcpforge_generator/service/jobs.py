"""Run library calls off the event loop, bounded in concurrency and time."""

from __future__ import annotations

import asyncio
import functools
from collections.abc import Awaitable, Callable
from typing import Any

import anyio
from fastapi import FastAPI, Request

from .errors import ApiError
from .settings import Settings


def settings_of(request: Request) -> Settings:
    return request.app.state.settings


def _limiter(app: FastAPI) -> anyio.CapacityLimiter:
    limiter = getattr(app.state, "limiter", None)
    if limiter is None:
        limiter = app.state.limiter = anyio.CapacityLimiter(app.state.settings.max_concurrency)
    return limiter


def _timeout_error(seconds: float) -> ApiError:
    return ApiError(504, "timeout", f"The request did not finish within {seconds:.0f} seconds.")


async def run_sync[T](request: Request, fn: Callable[..., T], /, *args: Any, **kwargs: Any) -> T:
    """CPU-bound work in a worker thread; on timeout the client gets 504 and the thread is abandoned."""
    seconds = settings_of(request).request_timeout
    try:
        async with asyncio.timeout(seconds):
            return await anyio.to_thread.run_sync(
                functools.partial(fn, *args, **kwargs), abandon_on_cancel=True, limiter=_limiter(request.app)
            )
    except TimeoutError:
        raise _timeout_error(seconds) from None


async def run_async[T](awaitable: Awaitable[T], *, seconds: float) -> T:
    try:
        async with asyncio.timeout(seconds):
            return await awaitable
    except TimeoutError:
        raise _timeout_error(seconds) from None
