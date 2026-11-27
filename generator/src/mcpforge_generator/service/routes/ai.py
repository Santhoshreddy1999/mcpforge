"""AI builder (natural language to manifest) and assistant."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Request

from ...ai import PROVIDERS, AssistError, ProviderError, SpecError, assist, generate_spec, list_providers
from ..errors import ApiError
from ..jobs import run_async, settings_of
from ..models import AssistRequest, SpecRequest

router = APIRouter(prefix="/v1/ai")

_PROVIDER_STATUS = {
    "provider_not_configured": 400,
    "unknown_provider": 400,
    "invalid_model": 400,
    "model_not_found": 400,
    "provider_timeout": 504,
}
_SPEC_STATUS = {"nothing_recognised": 422, "draft_invalid": 422}


def _provider_error(exc: ProviderError) -> ApiError:
    return ApiError(_PROVIDER_STATUS.get(exc.code, 502), exc.code, str(exc))


def _label(provider: str | None) -> str:
    return provider if provider in PROVIDERS else "default"


@router.get("/providers")
async def providers() -> list[dict[str, Any]]:
    return list_providers()


@router.post("/spec")
async def spec(body: SpecRequest, request: Request) -> dict[str, Any]:
    metrics = request.app.state.metrics
    label = _label(body.provider)
    try:
        result = await run_async(
            generate_spec(
                body.description,
                language=body.language,
                provider=body.provider,
                model=body.model,
                existing=body.manifest,
            ),
            seconds=settings_of(request).ai_timeout,
        )
    except SpecError as exc:
        metrics.observe_ai("spec", label, "rejected")
        raise ApiError(_SPEC_STATUS.get(exc.code, 400), exc.code, str(exc)) from None
    except ProviderError as exc:
        metrics.observe_ai("spec", label, "provider_error")
        raise _provider_error(exc) from None
    metrics.observe_ai("spec", result.provider, "ok", result.usage)
    return result.to_dict()


@router.post("/assist")
async def assistant(body: AssistRequest, request: Request) -> dict[str, Any]:
    metrics = request.app.state.metrics
    label = _label(body.provider)
    try:
        result = await run_async(
            assist(
                body.task,
                body.messages,
                manifest=body.manifest,
                tool_name=body.tool_name,
                context=body.context,
                provider=body.provider,
                model=body.model,
            ),
            seconds=settings_of(request).ai_timeout,
        )
    except AssistError as exc:
        metrics.observe_ai("assist", label, "rejected")
        raise ApiError(400, exc.code, str(exc)) from None
    except ProviderError as exc:
        metrics.observe_ai("assist", label, "provider_error")
        raise _provider_error(exc) from None
    metrics.observe_ai("assist", result.provider, "fallback" if result.notice else "ok", result.usage)
    return result.to_dict()
