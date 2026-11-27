"""Authentication for HTTP transports and principal resolution for every call.

* ``api_key``: clients send ``Authorization: Bearer <key>`` (or ``X-API-Key``). Accepted keys
  come from ``MCP_API_KEYS``; entries may be stored as ``sha256:<hex>`` digests.
* ``oauth2``: clients send OAuth 2.1 access tokens (JWTs) issued by ``OAUTH_ISSUER_URL``;
  signatures are verified against ``OAUTH_JWKS_URL``. ``MCP_API_KEYS`` is honoured as a
  fallback for service-to-service callers when it is set.
* stdio: the launching user is trusted and receives ``MCP_LOCAL_SCOPES``.
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import re
from collections.abc import Iterable, Mapping
from contextvars import ContextVar
from dataclasses import dataclass, field
from typing import Any

import anyio

from . import config
from .settings import ConfigError, env_str, get_settings

log = logging.getLogger(__name__)

_SCOPE = re.compile(r"^[A-Za-z0-9_.:*-]{1,100}$")


@dataclass(frozen=True)
class Principal:
    subject: str
    scopes: frozenset[str] = field(default_factory=frozenset)
    method: str = "local"
    authenticated: bool = True
    client_id: str | None = None

    def has_scope(self, scope: str) -> bool:
        if "*" in self.scopes or scope in self.scopes:
            return True
        return any(s.endswith(":*") and scope.startswith(s[:-1]) for s in self.scopes)

    def missing(self, required: Iterable[str]) -> list[str]:
        return [s for s in required if not self.has_scope(s)]


ANONYMOUS = Principal("anonymous", frozenset(), "anonymous", authenticated=False)

_current: ContextVar[Principal | None] = ContextVar("mcp_principal", default=None)
_local_mode = True


def use_http_mode() -> None:
    """Called when serving HTTP: calls without an authenticated principal are then anonymous."""
    global _local_mode
    _local_mode = False


def use_local_mode() -> None:
    global _local_mode
    _local_mode = True


def local_principal() -> Principal:
    return Principal("local", frozenset(get_settings().local_scopes), "local")


def set_current(principal: Principal | None) -> Any:
    return _current.set(principal)


def reset_current(token: Any) -> None:
    _current.reset(token)


def current_principal(ctx: Any = None) -> Principal:
    principal = _current.get()
    if principal is not None:
        return principal
    request = None
    if ctx is not None:
        try:
            request = ctx.request_context.request
        except (AttributeError, ValueError, LookupError):
            request = None
    if request is not None:
        state = getattr(request, "state", None)
        found = getattr(state, "principal", None) if state is not None else None
        if isinstance(found, Principal):
            return found
    return local_principal() if _local_mode else ANONYMOUS


# -- API keys ----------------------------------------------------------------------------


@dataclass(frozen=True)
class ApiKeyEntry:
    digest: bytes
    scopes: frozenset[str]
    label: str


def parse_api_keys(raw: str | None) -> list[ApiKeyEntry]:
    """Parse ``MCP_API_KEYS``: ``key`` or ``key=scope1,scope2`` entries separated by ``;``."""
    entries: list[ApiKeyEntry] = []
    for index, chunk in enumerate(p.strip() for p in (raw or "").split(";")):
        if not chunk:
            continue
        key, sep, scope_part = chunk.partition("=")
        key = key.strip()
        if key.lower().startswith("sha256:"):
            hex_digest = key[7:].strip().lower()
            if not re.fullmatch(r"[0-9a-f]{64}", hex_digest):
                raise ConfigError(f"MCP_API_KEYS entry {index + 1} has an invalid sha256 digest")
            digest = bytes.fromhex(hex_digest)
            label = f"key-{hex_digest[:8]}"
        else:
            if len(key) < 16:
                raise ConfigError(f"MCP_API_KEYS entry {index + 1} is shorter than 16 characters")
            digest = hashlib.sha256(key.encode()).digest()
            label = f"key-{digest.hex()[:8]}"
        if sep:
            scopes = frozenset(s.strip() for s in scope_part.split(",") if s.strip())
            bad = [s for s in scopes if not _SCOPE.match(s)]
            if bad:
                raise ConfigError(f"MCP_API_KEYS entry {index + 1} has invalid scopes: {', '.join(bad)}")
        else:
            scopes = frozenset({"*"})
        entries.append(ApiKeyEntry(digest, scopes, label))
    return entries


def match_api_key(presented: str, entries: list[ApiKeyEntry]) -> ApiKeyEntry | None:
    digest = hashlib.sha256(presented.encode()).digest()
    found: ApiKeyEntry | None = None
    for entry in entries:
        if hmac.compare_digest(digest, entry.digest):
            found = entry
    return found


def _bearer(headers: Mapping[str, str]) -> str | None:
    value = headers.get("authorization", "")
    if value[:7].lower() == "bearer ":
        token = value[7:].strip()
        return token or None
    return None


# -- OAuth 2.1 resource server -----------------------------------------------------------


class AuthFailure(Exception):
    def __init__(self, reason: str, message: str, *, status: int = 401, error: str = "invalid_token") -> None:
        super().__init__(message)
        self.reason = reason
        self.status = status
        self.error = error


class JwtVerifier:
    def __init__(
        self, issuer: str, jwks_url: str, audience: str | None, algorithms: list[str], required_scopes: list[str]
    ) -> None:
        import jwt

        self._jwt = jwt
        self.issuer = issuer
        self.audience = audience
        self.algorithms = algorithms
        self.required_scopes = required_scopes
        self._jwks = jwt.PyJWKClient(jwks_url, cache_keys=True, lifespan=300, timeout=5)

    def _verify_sync(self, token: str) -> Principal:
        jwt = self._jwt
        try:
            key = self._jwks.get_signing_key_from_jwt(token)
            claims = jwt.decode(
                token,
                key.key,
                algorithms=self.algorithms,
                audience=self.audience,
                issuer=self.issuer,
                leeway=30,
                options={"require": ["exp", "iss"], "verify_aud": self.audience is not None},
            )
        except jwt.PyJWKClientError as exc:
            raise AuthFailure("jwks_unavailable", "Unable to verify the access token signature.") from exc
        except jwt.PyJWTError as exc:
            raise AuthFailure("invalid_token", f"Invalid access token: {exc}.") from exc
        raw_scopes: Any = claims.get("scope", claims.get("scp", []))
        scopes = frozenset(raw_scopes.split() if isinstance(raw_scopes, str) else raw_scopes or [])
        missing = [s for s in self.required_scopes if s not in scopes]
        if missing:
            raise AuthFailure(
                "insufficient_scope",
                f"Token is missing required scopes: {', '.join(missing)}.",
                status=403,
                error="insufficient_scope",
            )
        subject = str(claims.get("sub") or claims.get("client_id") or "unknown")
        return Principal(subject, scopes, "oauth2", client_id=claims.get("client_id") or claims.get("azp"))

    async def verify(self, token: str) -> Principal:
        return await anyio.to_thread.run_sync(self._verify_sync, token)


class Authenticator:
    """Resolves the principal for an HTTP request according to the configured auth mode."""

    def __init__(self) -> None:
        self.mode: str = config.AUTH_TYPE
        self.api_keys = parse_api_keys(env_str("MCP_API_KEYS"))
        self.verifier: JwtVerifier | None = None
        self.resource_url: str | None = None
        if self.mode == "api_key" and not self.api_keys:
            raise ConfigError(
                "API key authentication is enabled but MCP_API_KEYS is empty. Set at least one key (see .env.example)."
            )
        if self.mode == "oauth2":
            oauth = config.OAUTH or {}
            issuer = env_str("OAUTH_ISSUER_URL", oauth.get("issuer_url"))
            jwks = env_str("OAUTH_JWKS_URL", oauth.get("jwks_url"))
            if not issuer or not jwks:
                raise ConfigError("OAuth is enabled but OAUTH_ISSUER_URL / OAUTH_JWKS_URL are not set.")
            self.resource_url = env_str("MCP_RESOURCE_SERVER_URL", oauth.get("resource_server_url"))
            audience = env_str("OAUTH_AUDIENCE", oauth.get("audience")) or self.resource_url
            if audience is None:
                log.warning("OAUTH_AUDIENCE and MCP_RESOURCE_SERVER_URL are unset; token audience is not verified")
            self.issuer = issuer
            self.verifier = JwtVerifier(
                issuer,
                jwks,
                audience,
                list(oauth.get("algorithms") or ["RS256"]),
                list(oauth.get("required_scopes") or []),
            )

    @property
    def enforced(self) -> bool:
        return self.mode != "none"

    async def authenticate(self, headers: Mapping[str, str]) -> Principal:
        if self.mode == "none":
            return Principal("anonymous", frozenset({"*"}), "none")
        token = _bearer(headers) or headers.get("x-api-key", "").strip() or None
        if token is None:
            if config.ALLOW_ANONYMOUS:
                return ANONYMOUS
            raise AuthFailure("missing_credentials", "Authentication required.", error="invalid_request")
        if self.verifier is not None and token.count(".") == 2:
            return await self.verifier.verify(token)
        entry = match_api_key(token, self.api_keys) if self.api_keys else None
        if entry is None:
            raise AuthFailure("invalid_credentials", "Invalid credentials.")
        return Principal(entry.label, entry.scopes, "api_key")
