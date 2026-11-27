"""The MCPForge project manifest (``mcpforge.dev/v1``).

The manifest is the single, declarative description of an MCP server. Every artifact
MCPForge produces (source code, tests, container images, Kubernetes objects, client
configuration) is a pure function of a validated manifest, which keeps generated servers
reproducible and independent of the platform that produced them.

These Pydantic models are the source of truth; ``shared/schemas/mcpforge-manifest.schema.json``
is exported from them (``mcpforge-gen schema``) and checked in CI.
"""

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from pydantic.alias_generators import to_camel

API_VERSION = "mcpforge.dev/v1"

IDENTIFIER_PATTERN = r"^[a-z][a-z0-9_]{0,63}$"
SLUG_PATTERN = r"^[a-z][a-z0-9-]{0,61}[a-z0-9]$"
ENV_NAME_PATTERN = r"^[A-Z][A-Z0-9_]{0,99}$"
SEMVER_PATTERN = r"^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$"
PROPERTY_NAME_PATTERN = r"^[a-zA-Z_][a-zA-Z0-9_]{0,63}$"

Identifier = Annotated[str, Field(pattern=IDENTIFIER_PATTERN)]
EnvName = Annotated[str, Field(pattern=ENV_NAME_PATTERN)]


class Model(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        extra="forbid",
        serialize_by_alias=True,
    )


# --------------------------------------------------------------------------------------
# JSON Schema subset used for tool inputs/outputs.
# --------------------------------------------------------------------------------------

JsonType = Literal["string", "integer", "number", "boolean", "array", "object"]
StringFormat = Literal["date", "date-time", "time", "email", "uri", "uuid"]


class SchemaNode(BaseModel):
    """A deliberately small JSON Schema (2020-12) subset.

    Every keyword accepted here is supported by every code generation target, so a valid
    manifest can never produce a server that silently ignores part of its contract.
    ``date`` and ``date-time`` are expressed as ``type: string`` with a ``format``.
    """

    model_config = ConfigDict(extra="forbid", populate_by_name=True, serialize_by_alias=True)

    type: JsonType
    title: str | None = None
    description: str | None = Field(default=None, max_length=2000)
    format: StringFormat | None = None
    enum: list[str | int | float] | None = Field(default=None, min_length=1)
    default: Any = None
    examples: list[Any] | None = None
    min_length: int | None = Field(default=None, alias="minLength", ge=0)
    max_length: int | None = Field(default=None, alias="maxLength", ge=0)
    pattern: str | None = Field(default=None, max_length=500)
    minimum: float | None = None
    maximum: float | None = None
    exclusive_minimum: float | None = Field(default=None, alias="exclusiveMinimum")
    exclusive_maximum: float | None = Field(default=None, alias="exclusiveMaximum")
    multiple_of: float | None = Field(default=None, alias="multipleOf", gt=0)
    items: SchemaNode | None = None
    min_items: int | None = Field(default=None, alias="minItems", ge=0)
    max_items: int | None = Field(default=None, alias="maxItems", ge=0)
    unique_items: bool | None = Field(default=None, alias="uniqueItems")
    properties: dict[str, SchemaNode] | None = None
    required: list[str] | None = None
    additional_properties: bool | None = Field(default=None, alias="additionalProperties")

    @property
    def has_default(self) -> bool:
        return "default" in self.model_fields_set

    def to_json_schema(self) -> dict[str, Any]:
        return self.model_dump(by_alias=True, exclude_none=True, exclude_unset=False) | (
            {"default": self.default} if self.has_default else {}
        )


def object_schema(properties: dict[str, SchemaNode] | None = None, required: list[str] | None = None) -> SchemaNode:
    return SchemaNode(type="object", properties=properties or {}, required=required or [])


# --------------------------------------------------------------------------------------
# Integrations: external systems a server talks to. Secrets are never stored here; each
# integration reads its credentials from environment variables derived from its id
# (see ``mcpforge_generator.manifest.env``).
# --------------------------------------------------------------------------------------


class IntegrationBase(Model):
    id: Identifier
    name: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=2000)


class RestAuth(Model):
    type: Literal["none", "bearer", "api_key_header", "api_key_query", "basic", "oauth2_client_credentials"] = "none"
    header_name: str | None = Field(default=None, max_length=100)
    query_param: str | None = Field(default=None, max_length=100)
    scheme: str | None = Field(default=None, max_length=40, description="Authorization scheme for bearer auth.")
    token_url: str | None = None
    scopes: list[str] = Field(default_factory=list)
    optional: bool = Field(
        default=False,
        description="Send credentials only when they are configured, so public endpoints also work without them.",
    )


class OpenApiSource(Model):
    title: str | None = None
    version: str | None = None
    source_url: str | None = None


class RestIntegration(IntegrationBase):
    type: Literal["rest"] = "rest"
    preset: Literal["generic", "openapi", "github", "gitlab", "jira", "slack", "internal"] = "generic"
    base_url: str = Field(min_length=1, max_length=2048)
    auth: RestAuth = Field(default_factory=RestAuth)
    headers: dict[str, str] = Field(default_factory=dict)
    timeout_seconds: float = Field(default=15, gt=0, le=300)
    max_retries: int = Field(default=2, ge=0, le=10)
    max_response_bytes: int = Field(default=5 * 1024 * 1024, ge=1024, le=100 * 1024 * 1024)
    allowed_hosts: list[str] = Field(default_factory=list)
    allow_private_network: bool = False
    verify_tls: bool = True
    openapi: OpenApiSource | None = None


class SqlIntegration(IntegrationBase):
    type: Literal["postgres", "mysql"]
    read_only: bool = True
    pool_min: int = Field(default=1, ge=0, le=50)
    pool_max: int = Field(default=5, ge=1, le=100)
    statement_timeout_ms: int = Field(default=15000, ge=100, le=600000)
    default_schema: str | None = Field(default=None, pattern=r"^[A-Za-z_][A-Za-z0-9_]{0,62}$")


class MongoIntegration(IntegrationBase):
    type: Literal["mongodb"] = "mongodb"
    database: str = Field(min_length=1, max_length=64)
    read_only: bool = True


class RedisIntegration(IntegrationBase):
    type: Literal["redis"] = "redis"
    key_prefix: str = Field(default="", max_length=100)
    read_only: bool = True


class FilesystemIntegration(IntegrationBase):
    type: Literal["filesystem"] = "filesystem"
    root: str = Field(default="./data", min_length=1)
    read_only: bool = True
    max_file_bytes: int = Field(default=1024 * 1024, ge=1, le=50 * 1024 * 1024)
    allowed_extensions: list[str] = Field(default_factory=list)


class LlmIntegration(IntegrationBase):
    type: Literal["llm"] = "llm"
    provider: Literal["openai", "anthropic", "gemini"]
    model: str = Field(min_length=1, max_length=120)
    base_url: str | None = None
    timeout_seconds: float = Field(default=60, gt=0, le=600)


Integration = Annotated[
    RestIntegration | SqlIntegration | MongoIntegration | RedisIntegration | FilesystemIntegration | LlmIntegration,
    Field(discriminator="type"),
]


# --------------------------------------------------------------------------------------
# Handlers: how a tool or resource produces its result.
#
# Template syntax:
#   * structured templates (paths, query, headers, body, keys, filters) use ``{param}``;
#     a value that is exactly ``"{param}"`` keeps the argument's JSON type.
#   * free-text templates (LLM prompts, MCP prompt messages) use ``{{param}}``.
# --------------------------------------------------------------------------------------


class HttpHandler(Model):
    type: Literal["http"] = "http"
    integration: Identifier
    method: Literal["GET", "POST", "PUT", "PATCH", "DELETE"] = "GET"
    path: str = Field(default="/", max_length=2048)
    query: dict[str, str] = Field(default_factory=dict)
    headers: dict[str, str] = Field(default_factory=dict)
    body: Any = None
    body_mode: Literal["json", "form"] = "json"
    response_path: str | None = Field(default=None, max_length=200)
    response_default: Any = Field(
        default=None,
        description="Returned when response_path is absent from a successful response, for APIs that omit empty "
        "lists; without it a missing path is an error.",
    )
    error_messages: dict[str, str] = Field(default_factory=dict)


class SqlHandler(Model):
    type: Literal["sql"] = "sql"
    integration: Identifier
    statement: str = Field(min_length=1, max_length=20000)
    mode: Literal["many", "one", "scalar", "execute"] = "many"
    max_rows: int = Field(default=200, ge=1, le=10000)
    require_match: bool = Field(
        default=False,
        description="execute mode: fail with 'No matching record was found.' when the statement matches no rows.",
    )


class MongoHandler(Model):
    type: Literal["mongo"] = "mongo"
    integration: Identifier
    collection: str = Field(min_length=1, max_length=120)
    operation: Literal["find", "find_one", "count", "aggregate", "insert_one", "update_one", "delete_one"] = "find"
    filter: dict[str, Any] = Field(default_factory=dict)
    projection: dict[str, Literal[0, 1]] | None = None
    sort: dict[str, Literal[1, -1]] | None = None
    limit: int | str | None = 50
    document: dict[str, Any] | None = None
    update: dict[str, Any] | None = None
    pipeline: list[dict[str, Any]] | None = None
    require_match: bool = Field(
        default=False,
        description="update_one/delete_one: fail with 'No matching record was found.' when the filter matches nothing.",
    )


class RedisHandler(Model):
    type: Literal["redis"] = "redis"
    integration: Identifier
    command: Literal[
        "get",
        "set",
        "delete",
        "exists",
        "incr",
        "expire",
        "ttl",
        "hget",
        "hset",
        "hgetall",
        "hdel",
        "lpush",
        "lrange",
        "sadd",
        "smembers",
        "scan",
    ] = "get"
    key: str = Field(default="{key}", max_length=500)
    field: str | None = None
    value: str | None = None
    ttl_seconds: int | None = Field(default=None, ge=1)
    start: int = 0
    stop: int = -1
    count: int = Field(default=100, ge=1, le=10000)


class FilesystemHandler(Model):
    type: Literal["filesystem"] = "filesystem"
    integration: Identifier
    operation: Literal["read_text", "write_text", "append_text", "list_dir", "stat", "search", "delete"] = "read_text"
    path: str = "{path}"
    content: str | None = None
    query: str | None = None
    max_results: int = Field(default=200, ge=1, le=5000)
    write_mode: Literal["upsert", "create", "replace"] = Field(
        default="upsert",
        description="write_text and append_text: upsert creates or updates the file, create fails when it "
        "already exists, replace fails when it does not.",
    )


class LlmHandler(Model):
    type: Literal["llm"] = "llm"
    integration: Identifier
    system: str | None = Field(default=None, max_length=20000)
    prompt: str = Field(min_length=1, max_length=50000)
    max_tokens: int = Field(default=1024, ge=1, le=64000)
    temperature: float = Field(default=0.2, ge=0, le=2)
    response_format: Literal["text", "json"] = "text"


class StaticHandler(Model):
    type: Literal["static"] = "static"
    value: Any = None


class CodeHandler(Model):
    type: Literal["code"] = "code"
    language: Literal["python", "typescript"]
    source: str = Field(min_length=1, max_length=200000)
    status: Literal["complete", "scaffold"] = Field(
        default="complete",
        description="'scaffold' marks code that still needs a real implementation; generated servers "
        "then report the tool as not implemented instead of pretending to work.",
    )


Handler = Annotated[
    HttpHandler
    | SqlHandler
    | MongoHandler
    | RedisHandler
    | FilesystemHandler
    | LlmHandler
    | StaticHandler
    | CodeHandler,
    Field(discriminator="type"),
]


# --------------------------------------------------------------------------------------
# Tools, resources and prompts.
# --------------------------------------------------------------------------------------


class Approval(Model):
    status: Literal["not_required", "pending", "approved", "rejected"] = "not_required"
    approved_by: str | None = None
    approved_at: str | None = None
    note: str | None = Field(default=None, max_length=2000)


class AccessPolicy(Model):
    required: bool = True
    scopes: list[Annotated[str, Field(pattern=r"^[A-Za-z0-9_.:*-]{1,100}$")]] = Field(default_factory=list)


class ToolAnnotationsSpec(Model):
    read_only_hint: bool | None = None
    destructive_hint: bool | None = None
    idempotent_hint: bool | None = None
    open_world_hint: bool | None = None


class ToolExample(Model):
    description: str | None = None
    input: dict[str, Any] = Field(default_factory=dict)


class ToolTestCase(Model):
    name: Identifier
    input: dict[str, Any] = Field(default_factory=dict)
    mock: dict[str, Any] | None = Field(
        default=None,
        description="Handler-specific canned response: http {status, body, headers}; sql {rows, rowcount}; "
        "mongo {documents, result}; redis {value}; llm {text}; filesystem {files: {path: content}} seeds the store.",
    )
    expect_error: bool = False
    expect: dict[str, Any] | None = Field(default=None, description="Subset that the structured result must contain.")


class ToolSpec(Model):
    name: Identifier
    title: str | None = Field(default=None, max_length=120)
    description: str = Field(min_length=1, max_length=4000)
    enabled: bool = True
    operation: Literal["read", "write", "destructive"] = "read"
    approval: Approval = Field(default_factory=Approval)
    input: SchemaNode = Field(default_factory=object_schema)
    output: SchemaNode | None = None
    handler: Handler
    timeout_seconds: float = Field(default=30, gt=0, le=600)
    access: AccessPolicy = Field(default_factory=AccessPolicy)
    annotations: ToolAnnotationsSpec | None = None
    depends_on: list[Identifier] = Field(default_factory=list)
    tags: list[str] = Field(default_factory=list)
    examples: list[ToolExample] = Field(default_factory=list)
    tests: list[ToolTestCase] = Field(default_factory=list)
    version: str = Field(default="1.0.0", pattern=SEMVER_PATTERN)

    @property
    def requires_approval(self) -> bool:
        return self.operation in ("write", "destructive")

    @property
    def is_approved(self) -> bool:
        return not self.requires_approval or self.approval.status == "approved"


class ResourceSpec(Model):
    uri: str = Field(min_length=3, max_length=500, pattern=r"^[a-z][a-z0-9+.-]*://\S+$")
    name: Identifier
    title: str | None = Field(default=None, max_length=120)
    description: str = Field(default="", max_length=4000)
    mime_type: str = Field(default="application/json", max_length=100)
    enabled: bool = True
    parameter_types: dict[str, Literal["string", "integer", "number", "boolean"]] = Field(
        default_factory=dict, description="Types of URI template variables; variables default to string."
    )
    handler: Handler
    access: AccessPolicy = Field(default_factory=AccessPolicy)


class PromptArgument(Model):
    name: Identifier
    description: str | None = Field(default=None, max_length=1000)
    required: bool = False
    default: str | None = Field(
        default=None, max_length=1000, description="Used when an optional argument is missing or blank."
    )


class PromptMessage(Model):
    role: Literal["user", "assistant"] = "user"
    content: str = Field(min_length=1, max_length=50000)


class PromptSpec(Model):
    name: Identifier
    title: str | None = Field(default=None, max_length=120)
    description: str = Field(default="", max_length=4000)
    enabled: bool = True
    arguments: list[PromptArgument] = Field(default_factory=list)
    messages: list[PromptMessage] = Field(min_length=1)


# --------------------------------------------------------------------------------------
# Server-wide configuration.
# --------------------------------------------------------------------------------------


class Metadata(Model):
    name: str = Field(pattern=SLUG_PATTERN, description="Slug used for package, image and service names.")
    display_name: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=4000)
    version: str = Field(default="0.1.0", pattern=SEMVER_PATTERN)
    domain: str | None = Field(default=None, max_length=120)
    tags: list[str] = Field(default_factory=list)


class HttpSettings(Model):
    host: str = Field(
        default="127.0.0.1", description="Bind address for local runs; container images set MCP_HOST=0.0.0.0."
    )
    port: int = Field(default=8000, ge=1, le=65535)
    path: str = Field(default="/mcp", pattern=r"^/[A-Za-z0-9/_-]*$")
    stateless: bool = True
    json_response: bool = False


class RuntimeSpec(Model):
    language: Literal["python", "typescript"] = "python"
    transports: list[Literal["stdio", "streamable-http", "sse"]] = Field(
        default_factory=lambda: ["stdio", "streamable-http"], min_length=1
    )
    http: HttpSettings = Field(default_factory=HttpSettings)

    @field_validator("transports")
    @classmethod
    def _unique_transports(cls, value: list[str]) -> list[str]:
        return list(dict.fromkeys(value))


class ApiKeyAuth(Model):
    header: Literal["authorization", "x-api-key"] = "authorization"


class OAuth2Auth(Model):
    issuer_url: str
    jwks_url: str
    audience: str | None = None
    algorithms: list[Literal["RS256", "RS384", "RS512", "ES256", "ES384", "PS256"]] = Field(
        default_factory=lambda: ["RS256"]
    )
    required_scopes: list[str] = Field(default_factory=list)
    resource_server_url: str | None = None


class AuthSpec(Model):
    type: Literal["none", "api_key", "oauth2"] = "none"
    api_key: ApiKeyAuth | None = None
    oauth2: OAuth2Auth | None = None
    local_scopes: list[str] = Field(
        default_factory=lambda: ["*"],
        description="Scopes granted to the local principal on stdio, where the launching user is trusted.",
    )

    @model_validator(mode="after")
    def _check_shape(self) -> AuthSpec:
        if self.type == "api_key" and self.api_key is None:
            self.api_key = ApiKeyAuth()
        if self.type == "oauth2" and self.oauth2 is None:
            raise ValueError("auth.oauth2 is required when auth.type is 'oauth2'")
        return self


class EnvVar(Model):
    name: EnvName
    description: str = Field(default="", max_length=1000)
    required: bool = False
    secret: bool = False
    default: str | None = None
    example: str | None = None


class RateLimit(Model):
    requests_per_minute: int = Field(default=120, ge=1, le=100000)
    burst: int = Field(default=30, ge=1, le=10000)


class SecuritySpec(Model):
    allowed_hosts: list[str] = Field(default_factory=list, description="Extra egress allowlist for integrations.")
    allow_private_networks: bool = False
    max_request_bytes: int = Field(default=1024 * 1024, ge=1024, le=64 * 1024 * 1024)
    rate_limit: RateLimit | None = Field(default_factory=RateLimit)
    trusted_hosts: list[str] = Field(
        default_factory=list, description="Host header allowlist (DNS rebinding protection) for HTTP transports."
    )
    cors_origins: list[str] = Field(default_factory=list)


class TelemetrySpec(Model):
    enabled: bool = Field(
        default=True,
        description="Include the optional MCPForge execution reporter. It stays dormant unless MCPFORGE_TELEMETRY_URL "
        "and MCPFORGE_API_KEY are set, and only reports call metadata (never arguments or results).",
    )


class ObservabilitySpec(Model):
    metrics: bool = True
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"
    log_format: Literal["json", "text"] = "json"
    telemetry: TelemetrySpec = Field(default_factory=TelemetrySpec)


class ResourceRequirements(Model):
    cpu_request: str = "100m"
    memory_request: str = "128Mi"
    cpu_limit: str = "500m"
    memory_limit: str = "512Mi"


class KubernetesSpec(Model):
    namespace: str = Field(default="mcp-servers", pattern=r"^[a-z0-9]([-a-z0-9]*[a-z0-9])?$")
    service_type: Literal["ClusterIP", "NodePort", "LoadBalancer"] = "ClusterIP"
    ingress_host: str | None = None
    ingress_tls_secret: str | None = None


class EnvironmentOverlay(Model):
    env: dict[str, str] = Field(default_factory=dict)
    replicas: int | None = Field(default=None, ge=1, le=100)
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] | None = None


class DeploymentSpec(Model):
    target: Literal["local", "docker", "docker-compose", "kubernetes"] = "docker"
    image_repository: str | None = Field(default=None, max_length=255)
    replicas: int = Field(default=1, ge=1, le=100)
    resources: ResourceRequirements = Field(default_factory=ResourceRequirements)
    kubernetes: KubernetesSpec = Field(default_factory=KubernetesSpec)
    environments: dict[str, EnvironmentOverlay] = Field(
        default_factory=lambda: {
            "development": EnvironmentOverlay(log_level="DEBUG"),
            "production": EnvironmentOverlay(log_level="INFO"),
        }
    )


RedisScalar = str | int | float
RedisFixture = RedisScalar | list[RedisScalar] | dict[str, RedisScalar]


class MongoIndex(Model):
    keys: dict[str, Literal[1, -1, "text"]] = Field(min_length=1, description='Field -> 1, -1 or "text".')
    unique: bool = False
    weights: dict[str, int] | None = Field(default=None, description="Text index weights per field.")


class DevFixtures(Model):
    """Local-development data so a generated project runs end-to-end with ``docker compose --profile dev``.

    Fixtures are only wired into the development compose profile; they never reach production images.
    """

    sql: dict[Identifier, str] = Field(default_factory=dict, description="Integration id -> SQL seed script.")
    mongo: dict[Identifier, dict[str, list[dict[str, Any]]]] = Field(
        default_factory=dict,
        description='Integration id -> collection -> documents in Extended JSON ({"$date": "2026-01-31T09:00:00Z"}).',
    )
    mongo_indexes: dict[Identifier, dict[str, list[MongoIndex]]] = Field(
        default_factory=dict,
        description="Integration id -> collection -> indexes, created before the documents are inserted.",
    )
    redis: dict[Identifier, dict[str, RedisFixture]] = Field(
        default_factory=dict,
        description="Integration id -> key (without the integration's key prefix) -> string, list or hash value.",
    )
    files: dict[Identifier, dict[str, str]] = Field(
        default_factory=dict, description="Integration id -> relative path -> text content."
    )


class Manifest(Model):
    api_version: Literal["mcpforge.dev/v1"] = API_VERSION
    kind: Literal["MCPServer"] = "MCPServer"
    metadata: Metadata
    runtime: RuntimeSpec = Field(default_factory=RuntimeSpec)
    auth: AuthSpec = Field(default_factory=AuthSpec)
    integrations: list[Integration] = Field(default_factory=list)
    tools: list[ToolSpec] = Field(default_factory=list)
    resources: list[ResourceSpec] = Field(default_factory=list)
    prompts: list[PromptSpec] = Field(default_factory=list)
    env: list[EnvVar] = Field(default_factory=list)
    security: SecuritySpec = Field(default_factory=SecuritySpec)
    observability: ObservabilitySpec = Field(default_factory=ObservabilitySpec)
    deployment: DeploymentSpec = Field(default_factory=DeploymentSpec)
    dev_fixtures: DevFixtures = Field(default_factory=DevFixtures)

    def integration(self, integration_id: str) -> Integration | None:
        return next((i for i in self.integrations if i.id == integration_id), None)

    def tool(self, name: str) -> ToolSpec | None:
        return next((t for t in self.tools if t.name == name), None)

    @property
    def active_tools(self) -> list[ToolSpec]:
        """Tools that are registered in the generated server: enabled and, for writes, approved."""
        return [t for t in self.tools if t.enabled and t.is_approved]

    @property
    def excluded_tools(self) -> list[ToolSpec]:
        return [t for t in self.tools if not (t.enabled and t.is_approved)]

    @property
    def active_resources(self) -> list[ResourceSpec]:
        return [r for r in self.resources if r.enabled]

    @property
    def active_prompts(self) -> list[PromptSpec]:
        return [p for p in self.prompts if p.enabled]

    @property
    def has_http(self) -> bool:
        return any(t in ("streamable-http", "sse") for t in self.runtime.transports)


SchemaNode.model_rebuild()
