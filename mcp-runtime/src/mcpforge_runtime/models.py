"""Pydantic models matching the runtime-api.md spec."""

from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator

RuntimeStatus = Literal["STOPPED", "BUILDING", "STARTING", "RUNNING", "UNHEALTHY", "FAILED", "STOPPING"]
HealthStatus = Literal["UNKNOWN", "HEALTHY", "UNHEALTHY"]
DriverType = Literal["docker", "process"]
IsolationType = Literal["container", "process"]

SERVER_ID_RE = re.compile(r"^[a-zA-Z0-9-]{1,64}$")


class ResourceUsage(BaseModel):
    memoryMb: float | None = None
    memoryLimitMb: float | None = None
    cpuPercent: float | None = None


class RuntimeServer(BaseModel):
    serverId: str
    projectId: str
    versionId: str
    status: RuntimeStatus
    health: HealthStatus = "UNKNOWN"
    lastHealthAt: str | None = None
    healthLatencyMs: float | None = None
    endpointUrl: str | None = None
    internalUrl: str | None = None
    image: str | None = None
    containerId: str | None = None
    driver: DriverType
    isolation: IsolationType
    startedAt: str | None = None
    stoppedAt: str | None = None
    error: str | None = None
    resources: ResourceUsage | None = None


class Limits(BaseModel):
    memoryMb: int | None = None
    cpus: float | None = None
    pids: int | None = None


class StartRequest(BaseModel):
    projectId: str
    versionId: str
    artifact: str = Field(..., description="base64 zip")
    language: Literal["python", "typescript"]
    env: dict[str, str] = Field(default_factory=dict)
    port: int = 8000
    path: str = "/mcp"
    limits: Limits | None = None
    network: Literal["egress", "internal"] = "egress"
    labels: dict[str, str] | None = None
    devServices: bool | None = None

    @field_validator("artifact")
    @classmethod
    def _artifact_non_empty(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("artifact must not be empty")
        return v


class SessionTarget(BaseModel):
    serverId: str | None = None
    url: str | None = None
    transport: Literal["streamable-http", "sse"] | None = None
    headers: dict[str, str] | None = None


class CreateSessionRequest(BaseModel):
    target: SessionTarget
    allowPrivateNetworks: bool | None = None


class CallToolRequest(BaseModel):
    name: str
    arguments: dict[str, Any] = Field(default_factory=dict)
    timeoutSeconds: int = 60


class ReadResourceRequest(BaseModel):
    uri: str


class GetPromptRequest(BaseModel):
    name: str
    arguments: dict[str, Any] = Field(default_factory=dict)
