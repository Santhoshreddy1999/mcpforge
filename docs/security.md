# Security model

MCPForge applies defense-in-depth across the entire lifecycle.

## Approval gates

Write and destructive tools are excluded from generated servers until a human admin approves them:

- **Read** tools require no approval and are always included.
- **Write** and **destructive** tools start with `approval.status: pending`.
- Only interactive user sessions with ADMIN role can approve. API keys **cannot** approve.
- Imports, templates, AI drafts and clones always set write tools to `pending`.
- Deploying a version to production requires it to be `APPROVED`.

## Least privilege

**Scopes:** When auth is enabled, tools can require scopes. A client without a required scope
gets "permission denied" without the tool executing.

**Read-only integrations:** Database integrations with `readOnly: true` enforce read-only
transactions. The generator refuses write tools referencing them.

**RBAC:** Organization and project roles control who can view, operate, edit and approve.

## No secrets in source

Credentials never appear in manifests, generated code, Docker images, build contexts or logs:

- Manifests reference env var names, never values.
- Generated code reads credentials from env vars at runtime.
- Platform storage encrypts values with AES-256-GCM; they are decrypted only in memory.
- Logs pass through a redaction formatter.
- API responses are write-only (fingerprint and last 4 chars only).
- Error messages are scrubbed of DSN passwords.

## SSRF protection

Outbound URLs are resolved and checked before any request:

- Private (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), loopback, link-local, CGNAT and
  cloud metadata addresses are rejected.
- DNS resolution happens before the check.
- `MCPFORGE_ALLOW_PRIVATE_NETWORKS=true` bypasses this (development only).

## SQL injection prevention

- All database tools use parameterized queries (`:param` syntax).
- Values are never interpolated into SQL.
- Statement timeouts (default 10s) prevent runaway queries.
- Read tools use read-only transactions.

## Command injection prevention

- Filesystem handlers sandbox paths inside the root directory.
- Input patterns validate values before they reach handlers.
- Generated code never uses `eval()`, `exec()`, `subprocess` or shell commands.

## Runtime isolation (sandbox containers)

| Control | Setting |
| --- | --- |
| User | Non-root |
| Root filesystem | Read-only with `tmpfs` for `/tmp` |
| Capabilities | `cap_drop: ALL` |
| Privilege escalation | `no-new-privileges` |
| PID limit | 256 |
| Memory limit | 512 MiB (configurable) |
| CPU limit | 1.0 (configurable) |
| Network | Dedicated sandbox network |
| Ports | Published on `127.0.0.1` only |
| Credentials | Injected as env vars; never on disk or in images |

The `process` driver (development only) runs without these controls and is disabled by default.

## Platform security

- JWT authentication (HS256, 15-min access tokens) with rotating refresh tokens.
- Account lockout (5 failures, 15-min lock).
- Rate limiting (Redis-backed): 600/min general, 10/min login, 30/min AI.
- Request body limits (2 MiB backend, 12 MiB generator).
- CORS restricted to configured origins.
- Internal service tokens (`X-Internal-Token`).
- Append-only audit log.
- CSP in the frontend: `script-src 'self'`, no inline scripts.

## AI safety

AI-generated manifests go through validation and a safety pass: write tools set to `pending`,
code handlers disabled, unused write access removed, HTTP servers authenticated. The generator
never executes generated code.

## Recommendations for production

1. `MCPFORGE_ALLOW_PRIVATE_NETWORKS=false` (the default).
2. Strong `MCPFORGE_JWT_SECRET` (32+ random bytes) and `MCPFORGE_ENCRYPTION_KEY` (32 bytes, base64).
3. Random `GENERATOR_INTERNAL_TOKEN` and `RUNTIME_INTERNAL_TOKEN`.
4. Restrict `/actuator/*` at the ingress.
5. HSTS at the TLS terminator.
6. `MCPFORGE_API_DOCS_ENABLED=false` in production.
7. `MCPFORGE_REGISTRATION_ENABLED=false` if no self-service signups.
8. `RUNTIME_ALLOW_UNSAFE_PROCESS_DRIVER=false` (the default).
9. Review and approve write tools individually.
10. Use separate API keys with minimal scopes.
