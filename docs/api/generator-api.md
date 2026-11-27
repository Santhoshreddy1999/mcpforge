# Generator API (internal)

Stateless FastAPI service (`generator/`, default port `8091`). Only the backend calls it. When
`GENERATOR_INTERNAL_TOKEN` is set, every request except `/healthz` and `/metrics` must carry
`X-Internal-Token: <token>`; otherwise `401`.

Errors: `{ "detail": string, "code": string, "errors"?: [...] }` with `400` (malformed),
`401`, `422` (manifest schema errors; `errors` is a list of `{ path, message }`), `502` (upstream
LLM/OpenAPI/database failure), `504` (timeout).

`Manifest`, `ToolSpec`, `IntegrationSpec`, `LintReport` are defined in
[management-api.md](management-api.md) and `shared/schemas/mcpforge-manifest.schema.json`.

| Method | Path | Request | Response |
| --- | --- | --- | --- |
| GET | `/healthz` | — | `{ status: "ok", version }` |
| GET | `/metrics` | — | Prometheus text |
| GET | `/v1/schema` | — | manifest JSON Schema |
| POST | `/v1/validate` | `{ manifest: object }` | `{ valid, manifest?: Manifest (normalized), lint: LintReport, schemaErrors: { path, message }[] }` — always `200` |
| POST | `/v1/generate` | `{ manifest: object }` | `{ files: GeneratedFile[], manifest: Manifest, lint: LintReport, summary: GenerationSummary }`; `422` when schema or lint errors exist (body includes `lint`/`errors`). With `Accept: application/zip` returns the project as a zip (header `X-Manifest-Hash`). |
| POST | `/v1/env` | `{ manifest }` | `{ variables: EnvVarInfo[] }` |
| POST | `/v1/client-config` | `{ manifest, connection: Connection }` | `{ configs: ClientConfig[] }` |
| POST | `/v1/deployment-bundle` | `{ manifest, target: "local" \| "docker" \| "docker-compose" \| "kubernetes", imageRef?, replicas?, namespace?, environment? }` | `{ files: GeneratedFile[], instructions: string[] }` |
| GET | `/v1/templates` | — | `TemplateSummary[]` |
| GET | `/v1/templates/{id}` | — | `TemplateDetail` |
| POST | `/v1/import/openapi` | `{ spec?: string, url?: string, integrationKey?: string, baseUrl?: string, maxTools?: number = 50, allowPrivateNetworks?: boolean }` | `ImportPreview` |
| POST | `/v1/introspect` | `{ engine: "postgres" \| "mysql" \| "mongodb", dsn: string, integrationKey: string, schema?: string, database?: string, allowPrivateNetworks?: boolean }` | `{ snapshot: DbSnapshot, tools: ToolSpec[], resources: ResourceSpec[], warnings: string[] }` |
| POST | `/v1/integrations/test` | `{ integration: IntegrationSpec, env: Record<string,string>, allowPrivateNetworks?: boolean }` | `ConnectionTestResult` |
| GET | `/v1/ai/providers` | — | `AiProvider[]` |
| POST | `/v1/ai/spec` | `{ description, language?, provider?, model?, manifest?: object }` | `{ manifest, rationale, warnings, lint, provider, model, steps, usage: { inputTokens, outputTokens } }` |
| POST | `/v1/ai/assist` | `{ task, messages, manifest?, toolName?, context?, provider?, model? }` | `{ reply, data?, provider, model, usage }` |

```ts
interface GeneratedFile { path: string; content: string; size: number; language?: string; executable?: boolean; }
interface EnvVarInfo { name: string; description: string; required: boolean; secret: boolean; default?: string | null; example?: string | null; source: string; }
interface Connection {
  transport: "streamable-http" | "stdio";
  url?: string;                  // streamable-http: endpoint the client should use
  projectDir?: string;           // stdio: where the user unpacked the generated project
  serverName?: string;           // key used in client configs (default: manifest metadata.name)
}
```

## Security notes

* Introspection opens read-only sessions (`SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY`
  on PostgreSQL, `SET SESSION TRANSACTION READ ONLY` on MySQL, read operations only on MongoDB),
  applies a statement timeout and reads catalog metadata only.
* DSNs and environment values passed in requests are used for the duration of the call, never
  logged (log records pass through the redaction filter) and never stored.
* Outbound URLs (OpenAPI documents, integration tests, introspection hosts) are resolved and
  rejected when they point at private, loopback, link-local or metadata addresses unless
  `allowPrivateNetworks` is true *and* the service runs with `GENERATOR_ALLOW_PRIVATE_NETWORKS=true`.
* OpenAPI documents are limited to 5 MiB and 2,000 operations.
