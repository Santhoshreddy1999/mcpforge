"""Derives the complete environment contract of a generated server from its manifest.

Credentials never appear in a manifest or in generated code. Every integration reads them
from environment variables whose names are derived deterministically from the integration
id, so ``.env.example``, Kubernetes Secrets, client configuration and README tables always
agree with what the server actually reads.
"""

from __future__ import annotations

from dataclasses import dataclass

from .models import (
    FilesystemIntegration,
    LlmIntegration,
    Manifest,
    MongoIntegration,
    RedisIntegration,
    RestIntegration,
    SqlIntegration,
)


@dataclass(frozen=True)
class EnvVarInfo:
    name: str
    description: str
    required: bool = False
    secret: bool = False
    default: str | None = None
    example: str | None = None
    source: str = "server"

    def to_dict(self) -> dict[str, object]:
        return {
            "name": self.name,
            "description": self.description,
            "required": self.required,
            "secret": self.secret,
            "default": self.default,
            "example": self.example,
            "source": self.source,
        }


def integration_prefix(integration_id: str) -> str:
    return integration_id.upper()


def integration_env(manifest: Manifest) -> list[EnvVarInfo]:
    out: list[EnvVarInfo] = []
    for integ in manifest.integrations:
        p = integration_prefix(integ.id)
        src = f"integration:{integ.id}"
        match integ:
            case RestIntegration():
                out.append(
                    EnvVarInfo(f"{p}_BASE_URL", f"Base URL for {integ.name}.", default=integ.base_url, source=src)
                )
                auth = integ.auth
                needed = not auth.optional
                if auth.type == "bearer":
                    out.append(
                        EnvVarInfo(
                            f"{p}_TOKEN", f"Bearer token for {integ.name}.", required=needed, secret=True, source=src
                        )
                    )
                elif auth.type in ("api_key_header", "api_key_query"):
                    out.append(
                        EnvVarInfo(
                            f"{p}_API_KEY", f"API key for {integ.name}.", required=needed, secret=True, source=src
                        )
                    )
                elif auth.type == "basic":
                    out.append(EnvVarInfo(f"{p}_USERNAME", f"Username for {integ.name}.", required=needed, source=src))
                    out.append(
                        EnvVarInfo(
                            f"{p}_PASSWORD",
                            f"Password or API token for {integ.name}.",
                            required=needed,
                            secret=True,
                            source=src,
                        )
                    )
                elif auth.type == "oauth2_client_credentials":
                    out.append(
                        EnvVarInfo(f"{p}_CLIENT_ID", f"OAuth client id for {integ.name}.", required=needed, source=src)
                    )
                    out.append(
                        EnvVarInfo(
                            f"{p}_CLIENT_SECRET",
                            f"OAuth client secret for {integ.name}.",
                            required=needed,
                            secret=True,
                            source=src,
                        )
                    )
                    out.append(
                        EnvVarInfo(
                            f"{p}_TOKEN_URL",
                            f"OAuth token endpoint for {integ.name}.",
                            required=needed and auth.token_url is None,
                            default=auth.token_url,
                            source=src,
                        )
                    )
            case SqlIntegration():
                scheme = "postgresql" if integ.type == "postgres" else "mysql"
                port = 5432 if integ.type == "postgres" else 3306
                out.append(
                    EnvVarInfo(
                        f"{p}_DSN",
                        f"Connection string for {integ.name}. Use a least-privilege"
                        f"{' read-only' if integ.read_only else ''} database user.",
                        required=True,
                        secret=True,
                        source=src,
                        example=f"{scheme}://app_readonly:change-me@localhost:{port}/app",
                    )
                )
            case MongoIntegration():
                out.append(
                    EnvVarInfo(
                        f"{p}_URI",
                        f"MongoDB connection URI for {integ.name}.",
                        required=True,
                        secret=True,
                        source=src,
                        example="mongodb://localhost:27017",
                    )
                )
            case RedisIntegration():
                out.append(
                    EnvVarInfo(
                        f"{p}_URL",
                        f"Redis URL for {integ.name}.",
                        required=True,
                        secret=True,
                        source=src,
                        example="redis://localhost:6379/0",
                    )
                )
            case FilesystemIntegration():
                out.append(
                    EnvVarInfo(
                        f"{p}_ROOT",
                        f"Root directory exposed by {integ.name}. Access outside it is rejected.",
                        default=integ.root,
                        source=src,
                    )
                )
            case LlmIntegration():
                out.append(
                    EnvVarInfo(
                        f"{p}_API_KEY",
                        f"{integ.provider.title()} API key for {integ.name}.",
                        required=True,
                        secret=True,
                        source=src,
                    )
                )
                out.append(EnvVarInfo(f"{p}_MODEL", f"Model used by {integ.name}.", default=integ.model, source=src))
                out.append(
                    EnvVarInfo(
                        f"{p}_BASE_URL",
                        f"Optional API base URL override for {integ.name}.",
                        default=integ.base_url,
                        source=src,
                    )
                )
    return out


def default_transport(manifest: Manifest) -> str:
    """stdio when available (what desktop MCP clients launch); container images set MCP_TRANSPORT explicitly."""
    transports = manifest.runtime.transports
    return "stdio" if "stdio" in transports else transports[0]


def server_env(manifest: Manifest) -> list[EnvVarInfo]:
    rt = manifest.runtime
    sec = manifest.security
    out = [
        EnvVarInfo(
            "MCP_TRANSPORT", f"Transport to serve: {', '.join(rt.transports)}.", default=default_transport(manifest)
        ),
        EnvVarInfo("LOG_LEVEL", "Log level.", default=manifest.observability.log_level),
        EnvVarInfo("LOG_FORMAT", "Log format: json or text.", default=manifest.observability.log_format),
        EnvVarInfo(
            "MCP_LOCAL_SCOPES",
            "Comma-separated scopes granted to the local (stdio) principal.",
            default=",".join(manifest.auth.local_scopes),
        ),
        EnvVarInfo(
            "MCP_ALLOW_PRIVATE_NETWORKS",
            "Allow integrations to call private/loopback addresses (weakens SSRF protection).",
            default=str(sec.allow_private_networks).lower(),
        ),
        EnvVarInfo(
            "MCP_EGRESS_ALLOWED_HOSTS",
            "Extra comma-separated host patterns REST integrations may call.",
            default=",".join(sec.allowed_hosts),
        ),
    ]
    if manifest.has_http:
        rate = sec.rate_limit
        out += [
            EnvVarInfo("MCP_HOST", "Interface to bind for HTTP transports.", default=rt.http.host),
            EnvVarInfo("MCP_PORT", "Port for HTTP transports.", default=str(rt.http.port)),
            EnvVarInfo(
                "MCP_TRUSTED_HOSTS",
                "Comma-separated Host header allowlist for HTTP transports "
                "(DNS rebinding protection). Empty allows any host on non-loopback binds.",
                default=",".join(sec.trusted_hosts),
            ),
            EnvVarInfo(
                "MCP_CORS_ORIGINS",
                "Comma-separated browser origins allowed to call the server.",
                default=",".join(sec.cors_origins),
            ),
            EnvVarInfo("MCP_MAX_REQUEST_BYTES", "Maximum HTTP request body size.", default=str(sec.max_request_bytes)),
            EnvVarInfo(
                "MCP_RATE_LIMIT_PER_MINUTE",
                "Requests per minute per client (0 disables rate limiting).",
                default=str(rate.requests_per_minute if rate else 0),
            ),
            EnvVarInfo(
                "MCP_RATE_LIMIT_BURST", "Burst size of the rate limiter.", default=str(rate.burst if rate else 0)
            ),
            EnvVarInfo(
                "MCP_METRICS",
                "Expose Prometheus metrics at /metrics.",
                default=str(manifest.observability.metrics).lower(),
            ),
        ]
    if manifest.auth.type == "api_key":
        out.append(
            EnvVarInfo(
                "MCP_API_KEYS",
                "API keys accepted on HTTP transports, separated by ';'. Each entry is 'key' (all scopes) or "
                "'key=scope1,scope2'. Prefix a hex digest with 'sha256:' to avoid storing plaintext keys. Generate a "
                'key with: python -c "import secrets; print(secrets.token_urlsafe(32))"',
                required=manifest.has_http,
                secret=True,
            )
        )
    elif manifest.auth.type == "oauth2" and manifest.auth.oauth2 is not None:
        o = manifest.auth.oauth2
        out += [
            EnvVarInfo(
                "OAUTH_ISSUER_URL", "OAuth 2.1 authorization server issuer.", default=o.issuer_url, source="auth"
            ),
            EnvVarInfo(
                "OAUTH_JWKS_URL", "JWKS endpoint used to verify access tokens.", default=o.jwks_url, source="auth"
            ),
            EnvVarInfo("OAUTH_AUDIENCE", "Expected token audience.", default=o.audience, source="auth"),
            EnvVarInfo(
                "MCP_RESOURCE_SERVER_URL",
                "Public URL of this MCP server (RFC 9728 resource).",
                default=o.resource_server_url,
                source="auth",
            ),
        ]
    if manifest.observability.telemetry.enabled:
        out += [
            EnvVarInfo(
                "MCPFORGE_TELEMETRY_URL",
                "Optional MCPForge ingest endpoint for execution telemetry.",
                source="telemetry",
            ),
            EnvVarInfo(
                "MCPFORGE_API_KEY", "Project API key used to authenticate telemetry.", secret=True, source="telemetry"
            ),
            EnvVarInfo("MCPFORGE_SERVER_ID", "Optional MCPForge server id attached to telemetry.", source="telemetry"),
        ]
    return out


def custom_env(manifest: Manifest) -> list[EnvVarInfo]:
    return [
        EnvVarInfo(
            e.name,
            e.description,
            required=e.required,
            secret=e.secret,
            default=e.default,
            example=e.example,
            source="custom",
        )
        for e in manifest.env
    ]


def all_env(manifest: Manifest) -> list[EnvVarInfo]:
    seen: dict[str, EnvVarInfo] = {}
    for var in [*server_env(manifest), *integration_env(manifest), *custom_env(manifest)]:
        seen.setdefault(var.name, var)
    return list(seen.values())


def secret_env_names(manifest: Manifest) -> list[str]:
    return [v.name for v in all_env(manifest) if v.secret]
