# Configure integrations

Integrations connect your MCP server to external systems. Each integration is declared in the
manifest and results in generated adapter code, environment variables and connection logic.

## Integration types

| Type | Manifest `type` | Env var | Handler types |
| --- | --- | --- | --- |
| REST API | `rest` | `<ID>_BASE_URL` (override) | `http` |
| PostgreSQL | `postgres` | `<ID>_DSN` | `sql` |
| MySQL | `mysql` | `<ID>_DSN` | `sql` |
| MongoDB | `mongodb` | `<ID>_URI` | `mongo` |
| Redis | `redis` | `<ID>_URL` | `redis` |
| Filesystem | `filesystem` | `<ID>_ROOT` | `filesystem` |
| LLM | `llm` | `<ID>_API_KEY` | `llm` |

The `<ID>` prefix is the integration's `id` in uppercase (e.g. `id: bikes_db` uses `BIKES_DB_DSN`).

## REST integrations

```yaml
integrations:
  - id: my_api
    type: rest
    name: My API
    baseUrl: https://api.example.com/v2
    auth:
      type: bearer          # none | bearer | api_key_header | api_key_query | basic
      optional: false       # true: credential sent only when configured
    headers:
      Accept: application/json
    timeoutSeconds: 15
```

### Auth types

| `auth.type` | How credentials are sent | Env var |
| --- | --- | --- |
| `none` | No authentication | -- |
| `bearer` | `Authorization: Bearer <token>` | `<ID>_TOKEN` or `<ID>_API_KEY` |
| `api_key_header` | Custom header (default `X-API-Key`) | `<ID>_API_KEY` |
| `api_key_query` | Query parameter (default `apikey`) | `<ID>_API_KEY` |
| `basic` | `Authorization: Basic <base64>` | `<ID>_USERNAME`, `<ID>_PASSWORD` |

When `optional: true`, the credential is only sent if set. Useful for APIs that work without
authentication but accept a key for higher rate limits.

The base URL can be overridden per environment with `<ID>_BASE_URL`.

### Error messages

```yaml
handler:
  type: http
  integration: my_api
  path: /users/{id}
  errorMessages:
    404: "User not found. Check the user ID."
    403: "Permission denied."
```

## PostgreSQL integrations

```yaml
integrations:
  - id: inventory_db
    type: postgres
    name: Inventory database
    readOnly: false
    schema: public
    statementTimeout: 10
```

Env var: `INVENTORY_DB_DSN` (`postgresql://user:password@host:5432/database`).

When `readOnly: true`, the connection enforces `default_transaction_read_only=on` and the
generator refuses write tools referencing this integration.

## MySQL integrations

```yaml
integrations:
  - id: helpdesk_db
    type: mysql
    name: Helpdesk database
    readOnly: false
    statementTimeout: 10
```

Env var: `HELPDESK_DB_DSN` (`mysql://user:password@host:3306/database`).

## MongoDB integrations

```yaml
integrations:
  - id: kb_db
    type: mongodb
    name: Knowledge base
    database: knowledge_base
    readOnly: false
    indexes:
      - collection: articles
        keys: { slug: 1 }
        options: { unique: true }
```

Env var: `KB_DB_URI` (`mongodb://user:password@host:27017/?authSource=admin`).

## Redis, Filesystem, LLM

```yaml
# Redis
- id: cache
  type: redis
  name: Session cache

# Filesystem (sandboxed: no ../, no hidden files, extension allowlist)
- id: handbook
  type: filesystem
  name: Team handbook
  allowedExtensions: [.md, .txt]
  maxFileSize: 262144

# LLM
- id: summarizer
  type: llm
  provider: openai
  defaultModel: gpt-4o
```

Env vars: `CACHE_URL`, `HANDBOOK_ROOT`, `SUMMARIZER_API_KEY`.

## Secrets handling

Credentials are **never** stored in the manifest. They are set as environment variables in `.env`
(locally) or as encrypted credentials in the MCPForge platform, and injected at runtime.

## Egress allowlists

```yaml
security:
  allowedHosts:
    - api.example.com
    - db.internal.corp:5432
```

The SSRF guard rejects private/loopback/link-local addresses unless
`MCPFORGE_ALLOW_PRIVATE_NETWORKS=true` (development only).

## Read-only vs. write access

| `readOnly` | Effect |
| --- | --- |
| `true` | Write operations refused; generator rejects write tools; read-only transactions |
| `false` | Write tools allowed (after approval); read tools still use read-only transactions |
