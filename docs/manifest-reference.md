# Manifest reference

The MCPForge manifest (`mcpforge.dev/v1`) is a declarative description of an MCP server.
This document describes every field, its type, default and constraints.

## Top-level structure

```yaml
apiVersion: mcpforge.dev/v1       # required
kind: MCPServer                    # required
metadata: { ... }                  # required
runtime: { ... }                   # optional
auth: { ... }                      # optional
integrations: [ ... ]              # optional
tools: [ ... ]                     # optional
resources: [ ... ]                 # optional
prompts: [ ... ]                   # optional
env: [ ... ]                       # optional
security: { ... }                  # optional
observability: { ... }             # optional
deployment: { ... }                # optional
devFixtures: { ... }               # optional
```

## `metadata`

| Field | Type | Required | Default | Description |
| --- | --- | --- | --- | --- |
| `name` | string | **yes** | -- | Slug. Pattern: `^[a-z][a-z0-9-]{0,61}[a-z0-9]$` |
| `displayName` | string | no | -- | Human-readable name (1-120 chars) |
| `description` | string | no | `""` | What the server does (max 4000 chars) |
| `version` | string | no | `"0.1.0"` | Semver |
| `domain` | string | no | -- | Business domain |
| `tags` | string[] | no | `[]` | Labels |

## `runtime`

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `language` | `"python"` or `"typescript"` | `"python"` | Target language |
| `transports` | array | `["stdio", "streamable-http"]` | `"stdio"`, `"streamable-http"`, `"sse"` |
| `http.port` | integer | `8000` | Listening port |
| `http.host` | string | `"127.0.0.1"` | Bind address |
| `http.path` | string | `"/mcp"` | MCP endpoint path |

## `auth`

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `type` | enum | `"none"` | `none`, `api_key`, `oauth2` |
| `apiKey.header` | enum | `"authorization"` | `authorization` or `x-api-key` |
| `oauth2.issuer` | string | -- | OIDC issuer URL |
| `oauth2.audience` | string | -- | Expected audience |
| `localScopes` | string | `"*"` | Default scopes for stdio |

## `integrations[]`

Discriminated by `type`. Each has a unique `id` (`^[a-z][a-z0-9_]{0,63}$`).

### `type: rest`

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `baseUrl` | string | -- | Base URL (override: `<ID>_BASE_URL`) |
| `auth.type` | enum | `"none"` | `none`, `bearer`, `api_key_header`, `api_key_query`, `basic` |
| `auth.optional` | boolean | `false` | Send credentials only when configured |
| `headers` | object | `{}` | Default headers |
| `timeoutSeconds` | integer | `30` | Per-request timeout |

### `type: postgres` / `type: mysql`

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `schema` | string | `"public"` | Default schema (postgres only) |
| `statementTimeout` | integer | `10` | Statement timeout in seconds |

Env var: `<ID>_DSN`

### `type: mongodb`

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `database` | string | -- | Database name |
| `indexes` | array | `[]` | Indexes to ensure at startup |

Env var: `<ID>_URI`

### `type: redis`

Env var: `<ID>_URL`

### `type: filesystem`

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `allowedExtensions` | string[] | -- | Permitted file extensions |
| `maxFileSize` | integer | `262144` | Max file size in bytes |

Env var: `<ID>_ROOT`

### `type: llm`

| Field | Type | Default | Description |
| --- | --- | --- | --- |
| `provider` | enum | -- | `openai`, `anthropic`, `gemini` |
| `defaultModel` | string | -- | Model name |

Env var: `<ID>_API_KEY`

## `tools[]`

| Field | Type | Required | Default | Description |
| --- | --- | --- | --- | --- |
| `name` | string | **yes** | -- | `^[a-z][a-z0-9_]{0,63}$` |
| `title` | string | no | -- | Human-readable title |
| `description` | string | **yes** | -- | 1-4000 chars |
| `enabled` | boolean | no | `true` | Include in server |
| `operation` | enum | no | `"read"` | `read`, `write`, `destructive` |
| `input` | JSON Schema | no | `{ type: "object" }` | Argument schema |
| `output` | JSON Schema | no | -- | Expected output shape |
| `handler` | object | **yes** | -- | Handler config |
| `approval` | object | no | -- | Approval status |
| `access` | object | no | -- | Scope requirements |
| `annotations` | object | no | -- | MCP tool annotations |
| `tests` | array | no | `[]` | Test cases |

### `tools[].approval`

| Field | Type | Default |
| --- | --- | --- |
| `status` | enum | `"not_required"` (read) / `"pending"` (write/destructive) |
| `approvedBy` | string | -- |
| `approvedAt` | string | -- |

### Handler types

**`http`**: `integration`, `method` (GET), `path`, `query`, `headers`, `body`, `responsePath`, `responseDefault`, `errorMessages`

**`sql`**: `integration`, `statement` (`:param`), `mode` (query/execute), `requireMatch`, `writeMode`

**`mongo`**: `integration`, `collection`, `operation`, `filter`, `projection`, `sort`, `limit`, `pipeline`, `update`

**`redis`**: `integration`, `command`, `args`

**`filesystem`**: `integration`, `operation` (read/write/list/search/delete/append), `path`

**`llm`**: `integration`, `model`, `systemPrompt`, `userPrompt`, `temperature`, `maxTokens`

**`static`**: `value`

**`code`**: `language`, `scaffold`, `source`

## `resources[]`

| Field | Type | Required | Default |
| --- | --- | --- | --- |
| `uri` | string | **yes** | -- |
| `name` | string | **yes** | -- |
| `title` | string | no | -- |
| `description` | string | no | `""` |
| `mimeType` | string | no | `"application/json"` |
| `handler` | object | **yes** | -- |

Resources with `{param}` in their URI become MCP resource templates.

## `prompts[]`

| Field | Type | Required | Default |
| --- | --- | --- | --- |
| `name` | string | **yes** | -- |
| `title` | string | no | -- |
| `description` | string | no | `""` |
| `arguments` | array | no | `[]` |
| `messages` | array | no | `[]` |

Use `{{param}}` for argument interpolation in message content.

## `env[]`

| Field | Type | Required | Default |
| --- | --- | --- | --- |
| `name` | string | **yes** | -- |
| `description` | string | no | `""` |
| `required` | boolean | no | `false` |
| `secret` | boolean | no | `false` |
| `default` | string | no | -- |
| `example` | string | no | -- |

## `security`

| Field | Type | Default |
| --- | --- | --- |
| `allowedHosts` | string[] | `[]` |
| `allowPrivateNetworks` | boolean | `false` |
| `maxRequestBytes` | integer | `1048576` |
| `rateLimit.enabled` | boolean | `false` |
| `rateLimit.requestsPerMinute` | integer | `60` |

## `observability`

| Field | Type | Default |
| --- | --- | --- |
| `metrics` | boolean | `true` |
| `logLevel` | enum | `"INFO"` |
| `logFormat` | enum | `"json"` |
| `telemetry.enabled` | boolean | `true` |

## `deployment`

| Field | Type | Default |
| --- | --- | --- |
| `target` | enum | `"docker"` |
| `imageRepository` | string | -- |
| `replicas` | integer | `1` |
| `resources.requests` | object | -- |
| `resources.limits` | object | -- |
| `kubernetes.namespace` | string | -- |
| `kubernetes.ingressEnabled` | boolean | `false` |

## `devFixtures`

| Field | Type | Description |
| --- | --- | --- |
| `sql` | object | `{ integrationId: "SQL script" }` |
| `mongo` | object | `{ integrationId: { collection: [ docs ] } }` |
| `redis` | object | `{ integrationId: { key: value } }` |
| `files` | object | `{ integrationId: { path: content } }` |
