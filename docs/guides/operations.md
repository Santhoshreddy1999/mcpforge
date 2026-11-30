# Operations guide

How to deploy generated MCP servers, monitor the MCPForge platform, and manage the
regeneration lifecycle.

## Deploying generated servers

### Local (stdio)

```bash
cd my-server && pip install -e . && python -m my_server
```

### Docker

```bash
docker build -t my-server . && docker run --rm --env-file .env -p 8000:8000 my-server
```

The image uses a multi-stage build, runs as non-root, and has a `HEALTHCHECK` on `/healthz`.

### Docker Compose

```bash
cd my-server && cp .env.example .env
docker compose up -d                   # production
docker compose --profile dev up -d     # with dev fixtures
```

### Kubernetes

Generated manifests in `k8s/`: Deployment, Service, ConfigMap, Secret template, Ingress.

```bash
kubectl create namespace my-server
kubectl apply -f k8s/secret.yaml      # fill in real values first
kubectl apply -f k8s/
```

The Deployment uses `readOnlyRootFilesystem`, `runAsNonRoot`, probes on `/healthz` and `/readyz`.

## Health and readiness

| Endpoint | Purpose |
| --- | --- |
| `GET /healthz` | Server is running |
| `GET /readyz` | Server and integrations reachable |
| `GET /metrics` | Prometheus metrics |

### Prometheus metrics (generated servers)

```
mcp_tools_total{tool, status}
mcp_tool_duration_seconds{tool}
mcp_resources_total{resource, status}
mcp_errors_total{tool, code}
```

### Platform service metrics

| Service | Endpoint | Key metrics |
| --- | --- | --- |
| Backend | `/actuator/prometheus` | `mcpforge_executions_total`, `mcpforge_servers` |
| Generator | `/metrics` | generation counters |
| Runtime | `/metrics` | `mcpforge_runtime_servers`, `mcpforge_inspector_calls_total` |

## Running the MCPForge platform

### With Docker Compose

```bash
cp .env.example .env
# Set: MCPFORGE_JWT_SECRET, MCPFORGE_ENCRYPTION_KEY, POSTGRES_PASSWORD
# Optional: GENERATOR_INTERNAL_TOKEN, RUNTIME_INTERNAL_TOKEN
docker compose up -d
```

| Service | Port | Purpose |
| --- | --- | --- |
| `frontend` | 4310 | Angular dashboard |
| `backend` | 8090 | Management API |
| `generator` | 8091 | Code generation |
| `postgres` | 55432 | Platform database |
| `redis` | 56379 | Rate limiting |
| `prometheus` | 9391 | Metrics |
| `grafana` | 3301 | Dashboards |

### Without Docker

```bash
# 1. PostgreSQL 16 on localhost:5432
# 2. Backend
cd backend && MCPFORGE_DEMO_SEED=true ./mvnw spring-boot:run
# 3. Generator
cd generator && source .venv/bin/activate && mcpforge-gen serve
# 4. Frontend
cd frontend && npm ci && npm start    # http://localhost:4310
```

## Client configurations

Generated servers include client config snippets for Cursor, Claude Desktop, Claude Code,
VS Code, Windsurf and Codex. The platform also generates these from the UI.

## Regenerating safely

```bash
mcpforge-gen generate manifest.yaml -o ./my-server --dry-run   # preview changes
mcpforge-gen generate manifest.yaml -o ./my-server              # apply
```

The `mcpforge.json` file tracks generated file hashes. Hand edits are detected as conflicts.
Use `--force` to overwrite.

## Telemetry and execution logging

```yaml
observability:
  telemetry:
    enabled: true
```

When running in a sandbox, the runtime injects `MCPFORGE_TELEMETRY_URL`, `MCPFORGE_API_KEY`
and `MCPFORGE_SERVER_ID`. Execution logs appear in the Monitoring tab.

## Log management

Logs are redacted: credential values, bearer tokens and connection-string passwords are replaced
with `[REDACTED]`. Execution logs are retained for `MCPFORGE_EXECUTION_RETENTION_DAYS` (default
30). A nightly job at 03:17 UTC purges older records.
