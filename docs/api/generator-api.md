# Generator API (internal)

Stateless FastAPI service (`generator/`, default port `8091`, started with `mcpforge-gen serve`). Only
the backend calls it. When `GENERATOR_INTERNAL_TOKEN` is set, every request except `/healthz` and
`/metrics` must carry `X-Internal-Token: <token>`; otherwise `401`. Every response carries
`X-Request-Id` (the caller's value when it is 8–64 characters of `[A-Za-z0-9._-]`, otherwise a new id).

Errors: `{ "detail": string, "code": string, "errors"?: { path, message, code? }[] }` with

| Status | When | Codes |
| --- | --- | --- |
| `400` | malformed request or rejected input | `invalid_request`, `invalid_image_ref`, `invalid_bundle_request`, `invalid_openapi`, `invalid_dsn`, `egress_denied`, AI codes below |
| `401` | missing or wrong internal token | `unauthorized` |
| `404` | unknown route or template | `not_found`, `template_not_found` |
| `413` | body larger than `GENERATOR_MAX_REQUEST_BYTES` (12 MiB) | `payload_too_large` |
| `422` | manifest schema or lint errors (`errors` lists both; the body also carries `lint`) | `invalid_manifest`, `unsupported_target`, `transport_not_enabled`, `nothing_recognised`, `draft_invalid` |
| `502` | upstream failure (OpenAPI URL, database, LLM provider) | `fetch_failed`, `introspection_failed`, `provider_error`, `provider_rejected`, `provider_rate_limited` |
| `504` | timeout (`GENERATOR_REQUEST_TIMEOUT_SECONDS`, AI calls `AI_SPEC_TIMEOUT_SECONDS` + 30 s) | `timeout`, `provider_timeout` |

AI request codes (`400`): `description_too_short`, `description_too_long`, `invalid_language`,
`provider_not_configured`, `unknown_provider`, `invalid_model`, `model_not_found`, `unknown_task`,
`invalid_messages`, `message_too_long`, `unknown_tool`.

`Manifest`, `ToolSpec`, `IntegrationSpec`, `LintReport` are defined in
[management-api.md](management-api.md) and `shared/schemas/mcpforge-manifest.schema.json`. Wherever a
request takes `manifest`, it may be an object or YAML/JSON text (YAML aliases are refused). Text is
parsed in memory; it is never treated as a file path.

| Method | Path | Request | Response |
| --- | --- | --- | --- |
| GET | `/healthz` | — | `{ status: "ok", version, targets: string[] }` |
| GET | `/metrics` | — | Prometheus text |
| GET | `/v1/schema` | — | manifest JSON Schema |
| POST | `/v1/validate` | `{ manifest }` | `{ valid, manifest?: Manifest (normalized), lint: LintReport, schemaErrors: { path, message }[] }` — always `200` |
| POST | `/v1/generate` | `{ manifest, options?: GenerateOptions }` | `{ files: GeneratedFile[], manifest: Manifest, lint: LintReport, summary: GenerationSummary }`; `422` when schema or lint errors exist. With `Accept: application/zip` returns the project as a zip rooted at `<slug>/` (headers `X-Manifest-Hash`, `X-Files-Digest`). |
| POST | `/v1/env` | `{ manifest }` | `{ variables: EnvVarInfo[] }` |
| POST | `/v1/client-config` | `{ manifest, connection: Connection }` | `{ configs: ClientConfig[] }`; `422 transport_not_enabled` when the manifest lacks the requested transport |
| POST | `/v1/deployment-bundle` | `{ manifest, target: "local" \| "docker" \| "docker-compose" \| "kubernetes", imageRef?, replicas? (1–50), namespace?, environment? }` | `{ target, image, files: GeneratedFile[], instructions: string[], warnings: string[] }` |
| GET | `/v1/templates` | — | `TemplateSummary[]` |
| GET | `/v1/templates/{id}` | — | `TemplateDetail` (`TemplateSummary` + `manifest` + `readme`) |
| POST | `/v1/import/openapi` | `{ spec?: string, url?: string, integrationKey?: string = "api", baseUrl?: string, maxTools?: number = 50 (1–200), existingToolNames?: string[], allowPrivateNetworks?: boolean }` — exactly one of `spec`/`url` | `ImportPreview` (`{ integration, tools, resources, warnings, info }`) |
| POST | `/v1/introspect` | `{ engine: "postgres" \| "mysql" \| "mongodb", dsn: string, integrationKey: string, schema?: string, database?: string, includeWrites?: boolean = false, allowPrivateNetworks?: boolean }` | `{ snapshot: DbSnapshot, tools: ToolSpec[], resources: ResourceSpec[], warnings: string[] }` |
| POST | `/v1/integrations/test` | `{ integration: IntegrationSpec, env: Record<string,string>, allowPrivateNetworks?: boolean }` | `ConnectionTestResult` — always `200`; failures are `ok: false` with a message |
| GET | `/v1/ai/providers` | — | `AiProvider[]` (`{ id, name, configured, defaultModel, models }`) |
| POST | `/v1/ai/spec` | `{ description, language?, provider?, model?, manifest?: object }` | `{ manifest, rationale, warnings, lint, provider, model, steps: { node, status: "ok" \| "repaired" \| "failed" \| "skipped", detail }[], usage: { inputTokens, outputTokens } }` |
| POST | `/v1/ai/assist` | `{ task, messages: { role: "user" \| "assistant", content }[] (≤ 40), manifest?, toolName?, context?, provider?, model? }` | `{ reply, data?, provider, model, usage, notice? }` — `notice` is set when the provider failed or answered invalid data and the offline answer was returned instead |

```ts
interface GeneratedFile { path: string; content: string; size: number; language?: string; executable?: boolean; }
interface GenerateOptions {
  includeTests?: boolean;        // default true
  includeDeploy?: boolean;       // Docker, Compose, Kubernetes; default true
  includeCi?: boolean;           // GitHub Actions workflow; default true
  installDir?: string;           // absolute path printed into stdio client configs
  publicUrl?: string;            // public MCP endpoint printed into remote client configs
  imageRef?: string;             // repo:tag or repo@sha256:... used by deployment assets
}
interface EnvVarInfo { name: string; description: string; required: boolean; secret: boolean; default?: string | null; example?: string | null; source: string; }
interface Connection {
  transport: "streamable-http" | "stdio";
  url?: string;                  // streamable-http: endpoint the client should use
  projectDir?: string;           // stdio: where the user unpacked the generated project
  serverName?: string;           // key used in client configs (default: manifest metadata.name); [A-Za-z0-9][A-Za-z0-9_.-]{0,63}
}
```

Assistant tasks: `chat`, `explain`, `generate_tool`, `generate_schema`, `suggest_integrations`,
`review`, `find_bugs`, `security`, `generate_tests`, `explain_error`, `improve_description`, `docs`.
The structured tasks return `data`: `generate_tool` → `{ tools, integrations, notes }`,
`generate_schema` → `{ schema }`, `suggest_integrations` → `{ suggestions }`, `review`/`find_bugs`/`security`
→ `{ findings: { severity, code, path, message, suggestion }[] }` (deterministic lint and review findings
first, then the model's), `generate_tests` → `{ tests: ToolTestCase[] }`, `improve_description` →
`{ description, parameters }`.

## Security notes

* Introspection is read-only (`default_transaction_read_only=on` plus a read-only transaction on
  PostgreSQL, `SET SESSION TRANSACTION READ ONLY` on MySQL, read operations only on MongoDB),
  applies a statement timeout, reads catalog metadata only and inspects at most 200 tables.
* DSNs and environment values passed in requests are used for the duration of the call, never
  logged (every log record passes through the redaction formatter) and never stored. Error messages
  from drivers are scrubbed of the DSN and its password.
* Outbound URLs (OpenAPI documents, integration tests, introspection hosts) are resolved and
  rejected when they point at private, loopback, link-local or metadata addresses unless
  `allowPrivateNetworks` is true *and* the service runs with `GENERATOR_ALLOW_PRIVATE_NETWORKS=true`.
* OpenAPI documents are limited to 5 MiB and 2,000 operations.
* AI output is never trusted: drafted manifests go through validation and a deterministic safety
  pass (write tools pending approval, code handlers disabled, unused write access removed, HTTP
  servers authenticated) and the generator never executes generated code.
* CPU-bound work runs in a bounded worker pool (`GENERATOR_MAX_CONCURRENCY`, default 4).
