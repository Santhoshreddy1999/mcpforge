# Runtime API (internal)

FastAPI service (`mcp-runtime/`, default port `8092`) that builds and supervises generated MCP
servers and hosts MCP inspector sessions. Only the backend calls it. When
`RUNTIME_INTERNAL_TOKEN` is set, every request except `/healthz` and `/metrics` must carry
`X-Internal-Token`.

Errors: `{ "detail": string, "code": string }` with `400`, `401`, `404` (`server_not_found`,
`session_not_found`), `409` (`invalid_state`), `422`, `502` (`mcp_error`, `connection_failed`),
`503` (`driver_unavailable`), `504` (`timeout`).

## Servers

```ts
type RuntimeStatus = "STOPPED" | "BUILDING" | "STARTING" | "RUNNING" | "UNHEALTHY" | "FAILED" | "STOPPING";
interface RuntimeServer {
  serverId: string; projectId: string; versionId: string; status: RuntimeStatus;
  health: "UNKNOWN" | "HEALTHY" | "UNHEALTHY"; lastHealthAt?: string; healthLatencyMs?: number;
  endpointUrl?: string;        // reachable from the developer machine (published on 127.0.0.1)
  internalUrl?: string;        // reachable from the runtime/inspector
  image?: string; containerId?: string; driver: "docker" | "process"; isolation: "container" | "process";
  startedAt?: string; stoppedAt?: string; error?: string;
  resources?: { memoryMb?: number; memoryLimitMb?: number; cpuPercent?: number };
}
interface StartRequest {
  projectId: string; versionId: string;
  artifact: string;              // base64 zip produced by the generator
  language: "python" | "typescript";
  env: Record<string, string>;   // includes secrets; held in memory only, passed to the container
  port?: number;                 // container port, default 8000
  path?: string;                 // MCP path, default /mcp
  limits?: { memoryMb?: number; cpus?: number; pids?: number };   // defaults 512 / 1.0 / 256
  network?: "egress" | "internal";                                 // default egress
  labels?: Record<string, string>;
  // Development only: for integrations that have manifest devFixtures and whose connection
  // variable is absent from `env`, start a throwaway PostgreSQL/MySQL/MongoDB/Redis container
  // seeded with the fixtures (or write fixture files into a scratch volume) and point the
  // server at it. Dev services are removed together with the server.
  devServices?: boolean;
}
interface LogLine { ts: string; stream: "stdout" | "stderr" | "system"; message: string; }
```

| Method | Path | Request | Response |
| --- | --- | --- | --- |
| GET | `/healthz` | — | `{ status: "ok", version, driver, docker: { available, version?, error? } }` |
| GET | `/metrics` | — | Prometheus text (`mcpforge_runtime_servers{status}`, `mcpforge_runtime_builds_total{result}`, `mcpforge_inspector_calls_total{method,result}`, `mcpforge_inspector_call_duration_seconds`) |
| GET | `/v1/servers` | — | `RuntimeServer[]` |
| POST | `/v1/servers/{serverId}/start` | `StartRequest` | `202 RuntimeServer` (status `BUILDING`); a running instance of the same server is replaced |
| GET | `/v1/servers/{serverId}` | — | `RuntimeServer` |
| POST | `/v1/servers/{serverId}/stop` | — | `RuntimeServer` |
| POST | `/v1/servers/{serverId}/restart` | — | `202 RuntimeServer` (reuses the last image and env) |
| DELETE | `/v1/servers/{serverId}` | — | `204` (stops, removes container and image) |
| GET | `/v1/servers/{serverId}/logs` | query `tail=200` (max 2000) | `{ lines: LogLine[] }` (build and container logs, redacted) |

`serverId` must match `^[a-zA-Z0-9-]{1,64}$`. Container names are `mcpforge-<serverId>`.

Isolation applied by the Docker driver: non-root user, read-only root filesystem, `tmpfs` for
`/tmp`, `cap_drop=ALL`, `no-new-privileges`, memory/CPU/PID limits, dedicated network
(`RUNTIME_SANDBOX_NETWORK`, default `mcpforge-sandbox`), port published on `127.0.0.1` only, and
`MCP_TRUSTED_HOSTS` set so the server rejects unexpected Host headers.

## Inspector

```ts
interface SessionTarget { serverId?: string; url?: string; transport?: "streamable-http" | "sse"; headers?: Record<string, string>; }
interface InspectorSession { sessionId: string; target: { kind: "managed" | "remote"; serverId?: string; url: string; transport: string }; serverInfo: { name: string; version: string; title?: string }; protocolVersion: string; capabilities: object; instructions?: string; createdAt: string; }
```

| Method | Path | Request | Response |
| --- | --- | --- | --- |
| POST | `/v1/inspector/sessions` | `{ target: SessionTarget, allowPrivateNetworks?: boolean }` | `201 InspectorSession` |
| GET | `/v1/inspector/sessions/{sid}` | — | `InspectorSession` |
| GET | `/v1/inspector/sessions/{sid}/catalog` | — | `Catalog` |
| POST | `/v1/inspector/sessions/{sid}/call-tool` | `{ name, arguments, timeoutSeconds? = 60 }` | `ExecutionResult` |
| POST | `/v1/inspector/sessions/{sid}/read-resource` | `{ uri }` | `ExecutionResult` |
| POST | `/v1/inspector/sessions/{sid}/get-prompt` | `{ name, arguments }` | `ExecutionResult` |
| POST | `/v1/inspector/sessions/{sid}/ping` | — | `{ ok, durationMs }` |
| GET | `/v1/inspector/sessions/{sid}/trace` | query `after?` | `{ events: TraceEvent[] }` (last 500 events) |
| DELETE | `/v1/inspector/sessions/{sid}` | — | `204` |

`Catalog`, `ExecutionResult` and `TraceEvent` are defined in [management-api.md](management-api.md).
Trace payloads have header values, `authorization`, `token`, `password`, `secret`, `api_key` and
similar fields replaced by `"[REDACTED]"`, and strings longer than 4 KiB truncated. Sessions idle
for 30 minutes are closed.
