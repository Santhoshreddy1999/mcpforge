# Create your first MCP server

This guide explains how to design a custom MCP server from scratch using the MCPForge manifest
format, generate it, test it and iterate.

## The manifest

Every MCPForge server starts as a YAML (or JSON) manifest. The manifest describes **what** the
server does; the generator produces **how** -- source code, tests, Dockerfiles, client
configurations.

### Minimal manifest

```yaml
apiVersion: mcpforge.dev/v1
kind: MCPServer
metadata:
  name: my-server
  displayName: My Server
  description: A short description of what this server does.
  version: 0.1.0
runtime:
  language: python         # or typescript
  transports: [stdio, streamable-http]
tools:
  - name: hello
    description: Returns a greeting.
    input:
      type: object
      properties:
        name: { type: string, description: Your name. }
      required: [name]
    handler:
      type: static
      value: "Hello, {name}!"
```

### Full manifest anatomy

| Section | Purpose |
| --- | --- |
| `apiVersion` / `kind` | Always `mcpforge.dev/v1` / `MCPServer` |
| `metadata` | Name, display name, description, version, domain, tags |
| `runtime` | Language (`python` or `typescript`), transports, HTTP settings |
| `auth` | Authentication: `none`, `api_key` or `oauth2` |
| `integrations` | REST APIs, databases, filesystem, LLM connections |
| `tools` | The capabilities the server exposes to AI clients |
| `resources` | Static or dynamic data the server serves |
| `prompts` | Reusable prompt templates with arguments |
| `env` | Custom environment variables |
| `security` | Egress allowlist, rate limits, request size |
| `observability` | Metrics, log level, telemetry |
| `deployment` | Target (Docker, K8s), image repository, replicas |
| `devFixtures` | Sample data for local development |

See [Manifest reference](../manifest-reference.md) for every field, enum and default.

## Handler types

The `handler` on each tool tells the generator what code to produce:

| Type | What it does | Needs integration? |
| --- | --- | --- |
| `http` | Makes an HTTP request to a REST integration | Yes (`rest`) |
| `sql` | Executes a parameterized SQL statement | Yes (`postgres` or `mysql`) |
| `mongo` | Runs a MongoDB operation | Yes (`mongodb`) |
| `redis` | Executes a Redis command | Yes (`redis`) |
| `filesystem` | Reads, writes, lists or searches files in a sandboxed directory | Yes (`filesystem`) |
| `llm` | Calls an LLM provider | Yes (`llm`) |
| `static` | Returns a fixed value (string, object, array) | No |
| `code` | Custom handler code you write directly in the manifest | No |

### http handler

```yaml
handler:
  type: http
  integration: my_api
  method: GET
  path: /users/{user_id}
  query:
    page: '{page}'
    limit: '{limit}'
  body:
    name: '{name}'
    email: '{email}'
  responsePath: data.users
  responseDefault: []
  errorMessages:
    404: "User not found. Check the user_id."
    403: "Access denied. The API key may lack permission."
```

### sql handler

```yaml
handler:
  type: sql
  integration: my_db
  statement: |
    SELECT p.id, p.name, SUM(s.quantity) AS total_stock
    FROM products p LEFT JOIN stock_levels s ON s.product_id = p.id
    WHERE (:category IS NULL OR p.category = :category)
    GROUP BY p.id ORDER BY p.name LIMIT :limit
  mode: query
  requireMatch: false
```

Parameters use `:param` syntax and are always bound as query parameters -- never interpolated.

### mongo handler

```yaml
handler:
  type: mongo
  integration: my_mongo_db
  collection: articles
  operation: find
  filter: { status: published, $text: { $search: '{query}' } }
  projection: { body: 0 }
  sort: { published_at: -1 }
  limit: '{limit}'
```

### static and code handlers

```yaml
# static: returns a fixed value
handler:
  type: static
  value: { message: "Fixed response", version: 1 }

# code: custom inline logic
handler:
  type: code
  language: python
  source: |
    return {"greeting": f"Hello, {args['name']}!"}
```

When `scaffold: true` on a code handler, the generated function returns "not implemented" so you
can fill in the body after generation.

## Templating syntax

| Syntax | Meaning |
| --- | --- |
| `{param}` | Required argument; fails if not provided |
| `{?...text with {param}...}` | Optional segment; omitted when `param` is absent |
| `'{param}'` | String-typed in JSON contexts |
| `:param` | SQL named parameter (bound, never interpolated) |
| `{{param}}` | Prompt template variable |

### Built-in variables

| Variable | Value |
| --- | --- |
| `{$now}` | Current UTC datetime |
| `{$today}` | Current UTC date |
| `{$time}` | Current UTC time |
| `{$principal}` | Authenticated user identity |

## Operations and approvals

| Operation | Approval required | What it means |
| --- | --- | --- |
| `read` | No | Only reads data |
| `write` | Yes | Creates or modifies data |
| `destructive` | Yes | Deletes data or has irreversible effects |

Unapproved tools are excluded from generated code and listed in the project README.

### Scopes

Tools can require scopes, enforced when the server uses `api_key` or `oauth2` auth:

```yaml
tools:
  - name: delete_record
    operation: destructive
    access:
      scopes: [records:delete]
```

Over HTTP, scopes are assigned per API key in `MCP_API_KEYS`. Over stdio, `MCP_LOCAL_SCOPES`
controls the local user's scopes (default `*`).

## The validate, generate, test, deploy loop

### 1. Validate

```bash
mcpforge-gen validate manifest.yaml
```

### 2. Generate

```bash
mcpforge-gen generate manifest.yaml -o ./my-server
```

### 3. Test

```bash
cd my-server && pip install -e ".[dev]" && pytest
```

### 4. Regenerate safely

```bash
mcpforge-gen generate manifest.yaml -o ./my-server --dry-run   # preview
mcpforge-gen generate manifest.yaml -o ./my-server              # apply
mcpforge-gen generate manifest.yaml -o ./my-server --force      # overwrite hand edits
```

### 5. Deploy

```bash
docker build -t my-server . && docker run -p 8000:8000 --env-file .env my-server
```

See the [operations guide](operations.md) for Kubernetes, health checks and monitoring.
