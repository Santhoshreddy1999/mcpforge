# MCPForge management backend

Spring Boot service behind the MCPForge UI. It owns tenancy, authentication, RBAC, the approval
workflow, encrypted credentials, version history, audit and monitoring, and it orchestrates the
stateless [generator](../docs/api/generator-api.md) and the [runtime](../docs/api/runtime-api.md).
It implements [`docs/api/management-api.md`](../docs/api/management-api.md) under `/api/v1` on
port **8090**; the database schema is [`docs/database.md`](../docs/database.md).

* Java 21, Spring Boot 3.5.16 (Spring Framework 6.2, Spring Security 6.5, Hibernate 6.6, Flyway 11)
* PostgreSQL 16 (required), Redis 7 (rate limiting; the service degrades to per-instance limits
  without it)
* Maven Wrapper (`./mvnw`, Maven 3.9.11); no Lombok, DTOs are records

## Running locally

Prerequisites: JDK 21, PostgreSQL 16 with a database `mcpforge` owned by user `mcpforge`
(password `mcpforge`), Redis on `localhost:6379`. The generator (`:8091`) and runtime (`:8092`)
are optional: endpoints that need them answer `503 generator_unavailable` / `runtime_unavailable`.

```bash
cd backend
./mvnw spring-boot:run                      # dev profile (the default profile)
MCPFORGE_DEMO_SEED=true ./mvnw spring-boot:run   # plus demo data: demo@mcpforge.local / mcpforge-demo-2026
```

Flyway migrates the schema on startup. The dev profile allows running without secrets: it
generates a random JWT signing secret per process (sessions do not survive a restart) and uses a
**fixed, publicly known** credential encryption key, logging a warning. Never expose a dev
instance.

```bash
curl -s localhost:8090/api/v1/system/health
curl -s -X POST localhost:8090/api/v1/auth/register -H 'Content-Type: application/json' \
  -d '{"email":"me@example.com","password":"correct-horse-battery","displayName":"Me"}'
```

* Swagger UI: <http://localhost:8090/swagger-ui.html>, OpenAPI: `/v3/api-docs`
* Liveness/readiness: `/actuator/health/liveness`, `/actuator/health/readiness`; Prometheus:
  `/actuator/prometheus`

### Production and Docker

Run with `SPRING_PROFILES_ACTIVE=prod`. Startup fails unless `MCPFORGE_JWT_SECRET` (at least 32
bytes) and `MCPFORGE_ENCRYPTION_KEY` (base64 of exactly 32 bytes, `openssl rand -base64 32`) are
set. Logs are structured JSON (ECS) in prod.

```bash
docker build -t mcpforge-backend backend/
docker run -p 8090:8090 \
  -e MCPFORGE_DB_URL=jdbc:postgresql://db:5432/mcpforge -e MCPFORGE_DB_PASSWORD=... \
  -e MCPFORGE_REDIS_URL=redis://redis:6379 \
  -e MCPFORGE_JWT_SECRET="$(openssl rand -base64 48)" -e MCPFORGE_ENCRYPTION_KEY=... \
  -e MCPFORGE_GENERATOR_URL=http://generator:8091 -e GENERATOR_INTERNAL_TOKEN=... \
  -e MCPFORGE_RUNTIME_URL=http://runtime:8092 -e RUNTIME_INTERNAL_TOKEN=... \
  mcpforge-backend
```

The image is multi-stage (`eclipse-temurin:21-jdk` build, `eclipse-temurin:21-jre` runtime),
runs as the non-root user `10001`, uses Spring Boot's layered jar for cache-friendly layers,
defaults to the `prod` profile, sizes the heap from the container limit
(`-XX:MaxRAMPercentage=75`, `-XX:+ExitOnOutOfMemoryError`; override with `JAVA_TOOL_OPTIONS`) and
has a `HEALTHCHECK` on `/actuator/health`. The credential encryption key cannot be rotated in
place yet: keep it stable, since stored credentials become unreadable without it.

## Configuration

| Environment variable | Default | Purpose |
| --- | --- | --- |
| `SPRING_PROFILES_ACTIVE` | `dev` (image: `prod`) | `dev` or `prod` |
| `MCPFORGE_DB_URL` | `jdbc:postgresql://localhost:5432/mcpforge` | PostgreSQL JDBC URL |
| `MCPFORGE_DB_USER` / `MCPFORGE_DB_PASSWORD` | `mcpforge` / empty (`mcpforge` in dev) | Database credentials |
| `MCPFORGE_DB_POOL_SIZE` | `10` | Hikari maximum pool size |
| `MCPFORGE_REDIS_URL` | `redis://localhost:6379` | Rate-limit counters |
| `MCPFORGE_JWT_SECRET` | — (random in dev) | HS256 signing secret, ≥ 32 bytes; required in prod |
| `MCPFORGE_ENCRYPTION_KEY` | — (fixed dev key) | AES-256-GCM key for credentials, base64 of 32 bytes; required in prod |
| `MCPFORGE_CORS_ORIGINS` | `http://localhost:4310` | Comma-separated allowed browser origins |
| `MCPFORGE_REGISTRATION_ENABLED` | `true` | Self-service registration |
| `MCPFORGE_DEMO_SEED` | `false` | Seed the demo user, workspace and Bike Manager project (idempotent) |
| `MCPFORGE_ALLOW_PRIVATE_NETWORKS` | `false` | Let OpenAPI URLs, integration tests and remote playground targets reach private/loopback addresses |
| `MCPFORGE_GENERATOR_URL` / `GENERATOR_INTERNAL_TOKEN` | `http://localhost:8091` / empty | Generator service and its `X-Internal-Token` |
| `MCPFORGE_RUNTIME_URL` / `RUNTIME_INTERNAL_TOKEN` | `http://localhost:8092` / empty | Runtime service and its `X-Internal-Token` |
| `MCPFORGE_TELEMETRY_URL` | `http://host.docker.internal:8090/api/v1/ingest/executions` | Ingest URL handed to sandbox servers (must be reachable from their containers) |
| `MCPFORGE_MAX_REQUEST_BYTES` | `2MB` | Request body limit (`413 payload_too_large`) |
| `MCPFORGE_EXECUTION_RETENTION_DAYS` | `30` | Retention of `execution_logs` (nightly purge) |
| `MCPFORGE_API_DOCS_ENABLED` | `true` | Serve `/v3/api-docs` and Swagger UI |
| `MCPFORGE_LOG_FORMAT` | `ecs` | Structured log format in prod (`ecs`, `logstash`, `gelf`) |

Other settings live in `src/main/resources/application.yml` under `mcpforge.*` and can be
overridden through Spring's relaxed binding (for example `MCPFORGE_RATELIMIT_GENERALPERMINUTE`):
BCrypt strength (12), access/refresh token lifetimes (15 min / 14 days), lockout (5 failures, 15
min), rate limits (600/min per caller, 10/min per IP for login/register, 30/min for `/ai/**`),
upstream timeouts, the GitHub API URL and `mcpforge.jobs.enabled` (scheduled jobs).

## Tests

```bash
./mvnw verify          # unit tests (surefire) + integration tests (failsafe)
./mvnw test            # unit tests only; no database needed
```

Integration tests (`*IT`) use **real PostgreSQL 16 and Redis**; the generator, the runtime and
GitHub are replaced by OkHttp `MockWebServer` instances. Requirements:

* PostgreSQL on `localhost:5432`, user/password `mcpforge`/`mcpforge` with `CREATEDB`. The suite
  **drops and recreates** the database `mcpforge_test` once per run (it refuses names that do not
  contain `test`) and truncates all tables before each test. Other databases are never touched.
* Redis on `localhost:6379`; rate-limit keys use the prefix `mcpforge-test:rl:`.
* Overrides: `MCPFORGE_TEST_DB_HOST`, `MCPFORGE_TEST_DB_PORT`, `MCPFORGE_TEST_DB_NAME`,
  `MCPFORGE_TEST_DB_USER`, `MCPFORGE_TEST_DB_PASSWORD`, `MCPFORGE_TEST_REDIS_URL`.

The test profile uses BCrypt strength 4 to keep the suite fast; production uses 12.

## Architecture

Package-by-feature under `dev.mcpforge`. Controllers are thin; services own transactions,
authorization and auditing; remote calls happen outside database transactions.

| Package | Responsibility |
| --- | --- |
| `auth`, `user` | Registration, login with lockout, JWT access tokens, rotating refresh tokens with reuse detection, `/auth/me`, profile and password change |
| `org` | Organizations, members, owner rules |
| `project` | Projects, settings, clone/import/export, effective roles (`EffectiveRoles`, `ProjectAccessService`), project permissions, dashboard statistics |
| `manifest` | Manifest schema validation (JSON Schema 2020-12), split/assemble between the manifest and the relational model, key ordering, env contract and requirements |
| `tool`, `resource`, `prompt` | CRUD, revisions, approval policy (`ApprovalPolicy`) |
| `integration`, `environment`, `credential` | Integrations (tests, introspection, OpenAPI import via the generator), environment variables, write-only encrypted credentials |
| `version` | Generation through the generator, version history with files and manifest snapshot, approval, unified diffs, zip download |
| `server`, `playground` | Sandbox servers on the runtime (launch plan, credential injection, access keys), MCP inspector sessions |
| `deployment`, `repository` | Deployments (runtime-managed `docker`, artifact bundles for the other targets), GitHub push via the Git Data API |
| `monitoring`, `ingest` | Execution logs, aggregates, dashboard, Prometheus metrics, telemetry ingestion |
| `ai`, `template` | AI spec/assist proxy with generation history; cached template catalog |
| `apikey`, `audit`, `system` | API keys and scopes, audit trail, health/info, demo seeding, maintenance jobs |
| `client` | `GeneratorClient` and `RuntimeClient` (`RestClient`, `X-Internal-Token`, timeouts, error mapping) |
| `common`, `config` | Errors (RFC 9457 problems), security filters, rate limiting, AES-GCM, redaction, SSRF guard, pagination, JSON helpers, configuration properties |

Request pipeline: request-size limit → Spring Security (CORS, security headers, stateless) →
`TokenAuthenticationFilter` (JWT or `mcpf_` API key) → `RateLimitFilter` (Redis fixed window with
in-memory fallback) → controller. Errors are rendered by `ProblemRenderer` as
`application/problem+json` with a stable `code`.

Key design points:

* **Approvals.** `approval` in request bodies is ignored. New write/destructive tools start
  `pending`; material changes (operation, input, handler, access) reset approved tools; imports,
  templates, clones and AI drafts always start pending. Only interactive ADMIN users can approve;
  API keys never can.
* **Manifest storage.** Tools, resources, prompts and integrations are rows holding their manifest
  objects as `jsonb`; settings sections live on the project. `ManifestCodec` splits and assembles
  manifests losslessly, and `ManifestKeyOrder` restores the schema's property order that `jsonb`
  loses.
* **Credentials.** Values are encrypted with AES-256-GCM (random 96-bit nonce, key version kept)
  and never returned or logged: the service logs no request bodies, credential requests and
  entities redact `toString()`, and malformed-body errors do not echo the input. Values are
  decrypted only to build a runtime launch plan.
* **Redaction.** Execution argument previews, logs and audit metadata pass through `Redactor`
  (secret-looking keys, bearer tokens, connection-string passwords, known key formats).
* **SSRF guard.** Outbound URLs supplied by users are checked against private, loopback,
  link-local, CGNAT and metadata ranges after DNS resolution unless private networks are allowed.
* **Monitoring.** Execution logs come only from real calls: playground/tool tests, and telemetry
  that generated servers post with their project-bound `ingest` key. Nothing is synthesized.
* **Jobs** (`MaintenanceJobs`, disabled in tests): runtime state refresh (30 s), idle playground
  session expiry (60 s), and a daily 03:17 UTC purge of old execution logs and expired refresh
  tokens.

### Database migrations

`V1__init.sql` is the authoritative schema from `docs/database.md` and is unchanged.
`V2__management_backend.sql` adds:

* `mcp_servers`: encrypted sandbox access key (`access_key_ciphertext/nonce/version`),
  `isolation`, `resource_usage`;
* `deployments`: `artifact` (zip) and `artifact_index`, plus an index on `(status, created_at)`;
* `server_versions.summary` (generation summary);
* deferrable unique constraints on tool/resource/prompt/integration names (and resource URIs) so a
  manifest replacement can swap names inside one transaction;
* lookup indexes for API keys, credentials, audit actor queries and execution-log retention.

## Contract deviations and clarifications

Deviations from `docs/api/*.md` and `docs/database.md`, plus behaviour the contract leaves open:

**Authentication and authorization**

* `POST /auth/logout` is public: it is authorized by the refresh token in its body.
* Login during a lockout returns `401` with code `account_locked` and `Retry-After`, even with
  the correct password; the fifth consecutive failure starts the lock.
* Passwords are limited to 72 UTF-8 bytes (BCrypt ignores the rest); longer ones get `422`.
* Besides approvals, API key management (`/projects/{id}/api-keys`, `/organizations/{orgId}/api-keys`),
  project permission changes and organization endpoints require an interactive user session
  (`403 interactive_session_required` for API keys).
* API key scopes map to a project-role ceiling: `projects:read` = VIEWER, `servers:operate` =
  OPERATOR, `projects:write` = EDITOR (which includes operating servers), `*` = ADMIN. An
  `ingest`-only key sees no projects (`404`).
* `/actuator/prometheus` and `/actuator/health` are unauthenticated; restrict `/actuator` at the
  ingress in production.

**Projects, manifests and versions**

* Manifests are validated against `src/main/resources/schema/manifest-v1.json`, an export of the
  generator's Pydantic models (identical to `mcpforge-generator`'s current export). It is newer
  than `shared/schemas/mcpforge-manifest.schema.json`: it adds `ResourceSpec.parameterTypes` and
  changes the defaults of `runtime.http.host` (`127.0.0.1`) and
  `observability.telemetry.enabled` (`true`).
* `PUT /projects/{id}/manifest` validates the schema locally so manifests can be saved while the
  generator is down; linting runs on `validate`, `preview` and `generate`.
* Manifests read back in the schema's property order. Inside JSON Schema objects (tool `input`),
  required properties come first, and optional ones may come back in a different order than
  authored, because PostgreSQL `jsonb` does not keep key order.
* `sort` is supported on `GET /projects` (`name`, `updatedAt`, `createdAt`); other paged lists use
  a fixed newest-first order.
* Approving a version is rejected with `409 invalid_state` when a newer version is already
  approved; approving a version supersedes older approved versions.
* Version diffs truncate each file's diff at 200,000 characters and summarize modified files
  whose combined size exceeds 10,000 lines instead of diffing them.

**Servers, playground, deployments**

* Starting a server for a project without generated versions returns `409 no_version`.
* Sandbox runs always use the `streamable-http` transport (`MCP_TRANSPORT`), whatever the manifest
  lists first, because the runtime and inspector connect over HTTP. When the manifest enforces
  `api_key`/`oauth2` auth, a per-server sandbox key (`mcpsbx_…`, stored encrypted) is appended to
  `MCP_API_KEYS` so the playground can authenticate.
* When `observability.telemetry.enabled` is true (the default), sandbox servers receive
  `MCPFORGE_TELEMETRY_URL`, a system-managed project `ingest` key (`MCPFORGE_API_KEY`, revoked on
  stop) and `MCPFORGE_SERVER_ID`.
* `environment` is optional on `POST /projects/{id}/deployments` and defaults to `production`.
* `docker` deployments run on the runtime and have no artifact bundle, so their
  `GET .../artifacts` returns `404`.

**Audit, monitoring and system**

* Not audited: `POST /ingest/executions` (high-volume telemetry, recorded as execution logs),
  `POST /auth/refresh` (reuse is audited as `auth.token_reuse`) and closing playground sessions.
* Additional audit actions: `auth.logout`, `auth.token_reuse`, `user.update`,
  `user.password_change`, `organization.update`, `credential.update` (rename without new value),
  `environment.update`, `environment.delete`, `import.apply`, `integration.test`,
  `integration.introspect`, `repository.update`, `repository.delete`, `server.restart`,
  `deployment.fail`, `playground.session`.
* `GET /audit-logs` without `organizationId`/`projectId` returns events of every organization in
  which the caller is ADMIN or OWNER (`403` if none). For API key actors, `actor.id` is the key id
  (kept in `metadata.keyId`, because `audit_logs.actor_id` references users) and the `actorId`
  filter matches it.
* `GET /ai/history` without `projectId` lists the caller's own generations (for API keys: the
  bound project, or the key's organization).
* Dashboard: `runningServers` counts RUNNING and UNHEALTHY servers, `stoppedServers` STOPPED and
  FAILED; `activeDeployments` counts PENDING, BUILDING, DEPLOYING, RUNNING and ARTIFACTS_READY;
  `pendingApprovals` counts pending tools.
* `GET /system/health` is cached for 5 seconds. Because it is public, component errors are
  categories (`unreachable`, `error (HTTP 503)`, `error`), never messages. Redis is excluded from
  `/actuator/health`: losing Redis degrades rate limiting but does not make the instance unhealthy.
* `MCPFORGE_DB_POOL_SIZE` and `MCPFORGE_LOG_FORMAT` are additional configuration variables.

**Assumptions about the generator and runtime.** Both are called exactly as documented in
`generator-api.md` and `runtime-api.md`, with `X-Internal-Token`. Upstream errors are mapped as
follows: unreachable services and unexpected statuses (`401`, `5xx` other than `502`/`504`)
become `503 generator_unavailable` / `runtime_unavailable`; `400`/`422` become
`422 validation_failed` carrying the upstream `errors` and `lint`; `404` and `409` (with the
upstream `code`) pass through; `502` becomes `upstream_error` and `504` `upstream_timeout`. The
env contract comes from the generator's `POST /v1/env`; when the generator is down, a Java port of
its `manifest/env.py` is used. A runtime `404` on stop is treated as already stopped. AI token
counts are read from `usage.inputTokens` / `usage.outputTokens`.

## Spring Boot version and upgrade path

This service targets **Spring Boot 3.5.16**, as requested. Open-source support for the 3.5 line
has ended (only commercial support remains), so plan the move to Spring Boot 4.x (Spring Framework
7, Spring Security 7, Jakarta EE 11, Hibernate 7):

1. **Jackson 3.** Boot 4 defaults to Jackson 3 (`tools.jackson.*`). The code uses Jackson 2
   `JsonNode`/`ObjectNode` throughout (manifests are trees). Either migrate imports (annotations
   keep the `com.fasterxml.jackson.annotation` package) or use Boot 4's Jackson 2 compatibility
   module first. `json-schema-validator` 1.5 and `jjwt-jackson` depend on Jackson 2: upgrade them
   to Jackson 3 compatible releases or keep Jackson 2 for those libraries.
2. **Spring Security 7.** Replace `AntPathRequestMatcher` in `SecurityConfig` with
   `PathPatternRequestMatcher`; the lambda DSL already used here is unchanged.
3. **Modular starters.** Use `spring-boot-starter-webmvc`, `spring-boot-starter-flyway` (Flyway
   is no longer auto-configured from `flyway-core` alone) and the matching test starters.
   Auto-configuration packages moved, which affects the `UserDetailsServiceAutoConfiguration`
   exclusion and `@AutoConfigureMockMvc` imports in tests.
4. **Libraries.** Move springdoc-openapi to 3.x and check Hibernate 7 behaviour (the entities use
   plain JPA mappings plus `jsonb` columns via `@JdbcTypeCode(SqlTypes.JSON)`).
5. Run `./mvnw verify` with the integration suite; the API contract does not change.
