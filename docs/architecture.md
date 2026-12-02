# MCPForge architecture

MCPForge is a platform for designing, generating, running, testing and deploying
[Model Context Protocol](https://modelcontextprotocol.io) servers. Users describe what a server
should do; MCPForge produces a complete, standalone project (source, tests, container image,
Kubernetes objects and client configuration) that runs without MCPForge.

## 1. Requirements analysis

| Area | Requirement | Where it is implemented |
| --- | --- | --- |
| Design | Visual and AI-assisted builders for tools, resources, prompts and integrations | `frontend/` builder, `generator/` AI workflow |
| Specification | One declarative, versioned description of a server | Manifest `mcpforge.dev/v1` (`generator/src/mcpforge_generator/manifest`, `shared/schemas`) |
| Generation | Complete Python and TypeScript servers using the official MCP SDKs; no placeholders reported as done | `generator/` targets |
| Integrations | REST/OpenAPI, PostgreSQL, MySQL, MongoDB, Redis, GitHub, GitLab, Jira, Slack, filesystem, LLMs | Manifest integrations + generated adapters; importers in `generator/` |
| Runtime | Run generated servers locally in isolated containers with limits | `mcp-runtime/` supervisor (Docker driver) |
| Testing | Interactive playground with protocol trace | `mcp-runtime/` inspector, `frontend/` playground |
| Distribution | Client configuration for Cursor, Claude Desktop, Claude Code, VS Code, Windsurf, Codex | `generator/` client config renderer |
| Deployment | Docker, Docker Compose, Kubernetes artifacts; managed Docker deployments | `generator/` deployment templates, `mcp-runtime/`, backend deployment manager |
| Operations | Executions, health, logs, errors, Prometheus metrics, Grafana dashboards | backend monitoring, `infrastructure/` |
| Governance | JWT, RBAC, project permissions, approvals, audit log, API keys, encrypted credentials | `backend/` |
| Multi-tenancy | Organizations own projects, credentials, keys and audit history | `backend/` |

Non-functional requirements: generated servers are independent of MCPForge; the management
backend never executes generated code; every write capability passes a human approval gate;
secrets never appear in manifests, generated source, images or logs; the platform works without
any LLM API key (an offline heuristic provider backs the AI features).

## 2. System context

```mermaid
flowchart LR
    dev([Developer]) -->|browser| fe[Frontend<br/>Angular]
    fe -->|REST /api/v1, JWT| be[Management API<br/>Spring Boot]
    be --> pg[(PostgreSQL)]
    be --> rd[(Redis)]
    be -->|internal token| gen[Generator<br/>FastAPI]
    be -->|internal token| rt[MCP Runtime<br/>FastAPI]
    gen -->|LLM APIs, optional| llm[(OpenAI / Anthropic / Gemini)]
    gen -->|read-only introspection| udb[(User databases<br/>and APIs)]
    rt -->|Docker API| dk[[Docker engine]]
    dk --> s1[Generated MCP server<br/>container]
    s1 -->|integrations| udb
    s1 -.->|optional telemetry, API key| be
    clients([Cursor / Claude / VS Code]) -->|Streamable HTTP or stdio| s1
    prom[Prometheus] --> be & gen & rt & s1
    graf[Grafana] --> prom
```

## 3. Components

| Component | Tech | Responsibility | Never does |
| --- | --- | --- | --- |
| `frontend/` | Angular, Signals, RxJS, Tailwind, Monaco | Dashboard, builders, playground, deployments, monitoring, assistant, settings | Talk to generator/runtime directly |
| `backend/` | Java 21, Spring Boot 3.5, Security, Data JPA, Flyway | Tenancy, auth, RBAC, persistence, approvals, credentials, orchestration, audit, monitoring aggregation | Execute generated code; return secret values |
| `generator/` | Python 3.12, Pydantic, Jinja2, FastAPI, LangChain/LangGraph | Manifest validation and linting, code generation, templates, OpenAPI import, DB introspection, AI spec and assistant | Persist state; run generated servers |
| `mcp-runtime/` | Python 3.12, FastAPI, Docker SDK, MCP Python SDK client | Build images, run containers with limits, health checks, logs, MCP inspector sessions with protocol trace | Store secrets on disk; expose containers publicly |
| `templates/` | Manifests | The 10 starter templates | — |
| `shared/` | JSON Schema, examples | Contracts shared by all services | — |
| `infrastructure/` | Docker Compose, Kubernetes, Prometheus, Grafana | Running the platform | — |

The generator and runtime are stateless with respect to tenancy: every request carries everything
it needs (manifest, files, credentials for the duration of one call). They are only reachable on
the internal network and require an `X-Internal-Token` shared secret.

## 4. The manifest-driven pipeline

```mermaid
flowchart TB
    subgraph authoring[Authoring]
      vb[Visual builder] --> tables[(Normalized tables:<br/>tools, resources, prompts,<br/>integrations, settings)]
      ai[AI builder<br/>LangGraph workflow] -->|draft manifest| review{Human review}
      oa[OpenAPI import] -->|suggested tools| review
      di[DB introspection<br/>read-only] -->|suggested tools| review
      tpl[Templates] --> tables
      review -->|accept| tables
    end
    tables -->|assemble| mf[Manifest]
    mf --> val[Schema validation<br/>+ semantic linter]
    val -->|errors block| stop([Fix issues])
    val --> norm[Normalize:<br/>annotations, approvals,<br/>egress allowlists]
    norm --> gate{Write tools<br/>approved?}
    gate -->|no: excluded<br/>and reported| render
    gate -->|yes| render[Render target:<br/>Python or TypeScript]
    render --> ver[(Immutable server version<br/>artifact + manifest hash)]
    ver --> approve{Version approved?}
    approve -->|sandbox run allowed| run[Runtime container]
    approve -->|required| deploy[Deployments]
```

Key properties:

* **Deterministic.** The same manifest always produces byte-identical output; versions store a
  manifest hash and the artifact.
* **Readable output.** Each tool becomes an explicit, documented function calling a small adapter
  layer that ships inside the project. There is no hidden runtime interpreting the manifest.
* **Standalone.** The generated project depends only on the official MCP SDK and the drivers its
  integrations need. `mcpforge.json` is included for regeneration but is not read at runtime.
* **Honest.** Unapproved write tools are excluded and listed in the README. A code handler marked
  `scaffold` produces a tool that returns a "not implemented" error, never fake data.

## 5. Generated server architecture (Python target)

```mermaid
flowchart LR
    t1[stdio] & t2[Streamable HTTP] --> srv[MCPServer<br/>server.py]
    t2 --> mw[Middleware:<br/>request size limit,<br/>trusted hosts,<br/>auth, rate limit]
    mw --> srv
    srv --> tools[tools/*.py<br/>one function per tool]
    srv --> res[resources.py]
    srv --> pr[prompts.py]
    tools --> guard[policy: scopes,<br/>timeouts, error mapping,<br/>metrics, audit log]
    guard --> ad[adapters/<br/>http, sql, mongo, redis,<br/>filesystem, llm]
    ad --> ext[(Integrations)]
    srv --> h[/healthz, /readyz, /metrics/]
```

The TypeScript target mirrors this layout with `@modelcontextprotocol/server`, `zod` schemas and
Node adapters.

## 6. Runtime isolation

The runtime launches every generated server in its own container:

* non-root user, read-only root filesystem with a small `tmpfs`, `cap_drop: ALL`,
  `no-new-privileges`, PID, memory and CPU limits;
* attached to a dedicated sandbox network; container ports are published on `127.0.0.1` only;
* credentials are injected as environment variables at start and are never written to images,
  build contexts, logs or the runtime's disk;
* images are built from the generated Dockerfile (multi-stage, pinned base image).

A `process` driver exists for development on machines without Docker. It is disabled unless
`RUNTIME_DRIVER=process` and `RUNTIME_ALLOW_UNSAFE_PROCESS_DRIVER=true` are both set, and the UI
labels such servers as unisolated.

## 7. Request flows

### Generate and run

```mermaid
sequenceDiagram
    actor U as User
    participant FE as Frontend
    participant BE as Backend
    participant G as Generator
    participant R as Runtime
    participant D as Docker
    U->>FE: Generate
    FE->>BE: POST /projects/{id}/generate
    BE->>BE: assemble manifest from tables
    BE->>G: POST /v1/generate (manifest)
    G-->>BE: files + lint report + summary
    BE->>BE: store server_version (zip, hash), audit
    BE-->>FE: ServerVersion
    U->>FE: Run
    FE->>BE: POST /projects/{id}/servers/start
    BE->>BE: resolve credentials (decrypt in memory)
    BE->>R: POST /v1/servers/{id}/start (artifact, env)
    R->>D: build image, run container with limits
    R-->>BE: 202 building
    loop status polling
      FE->>BE: GET /projects/{id}/servers/{sid}
      BE->>R: GET /v1/servers/{id}
    end
```

### Playground call

```mermaid
sequenceDiagram
    participant FE as Frontend
    participant BE as Backend
    participant R as Runtime inspector
    participant S as MCP server
    FE->>BE: POST /playground/sessions {serverId}
    BE->>R: POST /v1/inspector/sessions {target}
    R->>S: initialize / server/discover
    S-->>R: capabilities
    FE->>BE: POST /playground/sessions/{sid}/tools/call
    BE->>R: POST /v1/inspector/sessions/{sid}/call-tool
    R->>S: tools/call
    S-->>R: result
    R-->>BE: result + duration + trace ids
    BE->>BE: execution_logs (redacted)
    BE-->>FE: ExecutionResult
```

## 8. Data model

See [database.md](database.md) for the entity-relationship diagram and table notes, and
`backend/src/main/resources/db/migration` for the authoritative Flyway migrations.

## 9. Interfaces

* [Management API](api/management-api.md) — public REST API consumed by the frontend and by API keys.
* [Generator API](api/generator-api.md) — internal.
* [Runtime API](api/runtime-api.md) — internal.
* [Manifest reference](manifest-reference.md) — the `mcpforge.dev/v1` specification.

## 10. Technology choices

| Concern | Choice | Notes |
| --- | --- | --- |
| Frontend | Angular 22, TypeScript, Tailwind CSS 4, Signals, RxJS, Monaco Editor | Standalone components, zoneless change detection |
| Management API | Java 21, Spring Boot 3.5.x | Spring Boot 3.5 is the final 3.x line; [upgrade notes](roadmap.md#spring-boot-4) describe the move to Boot 4 |
| Persistence | PostgreSQL 16, Flyway, Spring Data JPA | jsonb for manifest fragments |
| Cache / rate limiting | Redis | Fixed-window counters with in-memory fallback |
| Generated Python servers | `mcp` 2.x (`MCPServer`), Pydantic 2 | Streamable HTTP, stdio, legacy SSE |
| Generated TypeScript servers | `@modelcontextprotocol/server` 2.x, zod 4 | Streamable HTTP, stdio |
| AI | LangChain + LangGraph; OpenAI, Anthropic, Gemini; offline heuristic provider | Provider-agnostic interface |
| Observability | Micrometer/Actuator, `prometheus-client`, Prometheus, Grafana | Dashboards provisioned from `infrastructure/grafana` |
| Testing | JUnit 5, Mockito, pytest, vitest, Playwright, MCP Inspector | Generated projects ship with their own tests |
