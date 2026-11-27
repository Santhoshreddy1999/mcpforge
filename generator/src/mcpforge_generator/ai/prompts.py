"""Prompts shared by every LLM provider.

The manifest guide is a condensed, hand-maintained summary of :mod:`mcpforge_generator.manifest.models`;
the full JSON Schema is too large to send with every request. Anything a model gets wrong despite
the guide is caught by validation and lint, then fed back through the repair loop.
"""

from __future__ import annotations

import json
from functools import lru_cache
from typing import Any

MANIFEST_GUIDE = """\
An MCPForge manifest (apiVersion "mcpforge.dev/v1", kind "MCPServer") declares an MCP server. MCPForge
generates a complete, independently deployable project from it. All keys are camelCase.

metadata: name (slug ^[a-z][a-z0-9-]{0,61}[a-z0-9]$), displayName, description, version "0.1.0", domain, tags.
runtime: {"language": "python" | "typescript", "transports": ["stdio", "streamable-http"]}.
auth: {"type": "api_key"} by default; {"type": "oauth2", "oauth2": {"issuerUrl", "jwksUrl", "audience"}} only
  when the user asks for SSO/OAuth; {"type": "none"} only for stdio-only servers.

integrations[] - id (^[a-z][a-z0-9_]{0,63}$), type, name, description. Connection details are never in the
manifest: they come from environment variables derived from the id, e.g. id "shop_db" -> SHOP_DB_DSN.
  postgres | mysql: readOnly (default true), statementTimeoutMs, defaultSchema. Env <ID>_DSN.
  mongodb: database, readOnly. Env <ID>_URI.
  redis: keyPrefix, readOnly. Env <ID>_URL.
  rest: baseUrl, preset (generic|openapi|github|gitlab|jira|slack|internal), auth {"type": none|bearer|
    api_key_header|api_key_query|basic|oauth2_client_credentials, headerName, queryParam, tokenUrl, scopes},
    headers (no secrets), timeoutSeconds. Env <ID>_BASE_URL plus <ID>_TOKEN / <ID>_API_KEY / <ID>_USERNAME etc.
  filesystem: root, readOnly, maxFileBytes, allowedExtensions. Env <ID>_ROOT.
  llm: provider (openai|anthropic|gemini), model. Env <ID>_API_KEY.

tools[] - name (snake_case verb_noun), title, description, operation ("read" | "write" | "destructive"),
  approval, input, output, handler, access {"scopes": [...]}, tags, tests.
  description: written for an AI agent choosing tools - what it does, key constraints, what it returns.
  input: JSON Schema object. Property names ^[A-Za-z][A-Za-z0-9_]*$. Every property has a description and is
    constrained (enum, format date|date-time|email|uri|uuid, minimum/maximum, maxLength, pattern). List
    "required". Paging: {"limit": {"type": "integer", "minimum": 1, "maximum": 200, "default": 50}}.
  output: JSON Schema of the structured result: {"type": "array", "items": {...}} for list tools, an object for
    single records. Declare the fields the handler returns.
  tests: [{"name": "returns_rows", "input": {...}, "mock": {"rows": [{...}]}, "expect": {...}}] (optional).

Handler templating: "{param}" refers to a tool input. A value that is exactly "{param}" keeps the input's JSON
type; optional inputs that were not provided are dropped from objects. Text templates (llm prompts, prompt
messages) use {{param}}.
  sql: {"type": "sql", "integration", "statement", "mode": many|one|scalar|execute, "maxRows"}.
    Values are bound with :name parameters - never concatenate them into the statement. One statement, no DDL,
    no dynamic identifiers. Optional filter: (CAST(:status AS TEXT) IS NULL OR "status" = :status) - on
    PostgreSQL always CAST parameters inside IS NULL checks. PostgreSQL writes use RETURNING with mode "one";
    MySQL writes use mode "execute". Always ORDER BY and LIMIT :limit list queries.
  mongo: {"type": "mongo", "integration", "collection", "operation": find|find_one|count|aggregate|insert_one|
    update_one|delete_one, "filter", "projection", "sort", "limit" (number or "{limit}"), "document",
    "update" (operators such as $set), "pipeline"}. 24-hex "_id" strings become ObjectIds. Substring search:
    {"title": {"$regex": "{query}", "$options": "i"}} - arguments are escaped and match literally.
    $where, $function, $accumulator, $out and $merge are rejected.
  http: {"type": "http", "integration", "method", "path" ("/repos/{owner}/{repo}"), "query", "headers", "body",
    "bodyMode": json|form, "responsePath" ("data.items"), "errorMessages" {"404": "..."}}.
  redis: {"type": "redis", "integration", "command": get|set|delete|exists|incr|expire|ttl|hget|hset|hgetall|
    lpush|lrange|sadd|smembers|scan, "key" ("cart:{user_id}"), "field", "value", "ttlSeconds"}.
  filesystem: {"type": "filesystem", "integration", "operation": read_text|write_text|append_text|list_dir|stat|
    search|delete, "path" ("{path}"), "content", "query"}. Paths stay inside the integration root.
  llm: {"type": "llm", "integration", "system", "prompt", "maxTokens", "temperature", "responseFormat": text|json}.
  static: {"type": "static", "value": ...} for fixed reference data.
  Do not use "code" handlers.

resources[] - {"uri": "<slug>://<collection>/{id}", "name", "title", "description", "mimeType":
  "application/json", "parameterTypes": {"id": "integer"}, "handler": <read-only handler>}.
prompts[] - {"name", "title", "description", "arguments": [{"name", "description", "required"}],
  "messages": [{"role": "user", "content": "... {{arg}} ..."}]}.
devFixtures - realistic local sample data so the generated project runs end to end:
  {"sql": {"<integration id>": "CREATE TABLE ...; INSERT INTO ...;"}, "mongo": {"<id>": {"<collection>": [docs]}},
  "redis": {"<id>": {"key": "value"}}, "files": {"<id>": {"path.txt": "content"}}}.
"""

SPEC_RULES = """\
Rules:
1. Model exactly the domain the user describes. Prefer 4-15 focused tools over generic ones. Never create
   tools that run arbitrary SQL, shell commands, code or caller-supplied URLs.
2. Every tool that changes data has operation "write" (or "destructive" for deletes), approval
   {"status": "pending", "note": "..."} and a scope such as "orders:write". Never set approval to "approved".
3. Integrations used only by read tools have readOnly: true.
4. Tables and collections need realistic columns, an id primary key and foreign keys where records belong to
   each other. devFixtures must create exactly the tables the statements use, with 3-6 believable rows each.
5. Never put credentials, tokens, passwords or connection strings anywhere in the manifest.
6. If the user names a database or service, use it. Otherwise use PostgreSQL and say so in warnings.
7. rationale: 2-4 sentences explaining the design. warnings: assumptions the user must check.
"""

SPEC_SYSTEM = (
    "You are the MCPForge server architect. You turn a product description into an MCPForge manifest.\n"
    'Reply with exactly one JSON object: {"manifest": {...}, "rationale": "...", "warnings": ["..."]}. '
    "No prose outside the JSON and no comments inside it.\n\n"
    f"<manifest_guide>\n{MANIFEST_GUIDE}</manifest_guide>\n\n{SPEC_RULES}"
)

EXAMPLE_DESCRIPTION = "A lending library: list books, search books by title, record loans and list members."


@lru_cache(maxsize=1)
def example_manifest() -> str:
    """A small, valid manifest produced by the offline drafter, so the example never drifts from the schema."""
    from .drafter import draft_manifest

    manifest, _, _ = draft_manifest(EXAMPLE_DESCRIPTION)
    keep = {"list_books", "search_books", "add_loan", "list_members"}
    manifest["tools"] = [t for t in manifest["tools"] if t["name"] in keep]
    manifest["resources"] = manifest.get("resources", [])[:1]
    return json.dumps(manifest, separators=(",", ":"), ensure_ascii=False)


def spec_user_message(description: str, language: str, existing: dict[str, Any] | None) -> str:
    parts = [
        f"Example request: {EXAMPLE_DESCRIPTION}",
        f"Example manifest:\n{example_manifest()}",
        f'Target runtime language: "{language}".',
    ]
    if existing:
        parts.append(
            "Current manifest - update it to satisfy the request. Keep existing tool names, integration ids and "
            "settings unless the request changes them, and return the complete updated manifest:\n"
            + json.dumps(existing, separators=(",", ":"), ensure_ascii=False)
        )
    parts.append(f"<request>\n{description.strip()}\n</request>")
    return "\n\n".join(parts)


def repair_message(issues: list[str]) -> str:
    listed = "\n".join(f"- {issue}" for issue in issues[:40])
    return (
        "The manifest failed validation. Fix every issue below and reply with the complete corrected JSON object "
        f"in the same format.\n\n{listed}"
    )


# --------------------------------------------------------------------------------------
# Assistant tasks.
# --------------------------------------------------------------------------------------

ASSIST_SYSTEM = (
    "You are the MCPForge assistant, an expert in the Model Context Protocol (tools, resources, prompts, "
    "transports, authorization) and in building secure, production-grade MCP servers. Be precise and concise. "
    "Prefer concrete manifest snippets over general advice. Never invent credentials or ask for secret values.\n\n"
    f"<manifest_guide>\n{MANIFEST_GUIDE}</manifest_guide>"
)

JSON_REPLY = (
    'Reply with one JSON object: {"reply": "<markdown answer for the user>", "data": <structured result>}. '
    "No prose outside the JSON."
)

TASKS: dict[str, dict[str, Any]] = {
    "chat": {"json": False, "instruction": "Answer the user's question about MCP or their server."},
    "explain": {
        "json": False,
        "instruction": "Explain what this MCP server (or the selected tool) does, how its tools fit together, and "
        "how an AI client would use them. Mention auth, transports and anything awaiting approval.",
    },
    "generate_tool": {
        "json": True,
        "instruction": "Design the tool(s) the user asks for so they fit the current manifest. data is "
        '{"tools": [<tool spec>], "integrations": [<only new integrations>]}. Write tools need operation '
        '"write", approval {"status": "pending"} and a scope.',
    },
    "generate_schema": {
        "json": True,
        "instruction": "Produce a JSON Schema (the manifest subset) for what the user describes. Every property "
        'needs a description and constraints. data is {"schema": <schema>}.',
    },
    "suggest_integrations": {
        "json": True,
        "instruction": "Suggest integrations (databases, REST APIs, SaaS services) that would make this server "
        'more useful. data is {"suggestions": [{"type", "name", "reason", "tools": ["tool names"]}]}.',
    },
    "review": {
        "json": True,
        "instruction": "Review the manifest like a senior engineer: tool design, naming, descriptions, schemas, "
        'error handling, testing and operations. data is {"findings": [{"severity": "error|warning|info", '
        '"path", "message", "suggestion"}]}.',
    },
    "find_bugs": {
        "json": True,
        "instruction": "Find bugs: wrong SQL or queries, parameters that are never bound, output schemas that do "
        'not match handler results, missing filters on writes, broken templates. data is {"findings": '
        '[{"severity", "path", "message", "suggestion"}]}.',
    },
    "generate_tests": {
        "json": True,
        "instruction": "Write test cases for the selected tool: a happy path, edge cases and invalid input. Use "
        '"mock" to stub the handler result. data is {"tests": [{"name", "input", "mock", "expect", '
        '"expectError"}]}.',
    },
    "explain_error": {
        "json": False,
        "instruction": "Explain the error in context: the most likely cause, how to confirm it, and the exact fix "
        "(manifest change, environment variable or database change).",
    },
    "improve_description": {
        "json": True,
        "instruction": "Rewrite the selected tool's description so an AI agent picks it correctly: what it does, "
        'when to use it, important constraints and what it returns, in 1-3 sentences. data is {"description": '
        '"...", "parameters": {"<input name>": "<improved description>"}}.',
    },
    "security": {
        "json": True,
        "instruction": "Audit security: authentication, authorization scopes, approvals, injection (SQL, NoSQL, "
        'prompt), SSRF, path traversal, secrets, read-only access and rate limits. data is {"findings": '
        '[{"severity", "path", "message", "suggestion"}]}.',
    },
    "docs": {
        "json": False,
        "instruction": "Write Markdown documentation for this server: overview, configuration (environment "
        "variables), each tool with its inputs and outputs, resources, prompts, and how to connect a client.",
    },
}


def assist_user_message(
    task: str, manifest: dict[str, Any] | None, tool: dict[str, Any] | None, context: dict[str, Any] | None
) -> str:
    spec = TASKS[task]
    parts = [f"Task: {task}. {spec['instruction']}"]
    if manifest:
        parts.append("Current manifest:\n" + json.dumps(manifest, separators=(",", ":"), ensure_ascii=False))
    if tool:
        parts.append("Selected tool:\n" + json.dumps(tool, separators=(",", ":"), ensure_ascii=False))
    if context:
        parts.append("Context:\n" + json.dumps(context, separators=(",", ":"), ensure_ascii=False, default=str))
    if spec["json"]:
        parts.append(JSON_REPLY)
    return "\n\n".join(parts)
