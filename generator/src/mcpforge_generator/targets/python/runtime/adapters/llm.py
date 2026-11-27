"""LLM completion adapter for OpenAI, Anthropic and Google Gemini.

Uses each provider's HTTP API directly so generated servers need no vendor SDKs. The
OpenAI provider also works with OpenAI-compatible endpoints (vLLM, Ollama, LM Studio...)
through ``<ID>_BASE_URL``; private addresses require ``MCP_ALLOW_PRIVATE_NETWORKS=true``.
"""

from __future__ import annotations

import json
import re
from typing import Any
from urllib.parse import quote, urlsplit

import httpx2

from ..logs import redact_text
from ..settings import ConfigError, env_str, get_settings, require_env
from .base import Adapter
from .netguard import EgressDenied, check_egress

DEFAULT_BASE_URLS = {
    "openai": "https://api.openai.com/v1",
    "anthropic": "https://api.anthropic.com",
    "gemini": "https://generativelanguage.googleapis.com",
}
_FENCE = re.compile(r"^```(?:json)?\s*(.*?)\s*```$", re.DOTALL)
_JSON_INSTRUCTION = "Respond with a single valid JSON value and nothing else."


def parse_json_reply(text: str) -> Any:
    candidate = text.strip()
    fenced = _FENCE.match(candidate)
    if fenced:
        candidate = fenced.group(1)
    return json.loads(candidate)


class LlmClient(Adapter):
    kind = "llm"

    def __init__(
        self,
        integration_id: str,
        name: str,
        *,
        provider: str,
        model: str,
        model_env: str,
        api_key_env: str,
        base_url: str | None,
        base_url_env: str,
        timeout_seconds: float,
        transport: httpx2.AsyncBaseTransport | None = None,
    ) -> None:
        super().__init__(integration_id, name)
        if provider not in DEFAULT_BASE_URLS:
            raise ValueError(f"Unsupported LLM provider {provider!r}")
        self.provider = provider
        self.default_model = model
        self.model_env = model_env
        self.api_key_env = api_key_env
        self.default_base_url = base_url
        self.base_url_env = base_url_env
        self.timeout_seconds = timeout_seconds
        self.transport = transport
        self._client: httpx2.AsyncClient | None = None

    @property
    def model(self) -> str:
        return env_str(self.model_env, self.default_model) or self.default_model

    @property
    def base_url(self) -> str:
        value = env_str(self.base_url_env, self.default_base_url) or DEFAULT_BASE_URLS[self.provider]
        if urlsplit(value).scheme not in ("http", "https"):
            raise ConfigError(f"{self.base_url_env} must be an http(s) URL")
        return value.rstrip("/")

    def _http(self) -> httpx2.AsyncClient:
        if self._client is None:
            self._client = httpx2.AsyncClient(
                timeout=self.timeout_seconds, follow_redirects=False, transport=self.transport, trust_env=False
            )
        return self._client

    async def complete(
        self,
        *,
        prompt: str,
        system: str | None = None,
        max_tokens: int = 1024,
        temperature: float = 0.2,
        response_format: str = "text",
    ) -> Any:
        api_key = require_env(self.api_key_env)
        base = self.base_url
        parts = urlsplit(base)
        settings = get_settings()
        try:
            await check_egress(
                parts.hostname or "",
                parts.port or (443 if parts.scheme == "https" else 80),
                allowlist=[],
                allow_private=settings.allow_private_networks,
            )
        except EgressDenied as exc:
            raise self.error(str(exc), code="egress_denied") from exc
        want_json = response_format == "json"
        if want_json:
            system = f"{system}\n\n{_JSON_INSTRUCTION}" if system else _JSON_INSTRUCTION
        text = await getattr(self, f"_{self.provider}")(
            base, api_key, prompt, system, max_tokens, temperature, want_json
        )
        if not want_json:
            return text
        try:
            return parse_json_reply(text)
        except ValueError as exc:
            raise self.error("The model did not return valid JSON.", code="invalid_model_output") from exc

    async def _post(self, url: str, headers: dict[str, str], body: dict[str, Any]) -> dict[str, Any]:
        try:
            response = await self._http().post(url, headers=headers, json=body)
        except httpx2.TimeoutException as exc:
            raise self.error(
                f"{self.name} timed out after {self.timeout_seconds:g}s.", code="upstream_timeout"
            ) from exc
        except httpx2.HTTPError as exc:
            raise self.error(
                f"{self.name} is unreachable ({type(exc).__name__}).", code="upstream_unreachable"
            ) from exc
        if response.status_code >= 400:
            detail = ""
            try:
                payload = response.json()
                error = payload.get("error") if isinstance(payload, dict) else None
                message = error.get("message") if isinstance(error, dict) else error
                detail = f": {redact_text(str(message))[:300]}" if message else ""
            except ValueError:
                pass
            raise self.error(
                f"{self.name} returned HTTP {response.status_code}{detail}",
                status=response.status_code,
                code=f"upstream_{response.status_code}",
            )
        return response.json()

    async def _openai(
        self, base: str, key: str, prompt: str, system: str | None, max_tokens: int, temperature: float, want_json: bool
    ) -> str:
        messages = ([{"role": "system", "content": system}] if system else []) + [{"role": "user", "content": prompt}]
        body: dict[str, Any] = {"model": self.model, "messages": messages, "temperature": temperature}
        body["max_completion_tokens" if "api.openai.com" in base else "max_tokens"] = max_tokens
        if want_json:
            body["response_format"] = {"type": "json_object"}
        headers = {"Authorization": f"Bearer {key}"}
        try:
            data = await self._post(f"{base}/chat/completions", headers, body)
        except Exception as exc:
            # Reasoning models only accept their default temperature; retry once without it.
            if getattr(exc, "status", None) == 400 and "temperature" in str(exc).lower():
                body.pop("temperature")
                data = await self._post(f"{base}/chat/completions", headers, body)
            else:
                raise
        try:
            return str(data["choices"][0]["message"]["content"] or "")
        except (KeyError, IndexError, TypeError) as exc:
            raise self.error(f"Unexpected response from {self.name}.", code="unexpected_response") from exc

    async def _anthropic(
        self, base: str, key: str, prompt: str, system: str | None, max_tokens: int, temperature: float, want_json: bool
    ) -> str:
        body: dict[str, Any] = {
            "model": self.model,
            "max_tokens": max_tokens,
            "temperature": temperature,
            "messages": [{"role": "user", "content": prompt}],
        }
        if system:
            body["system"] = system
        headers = {"x-api-key": key, "anthropic-version": "2023-06-01"}
        data = await self._post(f"{base}/v1/messages", headers, body)
        blocks = data.get("content") or []
        return "".join(b.get("text", "") for b in blocks if isinstance(b, dict) and b.get("type") == "text")

    async def _gemini(
        self, base: str, key: str, prompt: str, system: str | None, max_tokens: int, temperature: float, want_json: bool
    ) -> str:
        config: dict[str, Any] = {"maxOutputTokens": max_tokens, "temperature": temperature}
        if want_json:
            config["responseMimeType"] = "application/json"
        body: dict[str, Any] = {"contents": [{"role": "user", "parts": [{"text": prompt}]}], "generationConfig": config}
        if system:
            body["systemInstruction"] = {"parts": [{"text": system}]}
        url = f"{base}/v1beta/models/{quote(self.model, safe='')}:generateContent"
        data = await self._post(url, {"x-goog-api-key": key}, body)
        try:
            parts = data["candidates"][0]["content"]["parts"]
        except (KeyError, IndexError, TypeError) as exc:
            reason = (data.get("promptFeedback") or {}).get("blockReason") if isinstance(data, dict) else None
            message = f"{self.name} returned no content" + (f" (blocked: {reason})." if reason else ".")
            raise self.error(message, code="unexpected_response") from exc
        return "".join(p.get("text", "") for p in parts if isinstance(p, dict))

    async def check(self) -> dict[str, Any]:
        try:
            require_env(self.api_key_env)
            _ = self.base_url
        except ConfigError as exc:
            return {"ok": False, "detail": str(exc)}
        return {"ok": True, "detail": f"{self.provider}:{self.model}"}

    async def aclose(self) -> None:
        if self._client is not None:
            await self._client.aclose()
            self._client = None
