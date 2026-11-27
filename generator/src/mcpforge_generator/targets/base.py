"""Language-neutral view of a normalized manifest shared by every code generation target."""

from __future__ import annotations

import keyword
import sys
from dataclasses import dataclass
from functools import cached_property
from typing import Any
from urllib.parse import urlsplit

from .. import __version__
from ..codegen.samples import sample_arguments
from ..manifest.env import EnvVarInfo, all_env, default_transport
from ..manifest.models import (
    FilesystemIntegration,
    Integration,
    LlmIntegration,
    Manifest,
    MongoIntegration,
    PromptSpec,
    RedisIntegration,
    ResourceSpec,
    RestIntegration,
    SqlIntegration,
    ToolSpec,
)
from ..manifest.naming import humanize
from ..manifest.templating import STRUCTURED_PLACEHOLDER

GENERATOR_NAME = "mcpforge-generator"
GENERATOR_VERSION = __version__

# Package names a generated server must not take, because its own dependencies or the
# standard library already own them.
_TAKEN_MODULES = {
    "aiomysql",
    "anyio",
    "asyncpg",
    "bson",
    "cryptography",
    "httpx",
    "httpx2",
    "jsonschema",
    "jwt",
    "mcp",
    "mcp_types",
    "multipart",
    "opentelemetry",
    "prometheus_client",
    "pydantic",
    "pydantic_core",
    "pymongo",
    "pytest",
    "redis",
    "sse_starlette",
    "starlette",
    "tests",
    "typing_extensions",
    "uvicorn",
}


def python_package_name(slug: str) -> str:
    name = slug.replace("-", "_")
    if keyword.iskeyword(name) or name in sys.stdlib_module_names or name in _TAKEN_MODULES:
        name += "_server"
    return name


@dataclass(frozen=True)
class GenerateOptions:
    include_tests: bool = True
    include_deploy: bool = True
    include_ci: bool = True
    install_dir: str | None = None
    """Absolute path the project will be checked out to; used in stdio client configurations."""
    public_url: str | None = None
    """Public MCP endpoint of a deployed instance; used in remote client configurations."""
    image_ref: str | None = None
    """Pushed image (``repo:tag`` or ``repo@sha256:...``) that deployment assets should run."""


@dataclass(frozen=True)
class ExcludedTool:
    name: str
    reason: str


def tool_exclusion_reason(tool: ToolSpec) -> str:
    if not tool.enabled:
        return "disabled"
    if tool.approval.status == "rejected":
        return "rejected in review"
    return f"{tool.operation} operation awaiting approval"


def integration_kind(integ: Integration) -> str:
    match integ:
        case RestIntegration():
            return "rest"
        case SqlIntegration():
            return "sql"
        case MongoIntegration():
            return "mongo"
        case RedisIntegration():
            return "redis"
        case FilesystemIntegration():
            return "filesystem"
        case LlmIntegration():
            return "llm"
    raise TypeError(f"Unsupported integration {integ!r}")


def test_value(var: EnvVarInfo) -> str:
    """A harmless value for an environment variable in generated test suites."""
    if var.default:
        return var.default
    if var.example and not var.secret:
        return var.example
    name = var.name
    if name.endswith("_DSN"):
        return var.example or "postgresql://test:test@localhost:5432/test"
    if name.endswith("_URI"):
        return "mongodb://localhost:27017"
    if name.endswith("_URL"):
        return "redis://localhost:6379/0" if "redis" in (var.description or "").lower() else "https://example.com"
    return f"test-{name.lower().replace('_', '-')}"


class ProjectInfo:
    """Derived names, environment contract and per-item facts for one manifest."""

    def __init__(self, manifest: Manifest, options: GenerateOptions | None = None) -> None:
        self.manifest = manifest
        self.options = options or GenerateOptions()
        md = manifest.metadata
        self.slug = md.name
        self.display_name = md.display_name
        self.description = md.description or f"{md.display_name} MCP server."
        self.version = md.version
        self.python_package = python_package_name(md.name)
        self.transports = list(manifest.runtime.transports)
        self.default_transport = default_transport(manifest)
        self.http = manifest.runtime.http
        self.has_http = manifest.has_http
        self.has_stdio = "stdio" in self.transports
        self.http_transport = next((t for t in self.transports if t != "stdio"), None)
        self.auth = manifest.auth
        self.generator = {"name": GENERATOR_NAME, "version": GENERATOR_VERSION}

    # -- items ------------------------------------------------------------------------------

    @property
    def tools(self) -> list[ToolSpec]:
        return self.manifest.active_tools

    @property
    def resources(self) -> list[ResourceSpec]:
        return self.manifest.active_resources

    @property
    def prompts(self) -> list[PromptSpec]:
        return self.manifest.active_prompts

    @property
    def integrations(self) -> list[Integration]:
        return list(self.manifest.integrations)

    @cached_property
    def excluded_tools(self) -> list[ExcludedTool]:
        return [ExcludedTool(t.name, tool_exclusion_reason(t)) for t in self.manifest.excluded_tools]

    def integration_kinds(self) -> set[str]:
        return {integration_kind(i) for i in self.manifest.integrations}

    @cached_property
    def scopes(self) -> list[str]:
        found: list[str] = []
        for item in [*self.tools, *self.resources]:
            for s in item.access.scopes:
                if s not in found:
                    found.append(s)
        if self.auth.oauth2:
            for s in self.auth.oauth2.required_scopes:
                if s not in found:
                    found.append(s)
        return found

    # -- environment --------------------------------------------------------------------------

    @cached_property
    def env(self) -> list[EnvVarInfo]:
        return all_env(self.manifest)

    @cached_property
    def secret_env(self) -> list[EnvVarInfo]:
        return [v for v in self.env if v.secret]

    @cached_property
    def config_env(self) -> list[EnvVarInfo]:
        return [v for v in self.env if not v.secret]

    def integration_env(self, integ: Integration) -> list[EnvVarInfo]:
        return [v for v in self.env if v.source == f"integration:{integ.id}"]

    # -- deployment ---------------------------------------------------------------------------

    @property
    def image(self) -> str:
        if self.options.image_ref:
            return self.options.image_ref
        repo = self.manifest.deployment.image_repository or self.slug
        return f"{repo}:{self.version}"

    @property
    def container_port(self) -> int:
        return self.http.port

    @property
    def mcp_path(self) -> str:
        return "/sse" if self.http_transport == "sse" else self.http.path

    def local_url(self) -> str:
        return f"http://127.0.0.1:{self.http.port}{self.mcp_path}"

    @property
    def remote_url(self) -> str:
        return self.options.public_url or self.local_url()

    @property
    def install_dir(self) -> str:
        return self.options.install_dir or f"/absolute/path/to/{self.slug}"

    @property
    def client_key_env(self) -> str:
        """Client-side variable holding the API key a client presents to this server."""
        return f"{self.slug.upper().replace('-', '_')}_API_KEY"

    @property
    def client_auth_header(self) -> tuple[str, str] | None:
        """(header name, value prefix) remote clients send, or None when no header is needed."""
        if self.auth.type != "api_key":
            return None
        header = self.auth.api_key.header if self.auth.api_key else "authorization"
        return ("Authorization", "Bearer ") if header == "authorization" else ("X-API-Key", "")

    # -- samples ------------------------------------------------------------------------------

    def sample_args(self, tool: ToolSpec) -> dict[str, Any]:
        args = sample_arguments(tool.input)
        handler = tool.handler
        if handler.type == "filesystem":
            integ = self.manifest.integration(handler.integration)
            if isinstance(integ, FilesystemIntegration) and integ.allowed_extensions:
                name = STRUCTURED_PLACEHOLDER.fullmatch(handler.path)
                if name and isinstance(args.get(name.group(1)), str):
                    args[name.group(1)] = _with_extension(args[name.group(1)], integ.allowed_extensions[0])
        return args

    def title(self, name: str, title: str | None) -> str:
        return title or humanize(name)


def _with_extension(path: str, extension: str) -> str:
    ext = extension if extension.startswith(".") else f".{extension}"
    stem, dot, _ = path.rpartition(".")
    return f"{stem if dot else path}{ext}"


def host_of(url: str) -> str:
    return urlsplit(url).hostname or ""
