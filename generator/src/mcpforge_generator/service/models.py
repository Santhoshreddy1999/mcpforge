"""Request bodies. Field names follow the management API (camelCase); unknown fields are ignored."""

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from ..manifest.models import IDENTIFIER_PATTERN

MIB = 1024 * 1024
URL_PATTERN = r"^https?://[^\s]+$"
# Paths are only printed into client configs, never opened; control characters and newlines are refused.
PATH_PATTERN = r"^(?:/|[A-Za-z]:[\\/]|~/)[^\x00-\x1f\x7f]{0,400}$"
SERVER_NAME_PATTERN = r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$"

ManifestInput = dict[str, Any] | Annotated[str, Field(max_length=8 * MIB)]


class Body(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="ignore")


class ManifestRequest(Body):
    manifest: ManifestInput


class GenerateOptionsBody(Body):
    include_tests: bool = Field(True, alias="includeTests")
    include_deploy: bool = Field(True, alias="includeDeploy")
    include_ci: bool = Field(True, alias="includeCi")
    install_dir: str | None = Field(None, alias="installDir", pattern=PATH_PATTERN)
    public_url: str | None = Field(None, alias="publicUrl", max_length=2000, pattern=URL_PATTERN)
    image_ref: str | None = Field(None, alias="imageRef", max_length=300)


class GenerateRequest(ManifestRequest):
    options: GenerateOptionsBody | None = None


class Connection(Body):
    transport: Literal["streamable-http", "stdio"]
    url: str | None = Field(None, max_length=2000, pattern=URL_PATTERN)
    project_dir: str | None = Field(None, alias="projectDir", pattern=PATH_PATTERN)
    server_name: str | None = Field(None, alias="serverName", pattern=SERVER_NAME_PATTERN)


class ClientConfigRequest(ManifestRequest):
    connection: Connection


class DeploymentBundleRequest(ManifestRequest):
    target: Literal["local", "docker", "docker-compose", "kubernetes"]
    image_ref: str | None = Field(None, alias="imageRef", max_length=300)
    replicas: int | None = Field(None, ge=1, le=50)
    namespace: str | None = Field(None, pattern=r"^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$")
    environment: str | None = Field(None, pattern=r"^[a-z][a-z0-9-]{0,31}$")


class OpenApiImportRequest(Body):
    spec: str | None = Field(None, max_length=6 * MIB)
    url: str | None = Field(None, max_length=2000, pattern=URL_PATTERN)
    integration_key: str = Field("api", alias="integrationKey", pattern=IDENTIFIER_PATTERN)
    base_url: str | None = Field(None, alias="baseUrl", max_length=2000, pattern=URL_PATTERN)
    max_tools: int = Field(50, alias="maxTools", ge=1, le=200)
    existing_tool_names: list[Annotated[str, Field(max_length=64)]] = Field(
        default_factory=list, alias="existingToolNames", max_length=1000
    )
    allow_private_networks: bool = Field(False, alias="allowPrivateNetworks")


class IntrospectRequest(Body):
    engine: Literal["postgres", "mysql", "mongodb"]
    dsn: str = Field(min_length=1, max_length=4096)
    integration_key: str = Field(alias="integrationKey", pattern=IDENTIFIER_PATTERN)
    db_schema: str | None = Field(None, alias="schema", pattern=r"^[A-Za-z_][A-Za-z0-9_$]{0,62}$")
    database: str | None = Field(None, pattern=r"^[A-Za-z0-9_$.-]{1,64}$")
    include_writes: bool = Field(False, alias="includeWrites")
    allow_private_networks: bool = Field(False, alias="allowPrivateNetworks")


class IntegrationTestRequest(Body):
    integration: dict[str, Any]
    env: dict[Annotated[str, Field(max_length=128)], Annotated[str, Field(max_length=8192)]] = Field(
        default_factory=dict, max_length=64
    )
    allow_private_networks: bool = Field(False, alias="allowPrivateNetworks")


class SpecRequest(Body):
    description: str = Field(max_length=50_000)
    language: str = Field("python", max_length=32)
    provider: str | None = Field(None, max_length=32)
    model: str | None = Field(None, max_length=100)
    manifest: dict[str, Any] | None = None


class AssistRequest(Body):
    task: str = Field(max_length=64)
    messages: list[Any] = Field(max_length=200)
    manifest: dict[str, Any] | None = None
    tool_name: str | None = Field(None, alias="toolName", max_length=64)
    context: dict[str, Any] | None = None
    provider: str | None = Field(None, max_length=32)
    model: str | None = Field(None, max_length=100)
