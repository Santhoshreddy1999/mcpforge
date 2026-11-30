# MCPForge Runtime

FastAPI service that builds and supervises generated MCP servers and hosts MCP inspector sessions.

## Quick Start

```bash
# Install dependencies (requires uv)
export PATH="$HOME/.local/bin:$PATH"
uv sync

# Run locally
uv run mcpforge-runtime
```

The service starts on port 8092 by default.

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `RUNTIME_INTERNAL_TOKEN` | _(none)_ | When set, requires `X-Internal-Token` header on all requests except `/healthz` and `/metrics` |
| `RUNTIME_DRIVER` | `docker` | Driver to use: `docker` or `process` |
| `RUNTIME_SANDBOX_NETWORK` | `mcpforge-sandbox` | Docker network for sandboxed containers |
| `RUNTIME_DEFAULT_MEMORY_MB` | `512` | Default memory limit for containers |
| `RUNTIME_DEFAULT_CPUS` | `1.0` | Default CPU limit for containers |
| `RUNTIME_ALLOW_UNSAFE_PROCESS_DRIVER` | `false` | Must be `true` to use the process driver |
| `PORT` | `8092` | Listen port |
| `LOG_LEVEL` | `INFO` | Logging level |

## Docker

```bash
docker build -t mcpforge-runtime .
docker run -p 8092:8092 \
  -v /var/run/docker.sock:/var/run/docker.sock \
  -e RUNTIME_INTERNAL_TOKEN=changeme \
  mcpforge-runtime
```

## Running Tests

```bash
uv run pytest tests/ -v
```

## API

See [docs/api/runtime-api.md](../docs/api/runtime-api.md) for the full API specification.

### Key Endpoints

- `GET /healthz` — health check
- `GET /metrics` — Prometheus metrics
- `GET /v1/servers` — list managed servers
- `POST /v1/servers/{id}/start` — start a server from an artifact
- `POST /v1/servers/{id}/stop` — stop a server
- `POST /v1/servers/{id}/restart` — restart a server
- `DELETE /v1/servers/{id}` — delete a server
- `GET /v1/servers/{id}/logs` — fetch server logs
- `POST /v1/inspector/sessions` — create an inspector session
- `GET /v1/inspector/sessions/{sid}/catalog` — list tools/resources/prompts
- `POST /v1/inspector/sessions/{sid}/call-tool` — call an MCP tool
- `DELETE /v1/inspector/sessions/{sid}` — close an inspector session
