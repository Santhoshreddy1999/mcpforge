"""LLM provider registry.

Every AI feature goes through :class:`Provider`, so no feature depends on a particular vendor.
OpenAI, Anthropic and Gemini are reached through LangChain chat models; the ``offline``
provider is always available and answers with deterministic heuristics, so the platform keeps
working without any API key. Keys come from the environment and never leave this module.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from typing import Any

OFFLINE = "offline"
MODEL_PATTERN = re.compile(r"[A-Za-z0-9._:/-]{1,100}")


class ProviderError(RuntimeError):
    """A provider is unknown, not configured, or failed to answer."""

    def __init__(self, message: str, *, code: str = "provider_error") -> None:
        super().__init__(message)
        self.code = code


@dataclass(frozen=True)
class Completion:
    text: str
    model: str
    input_tokens: int = 0
    output_tokens: int = 0


@dataclass(frozen=True)
class Message:
    role: str  # system | user | assistant
    content: str


@dataclass
class Provider:
    id: str
    name: str
    default_model: str
    models: list[str]
    key_env: tuple[str, ...] = ()
    model_env: str | None = None
    base_url_env: str | None = None
    _extra: dict[str, Any] = field(default_factory=dict)

    @property
    def configured(self) -> bool:
        return self.id == OFFLINE or self._key() is not None

    @property
    def model(self) -> str:
        return (os.environ.get(self.model_env) if self.model_env else None) or self.default_model

    def _key(self) -> str | None:
        for name in self.key_env:
            value = os.environ.get(name, "").strip()
            if value:
                return value
        return None

    def info(self) -> dict[str, Any]:
        models = list(dict.fromkeys([self.model, *self.models]))
        return {
            "id": self.id,
            "name": self.name,
            "configured": self.configured,
            "defaultModel": self.model,
            "models": models,
        }

    def chat_model(self, model: str, *, max_tokens: int, timeout: float) -> Any:
        key = self._key()
        if key is None:
            raise ProviderError(
                f"{self.name} is not configured: set {' or '.join(self.key_env)}.", code="provider_not_configured"
            )
        base_url = (os.environ.get(self.base_url_env, "").strip() or None) if self.base_url_env else None
        if self.id == "openai":
            from langchain_openai import ChatOpenAI

            # OpenAI-compatible servers behind a custom base URL rarely implement the Responses API.
            return ChatOpenAI(
                model=model,
                api_key=key,
                base_url=base_url,
                max_tokens=max_tokens,
                timeout=timeout,
                max_retries=2,
                use_responses_api=base_url is None,
            )
        if self.id == "anthropic":
            from langchain_anthropic import ChatAnthropic

            return ChatAnthropic(
                model=model, api_key=key, base_url=base_url, max_tokens=max_tokens, timeout=timeout, max_retries=2
            )
        if self.id == "gemini":
            from langchain_google_genai import ChatGoogleGenerativeAI

            # Current Gemini models reject sampling parameters, so the wrapper's default temperature is cleared.
            return ChatGoogleGenerativeAI(
                model=model,
                google_api_key=key,
                max_output_tokens=max_tokens,
                timeout=timeout,
                max_retries=2,
                temperature=None,
            )
        raise ProviderError(f"{self.name} has no chat model.")

    async def complete(
        self, messages: list[Message], *, model: str | None = None, max_tokens: int = 8000, timeout: float | None = None
    ) -> Completion:
        from langchain_core.messages import AIMessage, HumanMessage, SystemMessage

        chosen = model or self.model
        timeout = timeout or float(os.environ.get("AI_TIMEOUT_SECONDS", "120"))
        chat = self.chat_model(chosen, max_tokens=max_tokens, timeout=timeout)
        kinds = {"system": SystemMessage, "user": HumanMessage, "assistant": AIMessage}
        try:
            reply = await chat.ainvoke([kinds[m.role](content=m.content) for m in messages])
        except Exception as exc:
            raise ProviderError(_describe_failure(self.name, exc), code=_failure_code(exc)) from exc
        text = reply.text if not callable(reply.text) else reply.text()
        usage = getattr(reply, "usage_metadata", None) or {}
        return Completion(
            text=text or "",
            model=chosen,
            input_tokens=int(usage.get("input_tokens", 0) or 0),
            output_tokens=int(usage.get("output_tokens", 0) or 0),
        )


def _status(exc: Exception) -> int | None:
    return getattr(exc, "status_code", None) or getattr(getattr(exc, "response", None), "status_code", None)


def _is_timeout(exc: Exception) -> bool:
    return isinstance(exc, TimeoutError) or "timeout" in type(exc).__name__.lower()


def _failure_code(exc: Exception) -> str:
    status = _status(exc)
    if status in (401, 403):
        return "provider_rejected"
    if status == 404:
        return "model_not_found"
    if status == 429:
        return "provider_rate_limited"
    return "provider_timeout" if _is_timeout(exc) else "provider_error"


def _describe_failure(name: str, exc: Exception) -> str:
    status = _status(exc)
    if status in (401, 403):
        return f"{name} rejected the API key (HTTP {status})."
    if status == 404:
        return f"{name} does not offer the requested model (HTTP 404)."
    if status == 429:
        return f"{name} rate-limited the request (HTTP 429); try again shortly."
    if _is_timeout(exc):
        return f"{name} did not answer in time."
    return f"{name} request failed ({type(exc).__name__}{f', HTTP {status}' if status else ''})."


PROVIDERS: dict[str, Provider] = {
    p.id: p
    for p in (
        Provider(
            "anthropic",
            "Anthropic Claude",
            "claude-sonnet-5-5",
            ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2"],
            key_env=("ANTHROPIC_API_KEY",),
            model_env="ANTHROPIC_MODEL",
            base_url_env="ANTHROPIC_BASE_URL",
        ),
        Provider(
            "openai",
            "OpenAI",
            "gpt-6.2-sol",
            ["gpt-6.2-sol", "gpt-6.2-astra", "gpt-6.1-terra", "gpt-6-luna", "gpt-5.5", "gpt-5.4-mini"],
            key_env=("OPENAI_API_KEY",),
            model_env="OPENAI_MODEL",
            base_url_env="OPENAI_BASE_URL",
        ),
        Provider(
            "gemini",
            "Google Gemini",
            "gemini-3.8-flash",
            [
                "gemini-3.8-flash",
                "gemini-4-neon",
                "gemini-3.6-flash",
                "gemini-3.5-flash-lite",
                "gemini-3.1-pro-preview",
            ],
            key_env=("GEMINI_API_KEY", "GOOGLE_API_KEY"),
            model_env="GEMINI_MODEL",
        ),
        Provider(OFFLINE, "Offline heuristics", "heuristic-v1", ["heuristic-v1"]),
    )
}


def list_providers() -> list[dict[str, Any]]:
    return [p.info() for p in PROVIDERS.values()]


def resolve(provider: str | None, model: str | None = None) -> tuple[Provider, str]:
    """Pick the requested provider, else ``AI_DEFAULT_PROVIDER``, else the first configured one."""
    if model is not None and not MODEL_PATTERN.fullmatch(model):
        raise ProviderError("Model names may only contain letters, digits and . _ : / -", code="invalid_model")
    if provider:
        chosen = PROVIDERS.get(provider)
        if chosen is None:
            raise ProviderError(
                f"Unknown AI provider '{provider}'. Use one of: {', '.join(PROVIDERS)}.", code="unknown_provider"
            )
        if not chosen.configured:
            raise ProviderError(
                f"{chosen.name} is not configured: set {' or '.join(chosen.key_env)}.", code="provider_not_configured"
            )
    else:
        preferred = os.environ.get("AI_DEFAULT_PROVIDER", "").strip()
        ordered = [PROVIDERS[preferred]] if preferred in PROVIDERS else []
        ordered += [p for p in PROVIDERS.values() if p.id != OFFLINE]
        chosen = next((p for p in ordered if p.configured), PROVIDERS[OFFLINE])
    return chosen, model or chosen.model
