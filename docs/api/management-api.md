# Management API (`/api/v1`)

The public REST API of the MCPForge backend. The frontend uses it exclusively. The running backend
also publishes an OpenAPI document at `/v3/api-docs` and Swagger UI at `/swagger-ui.html`
(disabled when `MCPFORGE_API_DOCS_ENABLED=false`).

## Conventions

* JSON bodies use camelCase. IDs are UUID strings. Timestamps are ISO-8601 UTC (`Instant`).
* Manifest fragments (`ToolSpec`, `ResourceSpec`, `PromptSpec`, `IntegrationSpec`, `Manifest`) are
  exactly the objects defined by `shared/schemas/mcpforge-manifest.schema.json`.
* Authentication: `Authorization: Bearer <access JWT>` or a project/organization API key
  (`Authorization: Bearer mcpf_<prefix>_<secret>` or `X-API-Key`). Public endpoints:
  `POST /auth/register|login|refresh`, `GET /system/health`.
* Pagination: `?page=0&size=20&sort=updatedAt,desc` returns `Page<T>`.
* Errors use RFC 9457 `application/problem+json`.
* Request bodies are limited to 2 MiB (`MCPFORGE_MAX_REQUEST_BYTES`); manifests to 1 MiB.
* Rate limits (per user or API key, Redis-backed): 600 requests/min general, 10/min for
  `/auth/login` and `/auth/register` per IP, 30/min for `/ai/*`. Exceeding returns `429` with
  `Retry-After`.
* Every mutating endpoint writes an audit record.

```ts
type UUID = string;
type Instant = string;

interface Page<T> { items: T[]; page: number; size: number; totalItems: number; totalPages: number; }

interface Problem {
  type: string;            // e.g. "https://mcpforge.dev/problems/validation"
  title: string;
  status: number;
  detail?: string;
  instance?: string;
  code: string;            // stable machine code, e.g. "validation_failed", "approval_required"
  errors?: { field: string; message: string }[];
  lint?: LintReport;       // present when a manifest fails linting
}

interface LintIssue { severity: "error" | "warning" | "info"; code: string; path: string; message: string; hint?: string | null; }
interface LintReport { ok: boolean; errors: number; warnings: number; issues: LintIssue[]; }

interface UserRef { id: UUID; displayName: string; email?: string; }
```

Status codes: `400` malformed, `401` unauthenticated, `403` forbidden (insufficient role or API key
scope), `404` not found or not visible, `409` conflict (duplicate name, stale `expectedVersion`,
invalid state transition), `422` semantic validation failure (lint errors, approval missing),
`429` rate limited, `502`/`503` generator or runtime unavailable.

## Roles

Organization roles: `OWNER` > `ADMIN` > `DEVELOPER` > `VIEWER`.
Project roles: `ADMIN` > `EDITOR` > `OPERATOR` > `VIEWER`.

The effective project role is: `ADMIN` for organization owners and admins; otherwise the explicit
`project_permissions` grant if one exists; otherwise `EDITOR` for organization developers and
`VIEWER` for organization viewers.

| Capability | VIEWER | OPERATOR | EDITOR | ADMIN |
| --- | :-: | :-: | :-: | :-: |
| Read project, tools, versions, logs, monitoring | ✓ | ✓ | ✓ | ✓ |
| Start/stop sandbox servers, use playground | | ✓ | ✓ | ✓ |
| Deploy an **approved** version | | ✓ | ✓ | ✓ |
| Edit tools/resources/prompts/integrations/settings, import, generate versions, write credentials | | | ✓ | ✓ |
| Approve/reject write tools and versions, manage permissions and API keys, delete project | | | | ✓ |

Approvals (`/approve`, `/reject`) require an interactive user session; API keys can never approve.

API key scopes: `projects:read`, `projects:write`, `servers:operate`, `ingest`, `*`. A key bound to
a project can only access that project.

## Auth

```ts
interface User { id: UUID; email: string; displayName: string; createdAt: Instant; lastLoginAt?: Instant; }
type OrgRole = "OWNER" | "ADMIN" | "DEVELOPER" | "VIEWER";
interface Membership { organizationId: UUID; organizationName: string; organizationSlug: string; role: OrgRole; }
interface AuthResponse {
  accessToken: string; refreshToken: string; tokenType: "Bearer"; expiresIn: number; // seconds
  user: User; memberships: Membership[];
}
```

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| POST | `/auth/register` | `{ email, password, displayName, organizationName? }` | `201 AuthResponse` — creates the user and an organization they own. Disabled when `MCPFORGE_REGISTRATION_ENABLED=false`. Password ≥ 12 chars. |
| POST | `/auth/login` | `{ email, password }` | `AuthResponse`. 5 failed attempts lock the account for 15 minutes. |
| POST | `/auth/refresh` | `{ refreshToken }` | `AuthResponse`. Rotates the refresh token; reuse of a rotated token revokes the whole token family. |
| POST | `/auth/logout` | `{ refreshToken }` | `204` |
| GET | `/auth/me` | — | `{ user: User, memberships: Membership[] }` |

Access tokens are HS256 JWTs (`iss=mcpforge`, `sub=userId`, 15 minute lifetime). Refresh tokens
are opaque 256-bit random strings stored as SHA-256 hashes (14 day lifetime).

## Users and organizations

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| PATCH | `/users/me` | `{ displayName }` | `User` |
| POST | `/users/me/password` | `{ currentPassword, newPassword }` | `204`; revokes all refresh tokens |
| GET | `/organizations` | — | `Organization[]` |
| GET | `/organizations/{orgId}` | — | `Organization` |
| PATCH | `/organizations/{orgId}` | `{ name }` (ADMIN) | `Organization` |
| GET | `/organizations/{orgId}/members` | — | `Member[]` |
| POST | `/organizations/{orgId}/members` | `{ email, role }` (ADMIN; user must exist) | `201 Member` |
| PATCH | `/organizations/{orgId}/members/{userId}` | `{ role }` (ADMIN; only OWNER can grant OWNER; last OWNER cannot be demoted) | `Member` |
| DELETE | `/organizations/{orgId}/members/{userId}` | (ADMIN) | `204` |

```ts
interface Organization { id: UUID; name: string; slug: string; plan: "FREE" | "TEAM" | "ENTERPRISE"; memberCount: number; myRole: OrgRole; createdAt: Instant; }
interface Member { userId: UUID; email: string; displayName: string; role: OrgRole; joinedAt: Instant; }
```

## Dashboard

`GET /dashboard?organizationId=` (defaults to all organizations the caller belongs to)

```ts
interface DashboardResponse {
  totals: {
    projects: number; servers: number; runningServers: number; stoppedServers: number;
    healthyServers: number; unhealthyServers: number; tools: number; enabledTools: number;
    executions24h: number; failedExecutions24h: number; errorRate24h: number; // 0..1
    avgDurationMs24h: number; activeDeployments: number; pendingApprovals: number;
  };
  executionSeries: SeriesPoint[];     // last 24h, hourly
  recentActivity: AuditEvent[];       // last 15
  recentDeployments: Deployment[];    // last 5
  projects: ProjectSummary[];         // 6 most recently updated
}
interface SeriesPoint { bucket: Instant; executions: number; errors: number; avgDurationMs: number; }
```

## Projects

```ts
type Language = "python" | "typescript";
type ProjectStatus = "DRAFT" | "ACTIVE" | "ARCHIVED";
type ProjectRole = "ADMIN" | "EDITOR" | "OPERATOR" | "VIEWER";
type ServerStatus = "STOPPED" | "BUILDING" | "STARTING" | "RUNNING" | "UNHEALTHY" | "FAILED" | "STOPPING";

interface ProjectSummary {
  id: UUID; organizationId: UUID; name: string; slug: string; description: string; domain?: string;
  language: Language; status: ProjectStatus; templateId?: string;
  toolCount: number; enabledToolCount: number; pendingApprovalCount: number;
  resourceCount: number; promptCount: number; integrationCount: number;
  serverStatus: ServerStatus | null;   // development server, null if never started
  latestVersion?: { id: UUID; versionNumber: number; semver: string; status: VersionStatus; createdAt: Instant };
  myRole: ProjectRole; createdAt: Instant; updatedAt: Instant;
}

// Manifest sections stored on the project. Keys and shapes are identical to the manifest.
interface ProjectSettings {
  metadata: { version: string; tags: string[] };
  runtime: object; auth: object; env: object[]; security: object; observability: object;
  deployment: object; devFixtures: object;
}

interface ProjectDetail extends ProjectSummary { settings: ProjectSettings; version: number; } // version = optimistic lock
```

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| GET | `/projects` | query: `organizationId?, q?, status?, language?, page, size, sort` (sort fields: `name`, `updatedAt`, `createdAt`) | `Page<ProjectSummary>` |
| POST | `/projects` | `CreateProject` | `201 ProjectDetail` |
| GET | `/projects/{id}` | — | `ProjectDetail` |
| PATCH | `/projects/{id}` | `{ name?, description?, domain?, status?, language? }` | `ProjectDetail` |
| PUT | `/projects/{id}/settings` | `{ settings: ProjectSettings, expectedVersion?: number }` | `ProjectDetail` |
| DELETE | `/projects/{id}` | (ADMIN) | `204` (stops running servers first) |
| POST | `/projects/{id}/clone` | `{ name }` | `201 ProjectDetail` (copies tools, resources, prompts, integrations, settings; not credentials, keys or versions; write-tool approvals reset to pending) |
| GET | `/projects/{id}/export` | query: `format=json\|yaml` | manifest file download |
| POST | `/projects/import` | `{ manifest: Manifest \| string, organizationId?, name? }` | `201 ProjectDetail` (approvals reset to pending) |
| GET | `/projects/{id}/manifest` | — | `{ manifest: Manifest, version: number }` |
| PUT | `/projects/{id}/manifest` | `{ manifest: Manifest, expectedVersion?: number }` | `ProjectDetail` — replaces tools/resources/prompts/integrations/settings in one transaction |
| POST | `/projects/{id}/validate` | `{ manifest?: Manifest }` (defaults to stored) | `ValidationResult` |
| GET | `/projects/{id}/env-requirements` | query: `environment?` | `EnvRequirement[]` |

```ts
interface CreateProject {
  name: string; description?: string; domain?: string; language?: Language; // default python
  organizationId?: UUID;          // default: caller's first organization
  templateId?: string;            // start from a template
  manifest?: Manifest;            // or from a manifest (e.g. accepted AI draft)
  wizard?: {                      // optional answers from the creation wizard
    databaseType?: "none" | "postgres" | "mysql" | "mongodb" | "redis";
    apiIntegration?: string;      // free text, used to pre-create a REST integration
    authMethod?: "none" | "api_key" | "oauth2";
    deploymentPreference?: "local" | "docker" | "docker-compose" | "kubernetes";
    transports?: ("stdio" | "streamable-http" | "sse")[];
  };
}
interface ValidationResult { valid: boolean; lint: LintReport; schemaErrors: { path: string; message: string }[]; }
interface EnvRequirement {
  name: string; description: string; required: boolean; secret: boolean;
  default?: string | null; example?: string | null; source: string;
  satisfiedBy: "credential" | "environment" | "default" | null; credentialId?: UUID;
}
```

Write tools in imported manifests, templates and AI drafts always start as `pending`, regardless of
what the source says.

## Tools

```ts
type Operation = "read" | "write" | "destructive";
type ApprovalStatus = "not_required" | "pending" | "approved" | "rejected";

interface Tool {
  id: UUID; projectId: UUID; name: string; title?: string; description: string;
  enabled: boolean; operation: Operation;
  approval: { status: ApprovalStatus; approvedBy?: UserRef; approvedAt?: Instant; note?: string };
  registered: boolean;             // enabled && (operation == read || approved): included in generated servers
  handlerType: "http" | "sql" | "mongo" | "redis" | "filesystem" | "llm" | "static" | "code";
  integrationKey?: string;
  spec: ToolSpec;                  // full manifest object; spec.approval mirrors `approval`
  version: string; revision: number; position: number;
  createdAt: Instant; updatedAt: Instant;
}
interface ToolRevision { revision: number; spec: ToolSpec; changeNote?: string; createdBy?: UserRef; createdAt: Instant; }
```

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| GET | `/projects/{id}/tools` | query: `q?, enabled?, operation?` | `Tool[]` ordered by position |
| POST | `/projects/{id}/tools` | `ToolSpec` | `201 Tool` |
| POST | `/projects/{id}/tools/bulk` | `{ tools: ToolSpec[] }` | `201 Tool[]` (all-or-nothing) |
| GET | `/projects/{id}/tools/{toolId}` | — | `Tool` |
| PUT | `/projects/{id}/tools/{toolId}` | `ToolSpec & { changeNote?: string }` | `Tool` (new revision) |
| PATCH | `/projects/{id}/tools/{toolId}` | `{ enabled?: boolean, position?: number }` | `Tool` |
| POST | `/projects/{id}/tools/{toolId}/duplicate` | `{ name? }` | `201 Tool` (approval reset) |
| POST | `/projects/{id}/tools/{toolId}/approve` | `{ note? }` (ADMIN, user session) | `Tool` |
| POST | `/projects/{id}/tools/{toolId}/reject` | `{ note? }` (ADMIN, user session) | `Tool` |
| DELETE | `/projects/{id}/tools/{toolId}` | — | `204` (`409` if other tools depend on it) |
| GET | `/projects/{id}/tools/{toolId}/revisions` | — | `ToolRevision[]` newest first |
| POST | `/projects/{id}/tools/{toolId}/test` | `{ arguments: object, environment?: string }` | `ExecutionResult` — runs against the running server of that environment (`409 server_not_running` otherwise) |

Rules enforced by the backend:

* `approval` in request bodies is ignored; it changes only through approve/reject.
* Creating a `write`/`destructive` tool sets approval `pending`.
* Updating an approved write tool resets approval to `pending` when `operation`, `input`, `handler`
  or `access` change.
* Tool names are unique per project; renames are allowed and recorded in revisions.

## Resources and prompts

```ts
interface Resource { id: UUID; projectId: UUID; name: string; uri: string; title?: string; description: string; mimeType: string; enabled: boolean; spec: ResourceSpec; position: number; createdAt: Instant; updatedAt: Instant; }
interface Prompt { id: UUID; projectId: UUID; name: string; title?: string; description: string; enabled: boolean; spec: PromptSpec; position: number; createdAt: Instant; updatedAt: Instant; }
```

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| GET / POST | `/projects/{id}/resources` | `ResourceSpec` | `Resource[]` / `201 Resource` |
| GET / PUT / PATCH / DELETE | `/projects/{id}/resources/{resourceId}` | `ResourceSpec` / `{ enabled }` | `Resource` / `204` |
| GET / POST | `/projects/{id}/prompts` | `PromptSpec` | `Prompt[]` / `201 Prompt` |
| GET / PUT / PATCH / DELETE | `/projects/{id}/prompts/{promptId}` | `PromptSpec` / `{ enabled }` | `Prompt` / `204` |

## Integrations

```ts
interface Integration {
  id: UUID; projectId: UUID; key: string; type: "rest" | "postgres" | "mysql" | "mongodb" | "redis" | "filesystem" | "llm";
  name: string; description?: string; readOnly: boolean;
  config: IntegrationSpec;                       // manifest integration object (no secrets)
  status: "UNVERIFIED" | "OK" | "ERROR"; statusMessage?: string; lastTestedAt?: Instant;
  schemaSnapshot?: DbSnapshot; introspectedAt?: Instant;
  usedBy: { tools: string[]; resources: string[] };
  requiredEnv: EnvRequirement[];                 // credentials this integration reads
  createdAt: Instant; updatedAt: Instant;
}
interface DbSnapshot {
  engine: string; database?: string;
  tables: { schema?: string; name: string; kind: "table" | "view" | "collection"; rowEstimate?: number;
            columns: { name: string; type: string; nullable: boolean; default?: string; primaryKey: boolean }[];
            foreignKeys: { columns: string[]; refTable: string; refColumns: string[] }[] }[];
}
interface ConnectionTestResult { ok: boolean; latencyMs: number; message: string; details?: object; }
interface ImportPreview { integration?: IntegrationSpec; tools: ToolSpec[]; resources: ResourceSpec[]; warnings: string[]; info?: object; }
```

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| GET / POST | `/projects/{id}/integrations` | `IntegrationSpec` | `Integration[]` / `201 Integration` |
| GET / PUT / DELETE | `/projects/{id}/integrations/{integrationId}` | `IntegrationSpec` | `Integration` / `204` (`409` while used) |
| POST | `/projects/{id}/integrations/{integrationId}/test` | `{ environment? }` | `ConnectionTestResult` |
| POST | `/projects/{id}/integrations/{integrationId}/introspect` | `{ environment?, schema? }` | `ImportPreview & { snapshot: DbSnapshot }` — read-only session; stores the snapshot |
| POST | `/projects/{id}/import/openapi` | `{ url?: string, spec?: string, integrationKey?: string, baseUrl?: string, maxTools?: number }` | `ImportPreview` (nothing saved) |
| POST | `/projects/{id}/import/apply` | `{ integration?: IntegrationSpec, tools?: ToolSpec[], resources?: ResourceSpec[] }` | `{ integration?: Integration, tools: Tool[], resources: Resource[] }` |

Turning `readOnly` off on a database integration requires ADMIN and is audited as
`integration.write_enabled`. OpenAPI URLs and integration tests are subject to the SSRF guard
(no private, loopback or link-local destinations unless `MCPFORGE_ALLOW_PRIVATE_NETWORKS=true`).

## Credentials and environments

Credential values are write-only: encrypted with AES-256-GCM under `MCPFORGE_ENCRYPTION_KEY` and
never returned. Only a fingerprint (first 8 hex of SHA-256) and the last 4 characters are shown.

```ts
interface Credential {
  id: UUID; projectId?: UUID; environment?: string; name: string; envVar: string;
  provider: "ENCRYPTED" | "EXTERNAL"; externalRef?: string; fingerprint?: string; last4?: string;
  createdAt: Instant; updatedAt: Instant; rotatedAt?: Instant;
}
interface ProjectEnvironment { id: UUID; name: string; variables: Record<string, string>; updatedAt: Instant; }
```

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| GET | `/projects/{id}/credentials` | — | `Credential[]` |
| POST | `/projects/{id}/credentials` | `{ name, envVar, value?, externalRef?, environment? }` (exactly one of value/externalRef) | `201 Credential` |
| PUT | `/projects/{id}/credentials/{credentialId}` | `{ value?, externalRef?, name? }` | `Credential` (rotation) |
| DELETE | `/projects/{id}/credentials/{credentialId}` | — | `204` |
| GET | `/projects/{id}/environments` | — | `ProjectEnvironment[]` |
| PUT | `/projects/{id}/environments/{name}` | `{ variables: Record<string,string> }` — rejects variables declared secret | `ProjectEnvironment` |
| DELETE | `/projects/{id}/environments/{name}` | — | `204` |

## Versions (generated code)

```ts
type VersionStatus = "GENERATED" | "APPROVED" | "REJECTED" | "SUPERSEDED";
interface FileEntry { path: string; size: number; language?: string; }
interface ServerVersion {
  id: UUID; projectId: UUID; versionNumber: number; semver: string; language: Language;
  manifestHash: string; status: VersionStatus; toolCount: number; fileCount: number; artifactSize: number;
  excludedTools: { name: string; reason: string }[];
  lintSummary: { errors: number; warnings: number };
  changelog?: string; createdBy?: UserRef; createdAt: Instant;
  approvedBy?: UserRef; approvedAt?: Instant; approvalNote?: string;
}
interface ServerVersionDetail extends ServerVersion { manifest: Manifest; lint: LintReport; files: FileEntry[]; }
interface GeneratedFile { path: string; content: string; size: number; language?: string; }
interface PreviewResult { files: GeneratedFile[]; lint: LintReport; summary: GenerationSummary; }
interface GenerationSummary { language: Language; toolCount: number; resourceCount: number; promptCount: number; excludedTools: { name: string; reason: string }[]; fileCount: number; totalBytes: number; manifestHash: string; }
```

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| POST | `/projects/{id}/preview` | `{ manifest?: Manifest }` | `PreviewResult` (nothing stored) |
| POST | `/projects/{id}/generate` | `{ changelog?, semver? }` | `201 ServerVersion`; `422` with `lint` when errors exist |
| GET | `/projects/{id}/versions` | — | `ServerVersion[]` newest first |
| GET | `/projects/{id}/versions/{versionId}` | — | `ServerVersionDetail` |
| GET | `/projects/{id}/versions/{versionId}/files/content` | query: `path` | `GeneratedFile` |
| GET | `/projects/{id}/versions/{versionId}/download` | — | `application/zip` |
| POST | `/projects/{id}/versions/{versionId}/approve` | `{ note? }` (ADMIN, user session) | `ServerVersion` |
| POST | `/projects/{id}/versions/{versionId}/reject` | `{ note? }` (ADMIN, user session) | `ServerVersion` |
| GET | `/projects/{id}/versions/{a}/diff/{b}` | — | `{ files: { path: string; change: "added" \| "removed" \| "modified"; diff?: string }[] }` (unified diff) |

## Servers (sandbox runtime)

```ts
interface McpServer {
  id: UUID; projectId: UUID; environment: string; name: string; status: ServerStatus;
  health: "UNKNOWN" | "HEALTHY" | "UNHEALTHY"; transport: string;
  currentVersion?: { id: UUID; versionNumber: number; semver: string; status: VersionStatus };
  endpointUrl?: string;            // URL clients on the developer machine can use, e.g. http://127.0.0.1:41234/mcp
  startedAt?: Instant; stoppedAt?: Instant; lastHealthAt?: Instant; lastError?: string; uptimeSeconds?: number;
  isolation: "container" | "process";
}
interface LogLine { ts: Instant; stream: "stdout" | "stderr" | "system"; message: string; }
```

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| GET | `/projects/{id}/servers` | — | `McpServer[]` |
| POST | `/projects/{id}/servers/start` | `{ environment?: string = "development", versionId?: UUID }` (default latest version) | `202 McpServer` — `422 missing_credentials` lists unmet required env |
| GET | `/projects/{id}/servers/{serverId}` | — | `McpServer` (refreshed from runtime) |
| POST | `/projects/{id}/servers/{serverId}/stop` | — | `McpServer` |
| POST | `/projects/{id}/servers/{serverId}/restart` | — | `202 McpServer` |
| GET | `/projects/{id}/servers/{serverId}/logs` | query: `tail=200` (max 2000) | `{ lines: LogLine[] }` (redacted) |
| GET | `/projects/{id}/client-configs` | query: `serverId?`, `mode=remote\|local` | `ClientConfig[]` |

Sandbox runs are permitted for unapproved versions (the UI shows a warning); deployments are not.

```ts
interface ClientConfig {
  client: "cursor" | "claude-desktop" | "claude-code" | "vscode" | "windsurf" | "codex" | "generic";
  title: string; format: "json" | "toml" | "shell"; fileName?: string; content: string; instructions: string[];
}
```

## Playground

```ts
interface PlaygroundSession {
  sessionId: string; target: { kind: "managed" | "remote"; serverId?: UUID; url: string; transport: string };
  serverInfo: { name: string; version: string; title?: string }; protocolVersion: string;
  capabilities: object; instructions?: string; createdAt: Instant;
}
interface Catalog { tools: McpTool[]; resources: McpResource[]; resourceTemplates: McpResourceTemplate[]; prompts: McpPrompt[]; }
interface McpTool { name: string; title?: string; description?: string; inputSchema: object; outputSchema?: object; annotations?: object; }
interface McpResource { uri: string; name: string; title?: string; description?: string; mimeType?: string; }
interface McpResourceTemplate { uriTemplate: string; name: string; title?: string; description?: string; mimeType?: string; }
interface McpPrompt { name: string; title?: string; description?: string; arguments?: { name: string; description?: string; required?: boolean }[]; }
interface ExecutionResult {
  ok: boolean; isError: boolean; durationMs: number;
  content: object[];               // MCP content blocks
  structuredContent?: unknown; result?: unknown;   // result: raw MCP result for resources/prompts
  error?: { code: string; message: string };
}
interface TraceEvent {
  seq: number; ts: Instant; direction: "outgoing" | "incoming"; kind: "request" | "response" | "notification" | "error";
  method?: string; id?: string | number; payload: unknown; durationMs?: number;
}
```

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| POST | `/playground/sessions` | `{ projectId?, serverId? }` or `{ url, transport?: "streamable-http" \| "sse", headers?: Record<string,string> }` | `201 PlaygroundSession` |
| GET | `/playground/sessions/{sid}/catalog` | — | `Catalog` |
| POST | `/playground/sessions/{sid}/tools/call` | `{ name, arguments }` | `ExecutionResult` |
| POST | `/playground/sessions/{sid}/resources/read` | `{ uri }` | `ExecutionResult` |
| POST | `/playground/sessions/{sid}/prompts/get` | `{ name, arguments }` | `ExecutionResult` |
| POST | `/playground/sessions/{sid}/ping` | — | `{ ok: boolean, durationMs: number }` |
| GET | `/playground/sessions/{sid}/trace` | query: `after?: number` | `{ events: TraceEvent[] }` |
| DELETE | `/playground/sessions/{sid}` | — | `204` |

Remote targets require OPERATOR on some project in the caller's organization and pass the SSRF
guard. Header values and secret-looking fields are redacted in traces and logs. Sessions expire
after 30 minutes idle.

## Deployments

```ts
type DeploymentTarget = "local" | "docker" | "docker-compose" | "kubernetes";
type DeploymentStatus = "PENDING" | "BUILDING" | "DEPLOYING" | "RUNNING" | "ARTIFACTS_READY" | "FAILED" | "STOPPED" | "SUPERSEDED";
interface Deployment {
  id: UUID; projectId: UUID; projectName?: string; serverId?: UUID;
  version: { id: UUID; versionNumber: number; semver: string };
  target: DeploymentTarget; environment: string; status: DeploymentStatus;
  imageRef?: string; endpointUrl?: string;
  config: { replicas?: number; namespace?: string; imageRepository?: string };
  error?: string; requestedBy?: UserRef; startedAt?: Instant; finishedAt?: Instant; createdAt: Instant;
}
interface DeploymentDetail extends Deployment { log: string; artifacts: FileEntry[]; }
```

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| GET | `/projects/{id}/deployments` | — | `Deployment[]` |
| GET | `/deployments` | query: `organizationId?, status?, page, size` | `Page<Deployment>` |
| POST | `/projects/{id}/deployments` | `{ versionId, target, environment, replicas?, namespace?, imageRepository? }` | `202 Deployment`; `422 approval_required` unless the version is `APPROVED` |
| GET | `/projects/{id}/deployments/{deploymentId}` | — | `DeploymentDetail` |
| POST | `/projects/{id}/deployments/{deploymentId}/stop` | — | `Deployment` |
| GET | `/projects/{id}/deployments/{deploymentId}/artifacts` | — | `application/zip` (Dockerfile, compose, Kubernetes manifests, secret templates without values) |

`docker` deployments are executed by the runtime (managed container). `local`, `docker-compose`
and `kubernetes` deployments produce a ready-to-apply artifact bundle (`ARTIFACTS_READY`); MCPForge
does not hold cluster credentials.

## Monitoring

```ts
type Range = "1h" | "24h" | "7d" | "30d";
interface ExecutionLog {
  id: number; projectId: UUID; serverId?: UUID; kind: "tool" | "resource" | "prompt"; target: string;
  status: "SUCCESS" | "ERROR" | "DENIED" | "TIMEOUT"; durationMs: number; errorCode?: string; errorMessage?: string;
  principal?: string; source: "playground" | "runtime" | "telemetry" | "test"; argumentsPreview?: object; traceId?: string; createdAt: Instant;
}
interface ToolStats { target: string; kind: string; executions: number; errors: number; errorRate: number; avgDurationMs: number; p95DurationMs: number; lastExecutedAt?: Instant; }
interface MonitoringTotals { executions: number; errors: number; errorRate: number; avgDurationMs: number; p95DurationMs: number; authFailures: number; }
interface ProjectMonitoring {
  range: Range; totals: MonitoringTotals; series: SeriesPoint[]; tools: ToolStats[]; recentErrors: ExecutionLog[];
  servers: { serverId: UUID; environment: string; status: ServerStatus; health: string; uptimeSeconds?: number;
             memoryMb?: number; cpuPercent?: number; lastHealthAt?: Instant }[];
}
interface MonitoringOverview extends Omit<ProjectMonitoring, "servers" | "tools"> {
  projects: { projectId: UUID; projectName: string; executions: number; errors: number; avgDurationMs: number; serverStatus: ServerStatus | null }[];
  servers: { serverId: UUID; projectId: UUID; projectName: string; environment: string; status: ServerStatus; health: string; lastHealthAt?: Instant }[];
}
```

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| GET | `/monitoring/overview` | query: `organizationId?, range=24h` | `MonitoringOverview` |
| GET | `/projects/{id}/monitoring` | query: `range=24h` | `ProjectMonitoring` |
| GET | `/projects/{id}/executions` | query: `status?, target?, source?, page, size` | `Page<ExecutionLog>` |
| POST | `/ingest/executions` | API key with `ingest` scope bound to the project: `{ serverId?, events: IngestEvent[] }` (≤ 500) | `202 { accepted: number }` |

```ts
interface IngestEvent { kind?: "tool" | "resource" | "prompt"; target: string; status: "SUCCESS" | "ERROR" | "DENIED" | "TIMEOUT"; durationMs: number; errorCode?: string; errorMessage?: string; principal?: string; timestamp?: Instant; traceId?: string; }
```

The backend also exposes Prometheus metrics at `/actuator/prometheus`
(`mcpforge_executions_total{project,target,status}`, `mcpforge_execution_duration_seconds`,
`mcpforge_servers{status}`, plus standard JVM/HTTP metrics).

## AI assistant

```ts
type AiProviderId = "openai" | "anthropic" | "gemini" | "offline";
interface AiProvider { id: AiProviderId; name: string; configured: boolean; defaultModel: string; models: string[]; }
interface WorkflowStep { node: string; status: "ok" | "repaired" | "failed" | "skipped"; detail: string; }
interface AiSpecResponse {
  manifest: Manifest; rationale: string; warnings: string[]; lint: LintReport;
  provider: AiProviderId; model: string; steps: WorkflowStep[]; generationId: UUID;
}
type AssistTask = "chat" | "explain" | "generate_tool" | "generate_schema" | "suggest_integrations" | "review"
  | "find_bugs" | "generate_tests" | "explain_error" | "improve_description" | "security" | "docs";
interface AiAssistResponse {
  reply: string;                   // markdown
  data?: { tool?: ToolSpec; schema?: object; tests?: object[]; suggestions?: object[]; description?: string };
  provider: AiProviderId; model: string; generationId: UUID;
}
interface AiGeneration { id: UUID; projectId?: UUID; kind: string; provider: string; model: string; input: string; status: "SUCCESS" | "ERROR"; durationMs: number; createdAt: Instant; }
```

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| GET | `/ai/providers` | — | `AiProvider[]` |
| POST | `/ai/spec` | `{ description, language?, provider?, model?, projectId? }` (projectId refines that project's manifest) | `AiSpecResponse` — a draft; nothing is saved |
| POST | `/ai/assist` | `{ task, messages: {role: "user" \| "assistant", content}[], projectId?, toolName?, context?: { code?, error?, schema? }, provider?, model? }` | `AiAssistResponse` |
| GET | `/ai/history` | query: `projectId?, page, size` | `Page<AiGeneration>` |

Provider API keys are platform configuration (`OPENAI_API_KEY`, `ANTHROPIC_API_KEY`,
`GOOGLE_API_KEY`), held by the generator service. Without any key the `offline` provider answers
using deterministic heuristics and templates.

## Templates

```ts
interface TemplateSummary {
  id: string; name: string; description: string; category: string; language: Language; tags: string[];
  toolCount: number; resourceCount: number; promptCount: number; integrations: string[];
  difficulty: "starter" | "intermediate" | "advanced";
}
interface TemplateDetail extends TemplateSummary { manifest: Manifest; readme: string; }
```

| Method | Path | Response |
| --- | --- | --- |
| GET | `/templates` | `TemplateSummary[]` |
| GET | `/templates/{templateId}` | `TemplateDetail` |

## API keys, permissions, repository, audit

```ts
interface ApiKey { id: UUID; projectId?: UUID; name: string; prefix: string; scopes: string[]; systemManaged: boolean; lastUsedAt?: Instant; expiresAt?: Instant; revokedAt?: Instant; createdBy?: UserRef; createdAt: Instant; }
interface ApiKeyCreated extends ApiKey { key: string; }  // returned once
interface ProjectPermission { userId: UUID; email: string; displayName: string; role: ProjectRole; grantedBy?: UserRef; createdAt: Instant; }
interface RepositoryLink { provider: "github"; repository: string; branch: string; directory: string; credentialId?: UUID; lastCommitSha?: string; lastPushedAt?: Instant; }
interface AuditEvent {
  id: number; organizationId?: UUID; projectId?: UUID; projectName?: string;
  actor: { id?: UUID; type: "USER" | "API_KEY" | "SYSTEM"; label?: string };
  action: string; targetType?: string; targetId?: string; outcome: "SUCCESS" | "FAILURE" | "DENIED";
  metadata: object; ipAddress?: string; createdAt: Instant;
}
```

| Method | Path | Body | Response |
| --- | --- | --- | --- |
| GET | `/projects/{id}/api-keys` | (ADMIN) | `ApiKey[]` |
| POST | `/projects/{id}/api-keys` | `{ name, scopes: string[], expiresInDays?: number }` (ADMIN) | `201 ApiKeyCreated` |
| DELETE | `/projects/{id}/api-keys/{keyId}` | (ADMIN) | `204` (revokes) |
| GET | `/organizations/{orgId}/api-keys` / POST / DELETE `/{keyId}` | (org ADMIN) | as above, organization-wide keys |
| GET | `/projects/{id}/permissions` | — | `ProjectPermission[]` |
| PUT | `/projects/{id}/permissions/{userId}` | `{ role }` (ADMIN; user must be an org member) | `ProjectPermission` |
| DELETE | `/projects/{id}/permissions/{userId}` | (ADMIN) | `204` |
| GET | `/projects/{id}/repository` | — | `RepositoryLink` or `404` |
| PUT | `/projects/{id}/repository` | `{ repository: "owner/name", branch, directory?, credentialId }` (credential holds a GitHub token) | `RepositoryLink` |
| DELETE | `/projects/{id}/repository` | — | `204` |
| POST | `/projects/{id}/versions/{versionId}/push` | `{ message? }` (EDITOR; version must be APPROVED) | `{ commitSha, commitUrl }` via the GitHub Git Data API |
| GET | `/audit-logs` | query: `organizationId?, projectId?, action?, actorId?, page, size` (org ADMIN, or project ADMIN with projectId) | `Page<AuditEvent>` |

Audit action names: `auth.login`, `auth.login_failed`, `auth.register`, `project.create`,
`project.update`, `project.delete`, `project.clone`, `project.import`, `manifest.replace`,
`tool.create`, `tool.update`, `tool.delete`, `tool.approve`, `tool.reject`, `resource.*`,
`prompt.*`, `integration.*`, `integration.write_enabled`, `credential.create`,
`credential.rotate`, `credential.delete`, `version.generate`, `version.approve`,
`version.reject`, `version.push`, `server.start`, `server.stop`, `deployment.create`,
`deployment.stop`, `apikey.create`, `apikey.revoke`, `permission.grant`, `permission.revoke`,
`member.add`, `member.update`, `member.remove`, `ai.spec`, `ai.assist`, `playground.call`.

## System

| Method | Path | Auth | Response |
| --- | --- | --- | --- |
| GET | `/system/health` | public | `{ status: "UP" \| "DEGRADED", components: { database, redis, generator, runtime } }` |
| GET | `/system/info` | user | `{ version, generator: {status, version}, runtime: {status, driver, docker?: {available, version}}, ai: AiProvider[], features: { registration: boolean, privateNetworks: boolean } }` |
