-- MCPForge management database, schema version 1.
-- Conventions: UUID primary keys (gen_random_uuid, PostgreSQL 13+), timestamptz everywhere,
-- enumerations as CHECK-constrained varchar (mapped with @Enumerated(STRING)), JSON documents as jsonb.

-- ---------------------------------------------------------------------------------------
-- Identity and tenancy
-- ---------------------------------------------------------------------------------------

CREATE TABLE organizations (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name        varchar(120) NOT NULL,
    slug        varchar(64)  NOT NULL UNIQUE,
    plan        varchar(20)  NOT NULL DEFAULT 'FREE' CHECK (plan IN ('FREE', 'TEAM', 'ENTERPRISE')),
    created_at  timestamptz  NOT NULL DEFAULT now(),
    updated_at  timestamptz  NOT NULL DEFAULT now()
);

CREATE TABLE users (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    email          varchar(320) NOT NULL,
    display_name   varchar(120) NOT NULL,
    password_hash  varchar(100) NOT NULL,
    status         varchar(20)  NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'DISABLED')),
    failed_logins  integer      NOT NULL DEFAULT 0,
    locked_until   timestamptz,
    last_login_at  timestamptz,
    created_at     timestamptz  NOT NULL DEFAULT now(),
    updated_at     timestamptz  NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX ux_users_email ON users (lower(email));

CREATE TABLE organization_members (
    organization_id uuid        NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
    user_id         uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    role            varchar(20) NOT NULL CHECK (role IN ('OWNER', 'ADMIN', 'DEVELOPER', 'VIEWER')),
    created_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, user_id)
);
CREATE INDEX ix_org_members_user ON organization_members (user_id);

CREATE TABLE refresh_tokens (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     uuid         NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    token_hash  varchar(64)  NOT NULL UNIQUE,
    family_id   uuid         NOT NULL,
    expires_at  timestamptz  NOT NULL,
    revoked_at  timestamptz,
    replaced_by uuid,
    user_agent  varchar(300),
    ip_address  varchar(64),
    created_at  timestamptz  NOT NULL DEFAULT now()
);
CREATE INDEX ix_refresh_tokens_user ON refresh_tokens (user_id);
CREATE INDEX ix_refresh_tokens_family ON refresh_tokens (family_id);

-- ---------------------------------------------------------------------------------------
-- Projects
-- ---------------------------------------------------------------------------------------

CREATE TABLE projects (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid         NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
    name             varchar(120) NOT NULL,
    slug             varchar(64)  NOT NULL,
    description      text         NOT NULL DEFAULT '',
    domain           varchar(120),
    language         varchar(20)  NOT NULL DEFAULT 'python' CHECK (language IN ('python', 'typescript')),
    status           varchar(20)  NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'ACTIVE', 'ARCHIVED')),
    template_id      varchar(64),
    -- Manifest sections that are not normalized into their own tables: metadata extras, runtime,
    -- auth, env, security, observability, deployment and devFixtures (camelCase manifest JSON).
    settings         jsonb        NOT NULL DEFAULT '{}'::jsonb,
    version          integer      NOT NULL DEFAULT 0,
    created_by       uuid         REFERENCES users (id) ON DELETE SET NULL,
    created_at       timestamptz  NOT NULL DEFAULT now(),
    updated_at       timestamptz  NOT NULL DEFAULT now(),
    archived_at      timestamptz,
    UNIQUE (organization_id, slug)
);
CREATE INDEX ix_projects_org_updated ON projects (organization_id, updated_at DESC);
CREATE INDEX ix_projects_org_status ON projects (organization_id, status);

CREATE TABLE project_permissions (
    project_id  uuid        NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    user_id     uuid        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    role        varchar(20) NOT NULL CHECK (role IN ('ADMIN', 'EDITOR', 'OPERATOR', 'VIEWER')),
    granted_by  uuid        REFERENCES users (id) ON DELETE SET NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (project_id, user_id)
);
CREATE INDEX ix_project_permissions_user ON project_permissions (user_id);

CREATE TABLE project_environments (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id  uuid        NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    name        varchar(40) NOT NULL CHECK (name ~ '^[a-z][a-z0-9-]{0,39}$'),
    -- Non-secret variables only; secrets live in credentials.
    variables   jsonb       NOT NULL DEFAULT '{}'::jsonb,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (project_id, name)
);

-- ---------------------------------------------------------------------------------------
-- Integrations (REST APIs and databases) and credential references
-- ---------------------------------------------------------------------------------------

CREATE TABLE integrations (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id      uuid         NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    key             varchar(64)  NOT NULL CHECK (key ~ '^[a-z][a-z0-9_]{0,63}$'),
    type            varchar(20)  NOT NULL CHECK (type IN ('rest', 'postgres', 'mysql', 'mongodb', 'redis', 'filesystem', 'llm')),
    name            varchar(120) NOT NULL,
    description     text,
    read_only       boolean      NOT NULL DEFAULT true,
    -- Full manifest integration object (camelCase). Never contains secret values.
    config          jsonb        NOT NULL,
    status          varchar(20)  NOT NULL DEFAULT 'UNVERIFIED' CHECK (status IN ('UNVERIFIED', 'OK', 'ERROR')),
    status_message  text,
    last_tested_at  timestamptz,
    position        integer      NOT NULL DEFAULT 0,
    created_at      timestamptz  NOT NULL DEFAULT now(),
    updated_at      timestamptz  NOT NULL DEFAULT now(),
    UNIQUE (project_id, key)
);

CREATE TABLE api_connections (
    integration_id  uuid PRIMARY KEY REFERENCES integrations (id) ON DELETE CASCADE,
    base_url        varchar(2048) NOT NULL,
    preset          varchar(20)   NOT NULL DEFAULT 'generic',
    auth_type       varchar(40)   NOT NULL DEFAULT 'none',
    allowed_hosts   jsonb         NOT NULL DEFAULT '[]'::jsonb,
    openapi_title   varchar(200),
    openapi_version varchar(40),
    openapi_source  varchar(2048),
    operation_count integer,
    updated_at      timestamptz   NOT NULL DEFAULT now()
);

CREATE TABLE database_connections (
    integration_id    uuid PRIMARY KEY REFERENCES integrations (id) ON DELETE CASCADE,
    engine            varchar(20)  NOT NULL CHECK (engine IN ('postgres', 'mysql', 'mongodb', 'redis')),
    database_name     varchar(128),
    default_schema    varchar(63),
    read_only         boolean      NOT NULL DEFAULT true,
    schema_snapshot   jsonb,
    introspected_at   timestamptz,
    updated_at        timestamptz  NOT NULL DEFAULT now()
);

CREATE TABLE credentials (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid         NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
    project_id       uuid         REFERENCES projects (id) ON DELETE CASCADE,
    environment      varchar(40),
    name             varchar(120) NOT NULL,
    env_var          varchar(100) NOT NULL CHECK (env_var ~ '^[A-Z][A-Z0-9_]{0,99}$'),
    provider         varchar(20)  NOT NULL CHECK (provider IN ('ENCRYPTED', 'EXTERNAL')),
    -- AES-256-GCM ciphertext and nonce; only for provider ENCRYPTED. Never returned by the API.
    ciphertext       bytea,
    nonce            bytea,
    key_version      integer,
    -- Reference to an external secret store, e.g. "k8s:mcp-secrets/BIKES_DB_DSN" or "vault:kv/data/app#dsn".
    external_ref     varchar(500),
    fingerprint      varchar(16),
    last4            varchar(4),
    created_by       uuid         REFERENCES users (id) ON DELETE SET NULL,
    created_at       timestamptz  NOT NULL DEFAULT now(),
    updated_at       timestamptz  NOT NULL DEFAULT now(),
    rotated_at       timestamptz,
    CHECK ((provider = 'ENCRYPTED' AND ciphertext IS NOT NULL AND nonce IS NOT NULL)
        OR (provider = 'EXTERNAL' AND external_ref IS NOT NULL))
);
CREATE UNIQUE INDEX ux_credentials_scope
    ON credentials (organization_id, coalesce(project_id, '00000000-0000-0000-0000-000000000000'::uuid),
                    coalesce(environment, ''), env_var);

-- ---------------------------------------------------------------------------------------
-- MCP capabilities: tools, resources, prompts
-- ---------------------------------------------------------------------------------------

CREATE TABLE tools (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id        uuid          NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    name              varchar(64)   NOT NULL CHECK (name ~ '^[a-z][a-z0-9_]{0,63}$'),
    title             varchar(120),
    description       text          NOT NULL,
    enabled           boolean       NOT NULL DEFAULT true,
    operation         varchar(20)   NOT NULL DEFAULT 'read' CHECK (operation IN ('read', 'write', 'destructive')),
    approval_status   varchar(20)   NOT NULL DEFAULT 'not_required'
                      CHECK (approval_status IN ('not_required', 'pending', 'approved', 'rejected')),
    approved_by       uuid          REFERENCES users (id) ON DELETE SET NULL,
    approved_at       timestamptz,
    approval_note     text,
    handler_type      varchar(20)   NOT NULL,
    integration_key   varchar(64),
    -- Full manifest tool object (camelCase); the columns above are denormalized for querying.
    spec              jsonb         NOT NULL,
    version           varchar(40)   NOT NULL DEFAULT '1.0.0',
    revision          integer       NOT NULL DEFAULT 1,
    position          integer       NOT NULL DEFAULT 0,
    created_by        uuid          REFERENCES users (id) ON DELETE SET NULL,
    created_at        timestamptz   NOT NULL DEFAULT now(),
    updated_at        timestamptz   NOT NULL DEFAULT now(),
    UNIQUE (project_id, name),
    CHECK (operation = 'read' OR approval_status <> 'not_required')
);
CREATE INDEX ix_tools_project_position ON tools (project_id, position);

CREATE TABLE tool_revisions (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tool_id     uuid        NOT NULL REFERENCES tools (id) ON DELETE CASCADE,
    revision    integer     NOT NULL,
    spec        jsonb       NOT NULL,
    change_note varchar(500),
    created_by  uuid        REFERENCES users (id) ON DELETE SET NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (tool_id, revision)
);

CREATE TABLE resources (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id  uuid         NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    name        varchar(64)  NOT NULL CHECK (name ~ '^[a-z][a-z0-9_]{0,63}$'),
    uri         varchar(500) NOT NULL,
    title       varchar(120),
    description text         NOT NULL DEFAULT '',
    mime_type   varchar(100) NOT NULL DEFAULT 'application/json',
    enabled     boolean      NOT NULL DEFAULT true,
    spec        jsonb        NOT NULL,
    position    integer      NOT NULL DEFAULT 0,
    created_at  timestamptz  NOT NULL DEFAULT now(),
    updated_at  timestamptz  NOT NULL DEFAULT now(),
    UNIQUE (project_id, name),
    UNIQUE (project_id, uri)
);

CREATE TABLE prompts (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id  uuid         NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    name        varchar(64)  NOT NULL CHECK (name ~ '^[a-z][a-z0-9_]{0,63}$'),
    title       varchar(120),
    description text         NOT NULL DEFAULT '',
    enabled     boolean      NOT NULL DEFAULT true,
    spec        jsonb        NOT NULL,
    position    integer      NOT NULL DEFAULT 0,
    created_at  timestamptz  NOT NULL DEFAULT now(),
    updated_at  timestamptz  NOT NULL DEFAULT now(),
    UNIQUE (project_id, name)
);

-- ---------------------------------------------------------------------------------------
-- Generated servers, versions and deployments
-- ---------------------------------------------------------------------------------------

CREATE TABLE server_versions (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id      uuid         NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    version_number  integer      NOT NULL,
    semver          varchar(40)  NOT NULL,
    language        varchar(20)  NOT NULL,
    manifest        jsonb        NOT NULL,
    manifest_hash   varchar(64)  NOT NULL,
    lint_report     jsonb        NOT NULL DEFAULT '{}'::jsonb,
    file_index      jsonb        NOT NULL DEFAULT '[]'::jsonb,
    artifact        bytea        NOT NULL,
    artifact_size   integer      NOT NULL,
    tool_count      integer      NOT NULL DEFAULT 0,
    status          varchar(20)  NOT NULL DEFAULT 'GENERATED'
                    CHECK (status IN ('GENERATED', 'APPROVED', 'REJECTED', 'SUPERSEDED')),
    changelog       text,
    approved_by     uuid         REFERENCES users (id) ON DELETE SET NULL,
    approved_at     timestamptz,
    approval_note   text,
    created_by      uuid         REFERENCES users (id) ON DELETE SET NULL,
    created_at      timestamptz  NOT NULL DEFAULT now(),
    UNIQUE (project_id, version_number)
);
CREATE INDEX ix_server_versions_project ON server_versions (project_id, version_number DESC);

CREATE TABLE mcp_servers (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id         uuid         NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    environment        varchar(40)  NOT NULL DEFAULT 'development',
    name               varchar(120) NOT NULL,
    status             varchar(20)  NOT NULL DEFAULT 'STOPPED'
                       CHECK (status IN ('STOPPED', 'BUILDING', 'STARTING', 'RUNNING', 'UNHEALTHY', 'FAILED', 'STOPPING')),
    current_version_id uuid         REFERENCES server_versions (id) ON DELETE SET NULL,
    transport          varchar(20)  NOT NULL DEFAULT 'streamable-http',
    endpoint_url       varchar(500),
    internal_url       varchar(500),
    container_id       varchar(100),
    health_status      varchar(20)  NOT NULL DEFAULT 'UNKNOWN' CHECK (health_status IN ('UNKNOWN', 'HEALTHY', 'UNHEALTHY')),
    last_health_at     timestamptz,
    last_error         text,
    started_at         timestamptz,
    stopped_at         timestamptz,
    created_at         timestamptz  NOT NULL DEFAULT now(),
    updated_at         timestamptz  NOT NULL DEFAULT now(),
    UNIQUE (project_id, environment)
);
CREATE INDEX ix_mcp_servers_status ON mcp_servers (status);

CREATE TABLE deployments (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id    uuid         NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    server_id     uuid         REFERENCES mcp_servers (id) ON DELETE SET NULL,
    version_id    uuid         NOT NULL REFERENCES server_versions (id) ON DELETE RESTRICT,
    target        varchar(20)  NOT NULL CHECK (target IN ('local', 'docker', 'docker-compose', 'kubernetes')),
    environment   varchar(40)  NOT NULL DEFAULT 'development',
    status        varchar(20)  NOT NULL DEFAULT 'PENDING'
                  CHECK (status IN ('PENDING', 'BUILDING', 'DEPLOYING', 'RUNNING', 'ARTIFACTS_READY', 'FAILED', 'STOPPED', 'SUPERSEDED')),
    image_ref     varchar(300),
    endpoint_url  varchar(500),
    config        jsonb        NOT NULL DEFAULT '{}'::jsonb,
    log           text         NOT NULL DEFAULT '',
    error         text,
    requested_by  uuid         REFERENCES users (id) ON DELETE SET NULL,
    started_at    timestamptz,
    finished_at   timestamptz,
    created_at    timestamptz  NOT NULL DEFAULT now(),
    updated_at    timestamptz  NOT NULL DEFAULT now()
);
CREATE INDEX ix_deployments_project ON deployments (project_id, created_at DESC);

CREATE TABLE repository_links (
    project_id      uuid PRIMARY KEY REFERENCES projects (id) ON DELETE CASCADE,
    provider        varchar(20)  NOT NULL DEFAULT 'github' CHECK (provider IN ('github')),
    repository      varchar(200) NOT NULL CHECK (repository ~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'),
    branch          varchar(200) NOT NULL DEFAULT 'main',
    directory       varchar(300) NOT NULL DEFAULT '',
    credential_id   uuid         REFERENCES credentials (id) ON DELETE SET NULL,
    last_commit_sha varchar(64),
    last_pushed_at  timestamptz,
    created_at      timestamptz  NOT NULL DEFAULT now(),
    updated_at      timestamptz  NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------------------
-- API keys, executions, audit and AI history
-- ---------------------------------------------------------------------------------------

CREATE TABLE api_keys (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid         NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
    project_id       uuid         REFERENCES projects (id) ON DELETE CASCADE,
    name             varchar(120) NOT NULL,
    prefix           varchar(16)  NOT NULL UNIQUE,
    key_hash         varchar(64)  NOT NULL UNIQUE,
    scopes           jsonb        NOT NULL DEFAULT '[]'::jsonb,
    system_managed   boolean      NOT NULL DEFAULT false,
    last_used_at     timestamptz,
    expires_at       timestamptz,
    revoked_at       timestamptz,
    created_by       uuid         REFERENCES users (id) ON DELETE SET NULL,
    created_at       timestamptz  NOT NULL DEFAULT now()
);
CREATE INDEX ix_api_keys_project ON api_keys (project_id);

CREATE TABLE execution_logs (
    id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    project_id      uuid         NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
    server_id       uuid         REFERENCES mcp_servers (id) ON DELETE SET NULL,
    kind            varchar(20)  NOT NULL DEFAULT 'tool' CHECK (kind IN ('tool', 'resource', 'prompt')),
    target          varchar(500) NOT NULL,
    status          varchar(20)  NOT NULL CHECK (status IN ('SUCCESS', 'ERROR', 'DENIED', 'TIMEOUT')),
    duration_ms     integer      NOT NULL DEFAULT 0,
    error_code      varchar(64),
    error_message   varchar(2000),
    request_bytes   integer,
    response_bytes  integer,
    principal       varchar(200),
    source          varchar(20)  NOT NULL DEFAULT 'runtime' CHECK (source IN ('playground', 'runtime', 'telemetry', 'test')),
    -- Redacted, truncated argument preview. Secret-looking keys are masked before storage.
    arguments_preview jsonb,
    trace_id        varchar(64),
    created_at      timestamptz  NOT NULL DEFAULT now()
);
CREATE INDEX ix_execution_logs_project_time ON execution_logs (project_id, created_at DESC);
CREATE INDEX ix_execution_logs_server_time ON execution_logs (server_id, created_at DESC);
CREATE INDEX ix_execution_logs_errors ON execution_logs (project_id, created_at DESC) WHERE status <> 'SUCCESS';

CREATE TABLE audit_logs (
    id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    organization_id  uuid         REFERENCES organizations (id) ON DELETE CASCADE,
    project_id       uuid         REFERENCES projects (id) ON DELETE SET NULL,
    actor_id         uuid         REFERENCES users (id) ON DELETE SET NULL,
    actor_type       varchar(20)  NOT NULL DEFAULT 'USER' CHECK (actor_type IN ('USER', 'API_KEY', 'SYSTEM')),
    actor_label      varchar(320),
    action           varchar(100) NOT NULL,
    target_type      varchar(50),
    target_id        varchar(100),
    outcome          varchar(20)  NOT NULL DEFAULT 'SUCCESS' CHECK (outcome IN ('SUCCESS', 'FAILURE', 'DENIED')),
    metadata         jsonb        NOT NULL DEFAULT '{}'::jsonb,
    ip_address       varchar(64),
    user_agent       varchar(300),
    created_at       timestamptz  NOT NULL DEFAULT now()
);
CREATE INDEX ix_audit_logs_org_time ON audit_logs (organization_id, created_at DESC);
CREATE INDEX ix_audit_logs_project_time ON audit_logs (project_id, created_at DESC);

-- Audit records are append-only. The only permitted update is the FK cascade that clears
-- project_id / actor_id when a project or user is deleted.
CREATE FUNCTION audit_logs_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF (NEW.organization_id, NEW.actor_type, NEW.actor_label, NEW.action, NEW.target_type, NEW.target_id,
        NEW.outcome, NEW.metadata, NEW.ip_address, NEW.user_agent, NEW.created_at)
       IS DISTINCT FROM
       (OLD.organization_id, OLD.actor_type, OLD.actor_label, OLD.action, OLD.target_type, OLD.target_id,
        OLD.outcome, OLD.metadata, OLD.ip_address, OLD.user_agent, OLD.created_at)
       OR (NEW.project_id IS NOT NULL AND NEW.project_id IS DISTINCT FROM OLD.project_id)
       OR (NEW.actor_id IS NOT NULL AND NEW.actor_id IS DISTINCT FROM OLD.actor_id) THEN
        RAISE EXCEPTION 'audit_logs is append-only';
    END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER trg_audit_logs_immutable BEFORE UPDATE ON audit_logs
    FOR EACH ROW EXECUTE FUNCTION audit_logs_immutable();

CREATE TABLE ai_generations (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id  uuid         NOT NULL REFERENCES organizations (id) ON DELETE CASCADE,
    project_id       uuid         REFERENCES projects (id) ON DELETE SET NULL,
    user_id          uuid         REFERENCES users (id) ON DELETE SET NULL,
    kind             varchar(30)  NOT NULL,
    provider         varchar(30)  NOT NULL,
    model            varchar(120) NOT NULL,
    input            text         NOT NULL,
    output           jsonb        NOT NULL DEFAULT '{}'::jsonb,
    status           varchar(20)  NOT NULL CHECK (status IN ('SUCCESS', 'ERROR')),
    error            text,
    input_tokens     integer,
    output_tokens    integer,
    duration_ms      integer      NOT NULL DEFAULT 0,
    created_at       timestamptz  NOT NULL DEFAULT now()
);
CREATE INDEX ix_ai_generations_org_time ON ai_generations (organization_id, created_at DESC);
CREATE INDEX ix_ai_generations_project_time ON ai_generations (project_id, created_at DESC);
