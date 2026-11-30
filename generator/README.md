# MCPForge generator

The code generation engine behind MCPForge. It turns a declarative manifest
(`mcpforge.dev/v1`) into a complete, standalone MCP server project.

## Features

- Schema validation and linting with actionable diagnostics
- Code generation for Python and TypeScript targets
- Incremental regeneration with hand-edit detection
- 6 starter templates (REST API, Postgres, MySQL, MongoDB, Filesystem, GitHub)
- OpenAPI 3.x import (spec → integration + tools)
- AI-powered manifest drafting (Anthropic, OpenAI, Gemini, offline)
- FastAPI HTTP service for use by the MCPForge platform

## Installation

Requires Python 3.12+.

```bash
# Using uv (recommended)
cd generator && pip install uv && uv sync --group dev

# Using pip
pip install -e ".[dev]"
```

The CLI is installed as `mcpforge-gen`. If using the venv directly:

```bash
export PATH="$HOME/.local/bin:$PATH"
# or
source generator/.venv/bin/activate
```

## CLI reference

### `mcpforge-gen schema`

Print the manifest JSON Schema.

```
mcpforge-gen schema [-o FILE]
```

| Flag | Description |
| --- | --- |
| `-o`, `--output` | Write to a file instead of stdout |

### `mcpforge-gen validate`

Validate and lint a manifest file.

```
mcpforge-gen validate MANIFEST [--json]
```

| Flag | Description |
| --- | --- |
| `MANIFEST` | Path to the manifest (YAML or JSON) |
| `--json` | Machine-readable output |

Exit codes: `0` valid, `1` invalid.

### `mcpforge-gen generate`

Generate (or regenerate) an MCP server project from a manifest.

```
mcpforge-gen generate MANIFEST [-o DIR] [--zip FILE] [--dry-run] [--force]
                      [--no-tests] [--no-deploy] [--no-ci]
                      [--install-dir PATH] [--public-url URL] [--json]
```

| Flag | Description |
| --- | --- |
| `MANIFEST` | Path to the manifest (YAML or JSON) |
| `-o`, `--output` | Project directory (default: `./<metadata.name>`) |
| `--zip FILE` | Write a zip archive instead of a directory |
| `--dry-run` | Show what would change without writing |
| `--force` | Overwrite files edited since the last generation |
| `--no-tests` | Skip the generated test suite |
| `--no-deploy` | Skip Docker, Compose and Kubernetes files |
| `--no-ci` | Skip the GitHub Actions workflow |
| `--install-dir` | Path used in stdio client configs (default: the output directory) |
| `--public-url` | Public MCP endpoint URL for remote client configs |
| `--json` | Machine-readable output |

Exit codes: `0` success, `1` invalid manifest, `3` file conflicts (use `--force`).

The generator tracks file hashes in `mcpforge.json`. On regeneration it detects hand edits and
reports conflicts. Use `--dry-run` to preview before applying.

### `mcpforge-gen templates`

List, inspect or initialise from a project template.

```
mcpforge-gen templates list [--json]
mcpforge-gen templates show ID [--json]
mcpforge-gen templates init ID [-o FILE] [--name NAME] [--force] [--json]
```

| Flag | Description |
| --- | --- |
| `list` | Show all available templates |
| `show ID` | Print the full manifest of a template |
| `init ID` | Write a template manifest to a file |
| `-o`, `--output` | File to write (default: `manifest.yaml`) |
| `--name` | Project name (kebab-case) to replace the template's |
| `--force` | Overwrite an existing file |

Templates: `rest-api`, `postgres-database`, `mysql-database`, `mongodb-database`,
`filesystem-notes`, `github`.

### `mcpforge-gen import-openapi`

Convert an OpenAPI 3.x document into manifest fragments (integration + tools).

```
mcpforge-gen import-openapi SOURCE [--integration ID] [--base-url URL]
                            [--max-tools N] [--format yaml|json]
                            [--allow-private-networks]
```

| Flag | Default | Description |
| --- | --- | --- |
| `SOURCE` | -- | Path or HTTPS URL of the OpenAPI document |
| `--integration` | `api` | Integration id to use |
| `--base-url` | from spec | Override the server URL |
| `--max-tools` | `50` | Maximum number of tools to generate |
| `--format` | `yaml` | Output format (`yaml` or `json`) |
| `--allow-private-networks` | off | Allow fetching from private addresses |

Paste the YAML output into your manifest under `integrations:` and `tools:`.

### `mcpforge-gen draft`

Draft a manifest from a plain-language description using an AI provider.

```
mcpforge-gen draft DESCRIPTION [-o FILE] [--update MANIFEST]
                   [--language python|typescript]
                   [--provider NAME] [--model NAME]
                   [--force] [--json]
```

| Flag | Default | Description |
| --- | --- | --- |
| `DESCRIPTION` | -- | The description, `@file` to read from a file, or `-` for stdin |
| `-o`, `--output` | stdout | Manifest file to write |
| `--update` | -- | Extend an existing manifest instead of starting fresh |
| `--language` | `python` | Target language |
| `--provider` | auto | `anthropic`, `openai`, `gemini` or `offline` |
| `--model` | default | Model name for the provider |
| `--force` | off | Overwrite an existing output file |
| `--json` | off | Print the full result as JSON |

### `mcpforge-gen serve`

Run the generator as a FastAPI HTTP service (used by the MCPForge platform backend).

```
mcpforge-gen serve [--host HOST] [--port PORT] [--log-level LEVEL]
                   [--limit-concurrency N]
```

| Flag | Default | Description |
| --- | --- | --- |
| `--host` | `127.0.0.1` / `GENERATOR_HOST` | Bind address |
| `--port` | `8091` / `GENERATOR_PORT` | Listening port |
| `--log-level` | `info` / `LOG_LEVEL` | Uvicorn log level |
| `--limit-concurrency` | `128` | Reject connections beyond this limit (503) |

## Environment variables

| Variable | Used by | Description |
| --- | --- | --- |
| `GENERATOR_HOST` | `serve` | Bind address |
| `GENERATOR_PORT` | `serve` | Listening port |
| `LOG_LEVEL` | `serve` | Log level |
| `GENERATOR_INTERNAL_TOKEN` | `serve` | Shared secret with the backend |
| `OPENAI_API_KEY` | `draft` | OpenAI provider key |
| `ANTHROPIC_API_KEY` | `draft` | Anthropic provider key |
| `GOOGLE_API_KEY` | `draft` | Gemini provider key |

## Tests

```bash
cd generator
uv run ruff check .   # lint
uv run pytest         # tests
```

## Project structure

```
generator/
├── src/mcpforge_generator/
│   ├── cli.py                # CLI entry point (mcpforge-gen)
│   ├── manifest.py           # Manifest parsing, schema, pydantic models
│   ├── ai/                   # AI draft pipeline
│   ├── codegen/              # Code generation and sync engine
│   ├── importers/            # OpenAPI importer
│   ├── linter/               # Manifest linting rules
│   ├── service/              # FastAPI HTTP service
│   ├── targets/              # Language-specific code emitters
│   └── templates_catalog.py  # Built-in template registry
├── templates/                # Jinja2 templates for generated code
├── tests/                    # pytest suite
├── pyproject.toml
└── Dockerfile
```
