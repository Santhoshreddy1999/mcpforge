-- MCPForge management database, schema version 2: columns and constraints the management
-- backend needs beyond the initial schema. V1 stays untouched.

-- Sandbox access key (AES-256-GCM, same key as credentials). It is appended to MCP_API_KEYS
-- when a server enforcing api_key/oauth2 auth is started, so the playground can call it.
ALTER TABLE mcp_servers
    ADD COLUMN access_key_ciphertext bytea,
    ADD COLUMN access_key_nonce      bytea,
    ADD COLUMN access_key_version    integer,
    ADD COLUMN isolation             varchar(20) NOT NULL DEFAULT 'container'
                                     CHECK (isolation IN ('container', 'process')),
    -- Last resource usage reported by the runtime ({memoryMb, memoryLimitMb, cpuPercent}).
    ADD COLUMN resource_usage        jsonb,
    ADD CHECK ((access_key_ciphertext IS NULL) = (access_key_nonce IS NULL));

-- Artifact bundle (zip) of local/docker-compose/kubernetes deployments and its file index.
ALTER TABLE deployments
    ADD COLUMN artifact       bytea,
    ADD COLUMN artifact_index jsonb NOT NULL DEFAULT '[]'::jsonb;
CREATE INDEX ix_deployments_status ON deployments (status, created_at DESC);

-- Generation summary returned by the generator (excluded tools, resource/prompt counts, bytes).
ALTER TABLE server_versions
    ADD COLUMN summary jsonb NOT NULL DEFAULT '{}'::jsonb;

-- Manifest replacement upserts by name/key and may swap names or URIs between rows inside one
-- transaction; uniqueness is therefore checked at commit time.
ALTER TABLE tools
    DROP CONSTRAINT tools_project_id_name_key,
    ADD CONSTRAINT tools_project_id_name_key UNIQUE (project_id, name) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE resources
    DROP CONSTRAINT resources_project_id_name_key,
    ADD CONSTRAINT resources_project_id_name_key UNIQUE (project_id, name) DEFERRABLE INITIALLY DEFERRED,
    DROP CONSTRAINT resources_project_id_uri_key,
    ADD CONSTRAINT resources_project_id_uri_key UNIQUE (project_id, uri) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE prompts
    DROP CONSTRAINT prompts_project_id_name_key,
    ADD CONSTRAINT prompts_project_id_name_key UNIQUE (project_id, name) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE integrations
    DROP CONSTRAINT integrations_project_id_key_key,
    ADD CONSTRAINT integrations_project_id_key_key UNIQUE (project_id, key) DEFERRABLE INITIALLY DEFERRED;

-- Lookups used by listings and access checks.
CREATE INDEX ix_api_keys_org ON api_keys (organization_id, created_at DESC);
CREATE INDEX ix_credentials_project ON credentials (project_id);
CREATE INDEX ix_audit_logs_actor_time ON audit_logs (actor_id, created_at DESC);
CREATE INDEX ix_execution_logs_time ON execution_logs (created_at);
