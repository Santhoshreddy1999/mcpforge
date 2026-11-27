"""HTTP/REST integration adapter.

Requests are always relative to the configured base URL and path parameters are URL-encoded,
so tool input can never change the host. Redirects are not followed, responses are size
limited, and only idempotent requests are retried after the request may have been sent.
"""

from __future__ import annotations

import asyncio
import json
import random
import time
from collections.abc import Mapping
from typing import Any
from urllib.parse import quote, urlsplit

import httpx2

from .. import config
from ..jsonutil import PLACEHOLDER, expand_optional, extract_path, render_structured, to_jsonable
from ..logs import redact_text
from ..settings import ConfigError, env_str, get_settings, require_env
from .base import Adapter
from .netguard import EgressDenied, check_egress

_IDEMPOTENT = {"GET", "HEAD", "OPTIONS", "PUT", "DELETE"}
_RETRY_STATUSES = {429, 502, 503, 504}
_DETAIL_KEYS = ("message", "error_description", "detail", "error", "title", "errors", "reason")


def _query_value(value: Any) -> Any:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (list, tuple)):
        return [_query_value(v) for v in value]
    plain = to_jsonable(value)
    if isinstance(plain, (dict, list)):
        return json.dumps(plain, separators=(",", ":"))
    return str(plain)


def _upstream_detail(data: Any) -> str | None:
    if isinstance(data, Mapping):
        for key in _DETAIL_KEYS:
            value = data.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()
            if isinstance(value, Mapping) and isinstance(value.get("message"), str):
                return str(value["message"])
            if isinstance(value, list) and value:
                return json.dumps(to_jsonable(value))[:300]
    if isinstance(data, str) and data.strip() and len(data) < 500 and "<html" not in data.lower():
        return data.strip()
    return None


class RestClient(Adapter):
    kind = "rest"

    def __init__(
        self,
        integration_id: str,
        name: str,
        *,
        base_url_env: str,
        base_url: str,
        auth: Mapping[str, Any],
        headers: Mapping[str, str],
        timeout_seconds: float,
        max_retries: int,
        max_response_bytes: int,
        allowed_hosts: list[str],
        allow_private_network: bool,
        verify_tls: bool,
        transport: httpx2.AsyncBaseTransport | None = None,
    ) -> None:
        super().__init__(integration_id, name)
        self.base_url_env = base_url_env
        self.default_base_url = base_url
        self.auth = dict(auth)
        self.headers = dict(headers)
        self.timeout_seconds = timeout_seconds
        self.max_retries = max_retries
        self.max_response_bytes = max_response_bytes
        self.allowed_hosts = list(allowed_hosts)
        self.allow_private_network = allow_private_network
        self.verify_tls = verify_tls
        self.transport = transport
        self._client: httpx2.AsyncClient | None = None
        self._token: tuple[str, float] | None = None
        self._token_lock = asyncio.Lock()

    # -- configuration ---------------------------------------------------------------------

    @property
    def base_url(self) -> str:
        value = env_str(self.base_url_env, self.default_base_url) or ""
        parts = urlsplit(value)
        if parts.scheme not in ("http", "https") or not parts.hostname:
            raise ConfigError(f"{self.base_url_env} must be an absolute http(s) URL")
        if parts.username or parts.password:
            raise ConfigError(f"{self.base_url_env} must not embed credentials; use the auth variables instead")
        return value.rstrip("/")

    def _http(self) -> httpx2.AsyncClient:
        if self._client is None:
            self._client = httpx2.AsyncClient(
                timeout=httpx2.Timeout(self.timeout_seconds, connect=min(10.0, self.timeout_seconds)),
                verify=self.verify_tls,
                follow_redirects=False,
                transport=self.transport,
                headers={"User-Agent": f"{config.SERVER_NAME}/{config.VERSION}", **self.headers},
                trust_env=False,
            )
        return self._client

    async def check(self) -> dict[str, Any]:
        try:
            _ = self.base_url
            self._credential_names_present()
        except ConfigError as exc:
            return {"ok": False, "detail": str(exc)}
        return {"ok": True, "detail": "configured"}

    _CREDENTIAL_KEYS = (
        "token_env",
        "api_key_env",
        "username_env",
        "password_env",
        "client_id_env",
        "client_secret_env",
    )

    def _credentials_configured(self) -> bool:
        """Optional credentials are used only when every variable they need is set."""
        names = [self.auth[key] for key in self._CREDENTIAL_KEYS if self.auth.get(key)]
        return all(env_str(name) is not None for name in names)

    def _credential_names_present(self) -> None:
        if self.auth.get("optional"):
            return
        for key in self._CREDENTIAL_KEYS:
            name = self.auth.get(key)
            if name:
                require_env(name)

    async def aclose(self) -> None:
        if self._client is not None:
            await self._client.aclose()
            self._client = None

    # -- request building --------------------------------------------------------------------

    def _render_path(self, template: str, args: Mapping[str, Any]) -> str:
        def substitute(match: Any) -> str:
            value = args.get(match.group(1))
            if value is None:
                raise self.error(f"Missing value for path parameter {match.group(1)!r}.", code="invalid_arguments")
            plain = to_jsonable(value)
            text = ("true" if plain else "false") if isinstance(plain, bool) else str(plain)
            return quote(text, safe="")

        path = PLACEHOLDER.sub(substitute, expand_optional(template, args))
        if not path.startswith("/") or path.startswith("//"):
            raise self.error("Request path must be relative to the integration base URL.", code="invalid_path")
        # HTTP clients collapse dot segments, so ".." would reach a different endpoint.
        if any(segment in (".", "..") for segment in path.split("?")[0].split("/")):
            raise self.error("Path parameters cannot be '.' or '..'.", code="invalid_path")
        return path

    def _render_query(self, template: Mapping[str, Any] | None, args: Mapping[str, Any]) -> dict[str, Any]:
        rendered = render_structured(dict(template or {}), args)
        return {k: _query_value(v) for k, v in rendered.items() if v is not None}

    async def _auth(self) -> tuple[dict[str, str], dict[str, str], httpx2.Auth | None]:
        kind = self.auth.get("type", "none")
        if self.auth.get("optional") and not self._credentials_configured():
            return {}, {}, None
        if kind == "bearer":
            return (
                {"Authorization": f"{self.auth.get('scheme') or 'Bearer'} {require_env(self.auth['token_env'])}"},
                {},
                None,
            )
        if kind == "api_key_header":
            return {self.auth.get("header_name") or "X-API-Key": require_env(self.auth["api_key_env"])}, {}, None
        if kind == "api_key_query":
            return {}, {self.auth.get("query_param") or "api_key": require_env(self.auth["api_key_env"])}, None
        if kind == "basic":
            return (
                {},
                {},
                httpx2.BasicAuth(require_env(self.auth["username_env"]), require_env(self.auth["password_env"])),
            )
        if kind == "oauth2_client_credentials":
            return {"Authorization": f"Bearer {await self._client_credentials_token()}"}, {}, None
        return {}, {}, None

    async def _client_credentials_token(self) -> str:
        async with self._token_lock:
            if self._token and self._token[1] > time.monotonic() + 30:
                return self._token[0]
            token_url = env_str(self.auth["token_url_env"], self.auth.get("token_url"))
            if not token_url:
                raise ConfigError(f"{self.auth['token_url_env']} is not set")
            parts = urlsplit(token_url)
            await self._guard(
                parts.hostname or "",
                parts.port or (443 if parts.scheme == "https" else 80),
                extra_hosts=[parts.hostname or ""],
            )
            data = {"grant_type": "client_credentials"}
            if self.auth.get("scopes"):
                data["scope"] = " ".join(self.auth["scopes"])
            try:
                response = await self._http().post(
                    token_url,
                    data=data,
                    auth=httpx2.BasicAuth(
                        require_env(self.auth["client_id_env"]), require_env(self.auth["client_secret_env"])
                    ),
                )
            except httpx2.HTTPError as exc:
                raise self.error(
                    f"Could not obtain an access token for {self.name} ({type(exc).__name__}).", code="upstream_auth"
                ) from exc
            if response.status_code != 200:
                raise self.error(
                    f"{self.name} token endpoint returned HTTP {response.status_code}.",
                    status=response.status_code,
                    code="upstream_auth",
                )
            payload = response.json()
            token = payload.get("access_token")
            if not isinstance(token, str):
                raise self.error(f"{self.name} token endpoint returned no access_token.", code="upstream_auth")
            self._token = (token, time.monotonic() + float(payload.get("expires_in", 300)))
            return token

    async def _guard(self, host: str, port: int, *, extra_hosts: list[str] | None = None) -> None:
        settings = get_settings()
        base_host = urlsplit(self.base_url).hostname or ""
        allowlist = [*self.allowed_hosts, *settings.egress_allowed_hosts, base_host, *(extra_hosts or [])]
        try:
            await check_egress(
                host,
                port,
                allowlist=allowlist,
                allow_private=self.allow_private_network or settings.allow_private_networks,
            )
        except EgressDenied as exc:
            raise self.error(str(exc), code="egress_denied") from exc

    # -- execution -----------------------------------------------------------------------------

    async def request(
        self,
        method: str,
        path: str,
        *,
        args: Mapping[str, Any],
        query: Mapping[str, Any] | None = None,
        headers: Mapping[str, Any] | None = None,
        body: Any = None,
        body_mode: str = "json",
        response_path: str | None = None,
        response_default: Any = None,
        error_messages: Mapping[str, str] | None = None,
    ) -> Any:
        method = method.upper()
        url = self.base_url + self._render_path(path, args)
        parts = urlsplit(url)
        await self._guard(parts.hostname or "", parts.port or (443 if parts.scheme == "https" else 80))
        params = self._render_query(query, args)
        request_headers = {
            k: str(_query_value(v)) for k, v in render_structured(dict(headers or {}), args).items() if v is not None
        }
        auth_headers, auth_params, basic = await self._auth()
        request_headers.update(auth_headers)
        params.update(auth_params)
        kwargs: dict[str, Any] = {"params": params, "headers": request_headers}
        if basic is not None:
            kwargs["auth"] = basic
        if body is not None:
            payload = to_jsonable(render_structured(body, args))
            if body_mode == "form":
                kwargs["data"] = {k: _query_value(v) for k, v in (payload or {}).items() if v is not None}
            else:
                kwargs["json"] = payload

        attempts = self.max_retries + 1
        for attempt in range(attempts):
            last = attempt == attempts - 1
            try:
                async with self._http().stream(method, url, **kwargs) as response:
                    if (
                        response.status_code in _RETRY_STATUSES
                        and not last
                        and (method in _IDEMPOTENT or response.status_code == 429)
                    ):
                        await asyncio.sleep(self._retry_delay(attempt, response.headers.get("retry-after")))
                        continue
                    raw = await self._read_limited(response)
                    return self._handle(response, raw, response_path, response_default, error_messages)
            except (httpx2.ConnectError, httpx2.ConnectTimeout, httpx2.PoolTimeout) as exc:
                if not last:
                    await asyncio.sleep(self._retry_delay(attempt, None))
                    continue
                raise self.error(
                    f"{self.name} is unreachable ({type(exc).__name__}).", code="upstream_unreachable"
                ) from exc
            except (httpx2.ReadTimeout, httpx2.WriteTimeout, httpx2.RemoteProtocolError, httpx2.ReadError) as exc:
                if method in _IDEMPOTENT and not last:
                    await asyncio.sleep(self._retry_delay(attempt, None))
                    continue
                raise self.error(
                    f"Request to {self.name} failed ({type(exc).__name__}).", code="upstream_error"
                ) from exc
            except httpx2.HTTPError as exc:
                raise self.error(
                    f"Request to {self.name} failed ({type(exc).__name__}).", code="upstream_error"
                ) from exc
        raise self.error(
            f"{self.name} did not respond successfully after {attempts} attempts.", code="upstream_unavailable"
        )

    @staticmethod
    def _retry_delay(attempt: int, retry_after: str | None) -> float:
        if retry_after:
            try:
                return min(float(retry_after), 10.0)
            except ValueError:
                pass
        return min(0.25 * (2**attempt) + random.uniform(0, 0.25), 5.0)  # noqa: S311 - jitter only

    async def _read_limited(self, response: httpx2.Response) -> bytes:
        chunks: list[bytes] = []
        total = 0
        async for chunk in response.aiter_bytes():
            total += len(chunk)
            if total > self.max_response_bytes:
                raise self.error(
                    f"Response from {self.name} exceeded {self.max_response_bytes} bytes.", code="response_too_large"
                )
            chunks.append(chunk)
        return b"".join(chunks)

    def _handle(
        self,
        response: httpx2.Response,
        raw: bytes,
        response_path: str | None,
        response_default: Any,
        error_messages: Mapping[str, str] | None,
    ) -> Any:
        status = response.status_code
        content_type = response.headers.get("content-type", "")
        data: Any = None
        if raw:
            text = raw.decode(response.encoding or "utf-8", errors="replace")
            if "json" in content_type or text.lstrip()[:1] in ("{", "["):
                try:
                    data = json.loads(text)
                except ValueError:
                    data = text
            else:
                data = text
        if 200 <= status < 300:
            if response_path:
                try:
                    return extract_path(data, response_path)
                except (KeyError, IndexError) as exc:
                    if response_default is not None:
                        return response_default
                    raise self.error(
                        f"Unexpected response from {self.name}: {exc}.", code="unexpected_response"
                    ) from exc
                except TypeError as exc:
                    raise self.error(
                        f"Unexpected response from {self.name}: {exc}.", code="unexpected_response"
                    ) from exc
            return data
        if 300 <= status < 400:
            raise self.error(
                f"{self.name} responded with a redirect (HTTP {status}); redirects are not followed.",
                status=status,
                code="upstream_redirect",
            )
        messages = error_messages or {}
        message = messages.get(str(status)) or messages.get(f"{status // 100}xx")
        if not message:
            detail = _upstream_detail(data)
            message = f"{self.name} returned HTTP {status}" + (f": {redact_text(detail)[:300]}" if detail else ".")
        raise self.error(message, status=status, code=f"upstream_{status}")
