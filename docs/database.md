# Database design

PostgreSQL 16, migrated by Flyway (`backend/src/main/resources/db/migration`). The schema is
normalized around organizations and projects; manifest fragments that have no relational use
(handler definitions, JSON Schemas, settings) are stored as `jsonb` next to denormalized columns
used for filtering and constraints.

```mermaid
erDiagram
    organizations ||--o{ organization_members : has
    users ||--o{ organization_members : joins
    users ||--o{ refresh_tokens : owns
    organizations ||--o{ projects : owns
    projects ||--o{ project_permissions : grants
    users ||--o{ project_permissions : receives
    projects ||--o{ project_environments : configures
    projects ||--o{ integrations : uses
    integrations ||--o| api_connections : "rest details"
    integrations ||--o| database_connections : "db details"
    organizations ||--o{ credentials : stores
    projects ||--o{ credentials : scopes
    projects ||--o{ tools : defines
    tools ||--o{ tool_revisions : history
    projects ||--o{ resources : defines
    projects ||--o{ prompts : defines
    projects ||--o{ server_versions : generates
    projects ||--o{ mcp_servers : runs
    server_versions ||--o{ mcp_servers : "current version"
    projects ||--o{ deployments : deploys
    server_versions ||--o{ deployments : "deployed version"
    mcp_servers ||--o{ deployments : targets
    projects ||--o| repository_links : "pushes to"
    credentials ||--o{ repository_links : authenticates
    organizations ||--o{ api_keys : issues
    projects ||--o{ api_keys : scopes
    projects ||--o{ execution_logs : records
    mcp_servers ||--o{ execution_logs : emits
    organizations ||--o{ audit_logs : records
    organizations ||--o{ ai_generations : records

    projects {
        uuid id PK
        uuid organization_id FK
        varchar slug "unique per org"
        varchar language "python | typescript"
        varchar status "DRAFT | ACTIVE | ARCHIVED"
        jsonb settings "runtime, auth, env, security, observability, deployment"
        int version "optimistic lock"
    }
    tools {
        uuid id PK
        uuid project_id FK
        varchar name "unique per project"
        varchar operation "read | write | destructive"
        varchar approval_status "not_required | pending | approved | rejected"
        jsonb spec "manifest tool object"
        int revision
    }
    server_versions {
        uuid id PK
        int version_number "unique per project"
        jsonb manifest "immutable snapshot"
        varchar manifest_hash
        bytea artifact "zip of generated project"
        varchar status "GENERATED | APPROVED | REJECTED | SUPERSEDED"
    }
    credentials {
        uuid id PK
        varchar env_var
        varchar provider "ENCRYPTED | EXTERNAL"
        bytea ciphertext "AES-256-GCM"
        varchar external_ref
    }
```

## Mapping to the requested entities

| Entity | Table(s) |
| --- | --- |
| Users | `users`, `refresh_tokens` |
| Organizations | `organizations`, `organization_members` |
| Projects | `projects`, `project_environments` |
| MCP Servers | `mcp_servers` |
| Server Versions | `server_versions` |
| Tools | `tools`, `tool_revisions` |
| Resources | `resources` |
| Prompts | `prompts` |
| Integrations | `integrations` |
| API Connections | `api_connections` |
| Database Connections | `database_connections` |
| Credential References | `credentials` (encrypted value or external reference) |
| Deployments | `deployments`, `repository_links` |
| Execution Logs | `execution_logs` |
| Audit Logs | `audit_logs` (append-only trigger) |
| AI Generation History | `ai_generations` |
| Project Permissions | `project_permissions` |
| Project API keys | `api_keys` |

## Integrity rules

* A write or destructive tool can never have `approval_status = 'not_required'` (CHECK).
* Credentials hold either ciphertext + nonce or an external reference, never both missing (CHECK).
* Audit rows cannot be modified except for FK cascades nulling `project_id`/`actor_id` (trigger).
* Names and keys used in generated code are constrained by the same patterns as the manifest.
* Deleting a project cascades to its tools, versions, servers, deployments, credentials and logs;
  audit rows survive with `project_id` cleared.

## Indexing

Listing queries are covered by composite indexes ordered the way the UI sorts: projects by
`(organization_id, updated_at DESC)`, executions by `(project_id, created_at DESC)` with a partial
index for failures, audit events by `(organization_id, created_at DESC)`. Execution logs are the
only high-volume table; retention is enforced by a scheduled job (`MCPFORGE_EXECUTION_RETENTION_DAYS`,
default 30).

## Transactions

Manifest replacement (`PUT /projects/{id}/manifest`), bulk tool import, project cloning and
version generation each run in a single transaction. Project updates use optimistic locking via
`projects.version`.
