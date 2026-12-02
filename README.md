# MCPForge

**Universal MCP Builder & Management Platform** — design, generate, run, test and deploy
[Model Context Protocol](https://modelcontextprotocol.io/) servers from a single YAML manifest.

## Architecture

```mermaid
flowchart LR
  subgraph Platform
    FE[Frontend\nAngular :4310]
    BE[Backend\nSpring Boot :8090]
    GEN[Generator\nFastAPI :8091]
    RT[Runtime\nFastAPI :8092]
    PG[(PostgreSQL)]
    RD[(Redis)]
  end
  FE --> BE --> GEN
  BE --> RT
  BE --> PG
  BE --> RD
  RT -->|starts / inspects| MCP[Generated MCP Server]
```

| Component | Stack | Port |
| --- | --- | --- |
| **Frontend** | Angular 22 / Nginx | 4310 |
| **Backend** | Java 21 / Spring Boot 3.5 | 8090 |
| **Generator** | Python 3.12 / FastAPI | 8091 |
| **Runtime** | Python 3.12 / FastAPI / Docker | 8092 |
| **PostgreSQL** | 16 | 55432 (Compose) |
| **Redis** | 7 | 56379 (Compose) |
| **Prometheus** | 2 | 9391 (Compose) |
| **Grafana** | 11 | 3301 (Compose) |

## Quick start

### Path A — Generate from a template (no platform needed)

```bash
cd generator && pip install uv && uv sync --group dev
source .venv/bin/activate

mcpforge-gen templates list
mcpforge-gen templates init rest-api -o manifest.yaml
mcpforge-gen generate manifest.yaml -o ./my-server

cd my-server && pip install -e ".[dev]" && pytest
python -m my_server                          # stdio
MCP_TRANSPORT=streamable-http python -m my_server   # HTTP on :8000
```

### Path B — Full platform with Docker Compose

```bash
cp .env.example .env
# Set MCPFORGE_JWT_SECRET, MCPFORGE_ENCRYPTION_KEY, POSTGRES_PASSWORD
docker compose up -d --build
open http://localhost:4310
```

### Path C — Run components locally

```bash
# Terminal 1 — Backend (needs PostgreSQL on :5432)
cd backend && MCPFORGE_DEMO_SEED=true ./mvnw spring-boot:run

# Terminal 2 — Generator
cd generator && source .venv/bin/activate && mcpforge-gen serve

# Terminal 3 — Frontend
cd frontend && npm ci && npm start
open http://localhost:4310
```

## Templates

| Template | Type | Difficulty |
| --- | --- | --- |
| `rest-api` | REST proxy (JSONPlaceholder) | beginner |
| `postgres-database` | PostgreSQL read/write | beginner |
| `mysql-database` | MySQL read/write | beginner |
| `mongodb-database` | MongoDB knowledge base | intermediate |
| `filesystem-notes` | Markdown note-taking | intermediate |
| `github` | GitHub REST API | intermediate |

```bash
mcpforge-gen templates init <template-id> -o manifest.yaml
```

## Repository layout

```
├── backend/        Java 21 / Spring Boot — management API, auth, project lifecycle
├── frontend/       Angular 22 — dashboard, manifest editor, playground
├── generator/      Python 3.12 — CLI + HTTP service: validate, generate, import, draft
├── mcp-runtime/    Python 3.12 — server lifecycle, Docker isolation, MCP inspector
├── shared/         JSON Schema, example manifests
├── templates/      Built-in project templates (6)
├── docs/           Architecture, database, API references, guides
├── docker-compose.yml
├── Makefile
└── .env.example
```

## Documentation

| Document | Description |
| --- | --- |
| [Getting started](docs/getting-started.md) | Prerequisites, install, generate, run, wire into Cursor |
| [Create your first server](docs/guides/create-your-first-server.md) | Manifest anatomy, handler types, templating, test loop |
| [Configure integrations](docs/guides/configure-integrations.md) | REST, SQL, MongoDB, Redis, filesystem, LLM, auth, secrets |
| [Operations](docs/guides/operations.md) | Deploy, health, metrics, client configs, regeneration |
| [Manifest reference](docs/manifest-reference.md) | Every field, enum, type and default |
| [Security](docs/security.md) | Approvals, SSRF, injection, isolation, credential handling |
| [Architecture](docs/architecture.md) | System design, data flow, runtime model |
| [Database](docs/database.md) | ER diagram, table definitions, indexes |
| [Diagrams](docs/diagrams.md) | UML class, state and sequence diagrams (Mermaid) |
| [Generator API](docs/api/generator-api.md) | Internal FastAPI endpoints |
| [Management API](docs/api/management-api.md) | Public REST API |
| [Runtime API](docs/api/runtime-api.md) | Server lifecycle, inspector sessions |
| [Generator CLI](generator/README.md) | Full `mcpforge-gen` command reference |

## Security highlights

- **Approval gates**: write and destructive tools require human approval before code generation.
- **No secrets in source**: credentials are environment variables, encrypted at rest (AES-256-GCM).
- **SSRF protection**: outbound URLs are resolved and checked against private/loopback ranges.
- **SQL injection prevention**: all database queries use parameterized statements.
- **Runtime isolation**: generated servers run in rootless containers with no capabilities.

See [Security](docs/security.md) for the full model.

## License

See [LICENSE](LICENSE).
