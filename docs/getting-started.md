# Getting started

Generate a working MCP server in under five minutes.

## Prerequisites

| Tool | Version | Purpose |
| --- | --- | --- |
| Python | 3.12+ | Generator CLI and generated Python servers |
| pip / uv | latest | Python package management |
| Node.js | 22+ | Frontend (only if running the platform UI) |
| Docker | 24+ | Running the platform stack or generated servers |
| Git | 2.40+ | Recommended |

## Install the generator

```bash
cd generator
pip install uv && uv sync --group dev
export PATH="$HOME/.local/bin:$PATH"
```

Verify:

```bash
mcpforge-gen --version
```

## List available templates

```bash
mcpforge-gen templates list
```

```
rest-api               beginner      REST API proxy - JSONPlaceholder proxy with …
postgres-database      beginner      PostgreSQL database - Inventory management …
mysql-database         beginner      MySQL database - Helpdesk ticket system …
mongodb-database       intermediate  MongoDB database - Knowledge base with …
filesystem-notes       intermediate  Filesystem Notes - Markdown note-taking …
github                 intermediate  GitHub assistant - GitHub REST API integration …
```

## Generate a server from a template

### REST API (no database needed)

```bash
mcpforge-gen templates init rest-api -o manifest.yaml
mcpforge-gen generate manifest.yaml -o ./my-rest-proxy
```

### PostgreSQL (needs a running database)

```bash
mcpforge-gen templates init postgres-database -o manifest.yaml --name my-inventory
mcpforge-gen generate manifest.yaml -o ./my-inventory
```

## Configure environment

```bash
cd my-rest-proxy           # or my-inventory
cp .env.example .env
# Edit .env — set integration URLs, credentials, etc.
```

For a PostgreSQL server: set `INVENTORY_DB_DSN=postgresql://user:pass@localhost:5432/mydb`.

## Install and test

```bash
pip install -e ".[dev]"
pytest
```

All tests use mocked backends defined in the manifest, so they pass without live services.

## Run

### stdio (for Cursor, Claude Desktop, Claude Code)

```bash
python -m my_rest_proxy
```

The server communicates over stdin/stdout using the MCP protocol.

### Streamable HTTP

```bash
MCP_TRANSPORT=streamable-http python -m my_rest_proxy
```

The server listens on `http://127.0.0.1:8000/mcp` by default.

## Wire into AI clients

### Cursor (stdio)

Add to `.cursor/mcp.json` in your project:

```json
{
  "mcpServers": {
    "my-rest-proxy": {
      "command": "python",
      "args": ["-m", "my_rest_proxy"],
      "cwd": "/absolute/path/to/my-rest-proxy",
      "env": {}
    }
  }
}
```

### Cursor (Streamable HTTP)

```json
{
  "mcpServers": {
    "my-rest-proxy": {
      "url": "http://127.0.0.1:8000/mcp",
      "headers": {}
    }
  }
}
```

### Claude Desktop

Add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "my-rest-proxy": {
      "command": "python",
      "args": ["-m", "my_rest_proxy"],
      "cwd": "/absolute/path/to/my-rest-proxy"
    }
  }
}
```

### Claude Code

```bash
claude mcp add my-rest-proxy -- python -m my_rest_proxy
```

### VS Code (Copilot)

Add to `.vscode/mcp.json`:

```json
{
  "servers": {
    "my-rest-proxy": {
      "type": "stdio",
      "command": "python",
      "args": ["-m", "my_rest_proxy"],
      "cwd": "${workspaceFolder}/../my-rest-proxy"
    }
  }
}
```

## Approve write tools

Write and destructive tools start as `pending` and are excluded from the generated server until
approved. To include them, set `approval.status: approved` in the manifest and regenerate:

```yaml
tools:
  - name: create_post
    operation: write
    approval:
      status: approved
      approvedBy: you@example.com
      approvedAt: "2026-01-15T10:30:00Z"
```

```bash
mcpforge-gen generate manifest.yaml -o ./my-rest-proxy
```

## Next steps

- [Create your first server](guides/create-your-first-server.md) — build a custom server from scratch
- [Configure integrations](guides/configure-integrations.md) — connect to APIs, databases, filesystems
- [Manifest reference](manifest-reference.md) — every field, type and default
- [Operations](guides/operations.md) — deploy, monitor and regenerate
- [Security](security.md) — approvals, SSRF protection, isolation
