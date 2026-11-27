"""Deterministic answers for every assistant task.

Used when no model provider is configured, and as the fallback when a provider fails. Each answer
is computed from the manifest itself (lint, review checks, schema samples, the heuristic drafter),
so it is specific to the user's server rather than canned text.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import Any

from ..codegen.pipeline import validate
from ..manifest.env import all_env
from ..manifest.models import (
    HttpHandler,
    Manifest,
    MongoHandler,
    SchemaNode,
    SqlHandler,
    ToolSpec,
    ToolTestCase,
)
from ..manifest.naming import humanize
from ..targets.base import ProjectInfo
from ..targets.python.tests import auto_mock
from .drafter import column_schema, draft_manifest
from .heuristics import LEXICON, parse_columns, singular
from .review import find_issues, summarize

NO_MANIFEST = "Open a project or paste a manifest first; this task works on a specific server."


@dataclass
class Answer:
    reply: str
    data: dict[str, Any] | None = None


def answer(
    task: str,
    *,
    message: str,
    manifest: dict[str, Any] | None,
    tool_name: str | None = None,
    context: dict[str, Any] | None = None,
) -> Answer:
    handler = _TASKS[task]
    return handler(message=message, manifest=manifest, tool_name=tool_name, context=context or {})


def _model(manifest: dict[str, Any] | None) -> Manifest | None:
    if not manifest:
        return None
    return validate(manifest).manifest


def _tool(m: Manifest, tool_name: str | None) -> ToolSpec | None:
    if tool_name:
        return m.tool(tool_name)
    return m.tools[0] if len(m.tools) == 1 else None


# --------------------------------------------------------------------------------------
# chat
# --------------------------------------------------------------------------------------

GUIDE: list[tuple[set[str], str]] = [
    (
        {"mcp", "protocol", "what", "model", "context", "overview", "server", "client"},
        "**MCP (Model Context Protocol)** lets AI applications such as Cursor or Claude Desktop use outside "
        "capabilities through servers. A server offers **tools** (actions the model can call), **resources** "
        "(read-only data addressed by URI) and **prompts** (reusable message templates). Clients and servers "
        "exchange JSON-RPC 2.0 messages over stdio or Streamable HTTP.",
    ),
    (
        {"tool", "tools", "call", "function", "schema", "input", "output", "structured"},
        "**Tools** are functions the model chooses to call. Each has a name, a description the model reads when "
        "deciding, a JSON Schema for its input and ideally an output schema, so results come back as validated "
        "structured content. Keep tools focused (`list_orders`, not `run_query`), say when to use them and what "
        "they return, and bound every input with limits, enums or lengths.",
    ),
    (
        {"resource", "resources", "uri", "template", "read"},
        "**Resources** are read-only data a client can load into context, addressed by URI such as "
        "`bikes://bikes/42`. URI templates with `{variables}` expose individual records. Use resources for "
        "reference data and tools when the model has to decide or act.",
    ),
    (
        {"prompt", "prompts", "slash", "command", "message"},
        "**Prompts** are message templates with arguments that users start from the client, often as slash "
        "commands. They package a workflow, for example a monthly report that calls several tools in order.",
    ),
    (
        {"transport", "stdio", "http", "streamable", "sse", "remote", "local"},
        "**Transports:** with **stdio** the client launches the server as a subprocess, which suits local, "
        "single-user servers and opens no port. **Streamable HTTP** serves one endpoint (`/mcp`) for remote or "
        "shared servers and must be authenticated. **SSE** is the legacy HTTP transport, kept only for old "
        "clients.",
    ),
    (
        {"auth", "authentication", "oauth", "jwt", "token", "key", "api", "scope", "scopes", "security"},
        "**Authentication:** on stdio the launching user is trusted. Over HTTP, generated servers accept API keys "
        "(`Authorization: Bearer` or `X-API-Key`, configured with `MCP_API_KEYS`) or act as an OAuth 2.1 resource "
        "server that validates JWT access tokens from your identity provider by issuer, JWKS and audience. "
        "Scopes on each tool decide which callers may use it.",
    ),
    (
        {"approval", "approve", "write", "writes", "destructive", "pending", "delete"},
        "**Approvals:** write and destructive tools start as *pending* and are left out of the generated server "
        "until someone approves them in MCPForge. The approval records who approved and when; regenerating a "
        "tool with a different handler sends it back for review.",
    ),
    (
        {"cursor", "claude", "desktop", "config", "configuration", "connect", "json", "vscode", "windsurf"},
        "**Client setup:** Cursor reads `.cursor/mcp.json` in a project or `~/.cursor/mcp.json`; Claude Desktop "
        "reads `claude_desktop_config.json`. A stdio entry names the command and its environment; an HTTP entry "
        "gives the URL and the auth header. The Client Configs page generates both for every server.",
    ),
    (
        {"inspector", "test", "testing", "debug", "playground", "pytest", "trace"},
        "**Testing:** every generated project has a pytest suite that calls each tool through an in-memory MCP "
        "client with mocked integrations (`uv run pytest`). The Playground and the MCP Inspector "
        "(`npx @modelcontextprotocol/inspector`) call a running server and show the protocol messages.",
    ),
    (
        {"deploy", "deployment", "docker", "kubernetes", "k8s", "helm", "container", "production"},
        "**Deployment:** each project ships a non-root Dockerfile with a health check, a docker-compose file and "
        "Kubernetes manifests (Deployment with probes and resource limits, Service, Secret template). "
        "Credentials come from environment variables or Kubernetes Secrets and never from the image.",
    ),
    (
        {"manifest", "yaml", "spec", "generate", "generator", "regenerate", "export"},
        "**Manifests:** MCPForge describes each server as a manifest (`mcpforge.dev/v1`) with metadata, runtime, "
        "auth, integrations, tools, resources and prompts. The generator turns it into a standalone project you "
        "own: it runs without MCPForge, and regenerating keeps the files you edited by hand.",
    ),
]


def _chat(*, message: str, manifest: dict[str, Any] | None, **_: Any) -> Answer:
    words = set(re.findall(r"[a-z0-9]+", message.lower()))
    scored = sorted(((len(words & keys), i) for i, (keys, _) in enumerate(GUIDE)), reverse=True)
    picked = [GUIDE[i][1] for score, i in scored if score > 0][:2]
    if not picked:
        picked = [
            "I can explain MCP concepts (tools, resources, prompts, transports, auth), explain your server, draft "
            "new tools from a sentence, review the manifest for bugs and security problems, write tests and "
            "documentation, and explain error messages. Pick a task or ask about one of those topics."
        ]
    m = _model(manifest)
    if m is not None and words & {"my", "this", "server", "project"}:
        picked.append(
            f"Your server **{m.metadata.display_name}** has {len(m.active_tools)} active tool(s); "
            "use *Explain* for a walkthrough."
        )
    picked.append("_Answered from the built-in guide. Configure an AI provider for open-ended questions._")
    return Answer("\n\n".join(picked))


# --------------------------------------------------------------------------------------
# explain / docs
# --------------------------------------------------------------------------------------


def _handler_summary(m: Manifest, tool: ToolSpec) -> str:
    h = tool.handler
    integ = getattr(h, "integration", None)
    target = m.integration(integ) if integ else None
    where = f" on `{integ}` ({target.type})" if target is not None else ""
    match h:
        case SqlHandler():
            first = h.statement.split(None, 1)[0].upper()
            return f"runs a parameterized `{first}`{where}"
        case MongoHandler():
            return f"runs `{h.operation}` on the `{h.collection}` collection{where}"
        case HttpHandler():
            return f"calls `{h.method} {h.path}`{where}"
    return f"uses a {h.type} handler{where}"


def _params_line(node: SchemaNode) -> str:
    props = node.properties or {}
    if not props:
        return "no parameters"
    required = set(node.required or [])
    return ", ".join(f"`{n}`" + ("" if n in required else " (optional)") for n in props)


def _output_line(node: SchemaNode | None) -> str:
    if node is None:
        return "text"
    if node.type == "array" and node.items is not None and node.items.properties:
        return "a list of objects with " + ", ".join(f"`{k}`" for k in list(node.items.properties)[:8])
    if node.type == "object" and node.properties:
        return "an object with " + ", ".join(f"`{k}`" for k in list(node.properties)[:8])
    return f"a {node.type}"


def _explain(*, manifest: dict[str, Any] | None, tool_name: str | None, **_: Any) -> Answer:
    m = _model(manifest)
    if m is None:
        return Answer(NO_MANIFEST if not manifest else "The manifest is invalid; run *Find bugs* to see why.")
    if tool_name:
        tool = m.tool(tool_name)
        if tool is None:
            return Answer(f"There is no tool named `{tool_name}`.")
        lines = [
            f"### `{tool.name}`",
            tool.description,
            "",
            f"- **What it does:** {_handler_summary(m, tool)}.",
            f"- **Inputs:** {_params_line(tool.input)}.",
            f"- **Returns:** {_output_line(tool.output)}.",
            f"- **Kind:** {tool.operation}"
            + (f", approval {tool.approval.status}" if tool.requires_approval else "")
            + (f", requires scope {', '.join(tool.access.scopes)}" if tool.access.scopes else "")
            + ".",
        ]
        return Answer("\n".join(lines))
    reads = [t for t in m.active_tools if not t.requires_approval]
    writes = [t for t in m.tools if t.requires_approval]
    lines = [
        f"## {m.metadata.display_name}",
        m.metadata.description or "",
        "",
        f"It serves {', '.join(m.runtime.transports)} with **{m.auth.type}** authentication and connects to "
        + (", ".join(f"`{i.id}` ({i.type})" for i in m.integrations) or "no external systems")
        + ".",
        "",
        f"**Read tools ({len(reads)})**",
        *[f"- `{t.name}`: {t.description.split('. ')[0].rstrip('.')}." for t in reads],
    ]
    if writes:
        lines += ["", f"**Write tools ({len(writes)})**"]
        lines += [f"- `{t.name}` ({t.approval.status}): {t.description.split('. ')[0].rstrip('.')}." for t in writes]
    if m.resources:
        lines += ["", "**Resources:** " + ", ".join(f"`{r.uri}`" for r in m.resources)]
    if m.prompts:
        lines += ["", "**Prompts:** " + ", ".join(f"`{p.name}`" for p in m.prompts)]
    pending = [t.name for t in writes if t.approval.status == "pending"]
    if pending:
        lines += [
            "",
            f"{len(pending)} write tool(s) await approval and are not generated yet: "
            + ", ".join(f"`{n}`" for n in pending)
            + ".",
        ]
    lines += [
        "",
        "An AI client lists these tools, reads their descriptions and calls the one that fits the "
        "user's request; results come back as structured data validated against each output schema.",
    ]
    return Answer("\n".join(lines))


def _docs(*, manifest: dict[str, Any] | None, **_: Any) -> Answer:
    m = _model(manifest)
    if m is None:
        return Answer(NO_MANIFEST if not manifest else "The manifest is invalid; fix it before generating docs.")
    md = m.metadata
    out = [f"# {md.display_name}", "", md.description or f"{md.display_name} MCP server.", ""]
    out += [
        "## Running it",
        "",
        "```bash",
        "uv sync",
        "cp .env.example .env   # fill in the values below",
        f"uv run {md.name}             # stdio",
        f"MCP_TRANSPORT=streamable-http uv run {md.name}",
        "```",
        "",
    ]
    out += ["## Configuration", "", "| Variable | Required | Description |", "| --- | --- | --- |"]
    for var in all_env(m):
        need = "yes" if var.required else (f"no (default `{var.default}`)" if var.default else "no")
        out.append(f"| `{var.name}`{' (secret)' if var.secret else ''} | {need} | {var.description} |")
    out += ["", "## Tools", ""]
    for tool in m.active_tools:
        out += [f"### `{tool.name}`", "", tool.description, ""]
        props = tool.input.properties or {}
        if props:
            out += ["| Parameter | Type | Required | Description |", "| --- | --- | --- | --- |"]
            required = set(tool.input.required or [])
            for name, node in props.items():
                kind = node.format or node.type
                out.append(f"| `{name}` | {kind} | {'yes' if name in required else 'no'} | {node.description or ''} |")
            out.append("")
        out += [f"Returns {_output_line(tool.output)}.", ""]
    if m.resources:
        out += ["## Resources", ""] + [f"- `{r.uri}`: {r.description or r.name}" for r in m.resources] + [""]
    if m.prompts:
        out += ["## Prompts", ""] + [f"- `{p.name}`: {p.description or ''}" for p in m.prompts] + [""]
    out += [
        "## Connecting a client",
        "",
        "Cursor (`.cursor/mcp.json`) or Claude Desktop:",
        "",
        "```json",
        json.dumps(
            {
                "mcpServers": {
                    md.name: {"command": "uv", "args": ["run", "--directory", f"/path/to/{md.name}", md.name]}
                }
            },
            indent=2,
        ),
        "```",
    ]
    return Answer("\n".join(out))


# --------------------------------------------------------------------------------------
# generate_tool / suggest_integrations
# --------------------------------------------------------------------------------------


def _generate_tool(*, message: str, manifest: dict[str, Any] | None, **_: Any) -> Answer:
    try:
        drafted, _, warnings = draft_manifest(message, existing=manifest or None)
    except ValueError as exc:
        return Answer(str(exc), {"tools": [], "integrations": []})
    have_tools = {t.get("name") for t in (manifest or {}).get("tools", [])}
    have_integ = {i.get("id") for i in (manifest or {}).get("integrations", [])}
    tools = [t for t in drafted["tools"] if t["name"] not in have_tools]
    integrations = [i for i in drafted.get("integrations", []) if i["id"] not in have_integ]
    if not tools:
        return Answer(
            "Those tools already exist in this server. Describe a different action or entity.",
            {"tools": [], "integrations": []},
        )
    lines = [f"Drafted {len(tools)} tool(s):", ""]
    lines += [f"- `{t['name']}`: {t['description']}" for t in tools]
    if any(t.get("approval", {}).get("status") == "pending" for t in tools):
        lines += ["", "Write tools are pending approval; review their statements before approving them."]
    lines += ["", *[f"_{w}_" for w in warnings[:2]]]
    return Answer("\n".join(lines), {"tools": tools, "integrations": integrations})


SUGGESTIONS: list[tuple[str, str, str, str, list[str]]] = [
    (
        r"github|repo|pull request|commit",
        "rest",
        "GitHub",
        "Look up repositories, issues and pull requests.",
        ["list_issues", "get_pull_request"],
    ),
    (r"gitlab|merge request", "rest", "GitLab", "Read projects, issues and merge requests.", ["list_merge_requests"]),
    (
        r"jira|sprint|backlog|ticket|issue",
        "rest",
        "Jira",
        "Sync tickets with your team's issue tracker.",
        ["search_jira_issues", "create_jira_issue"],
    ),
    (
        r"slack|notif|alert|announce|message",
        "rest",
        "Slack",
        "Post alerts and summaries to a channel.",
        ["post_slack_message"],
    ),
    (
        r"payment|invoice|checkout|refund|order|subscription",
        "rest",
        "Stripe",
        "Check payment and refund status next to your own records.",
        ["get_payment", "list_refunds"],
    ),
    (
        r"email|mail|newsletter|customer",
        "rest",
        "Email delivery API",
        "Send transactional emails such as confirmations.",
        ["send_email"],
    ),
    (
        r"report|document|csv|file|export|upload|attachment",
        "filesystem",
        "File storage",
        "Read and write reports or documents in a sandboxed folder.",
        ["list_reports", "read_report"],
    ),
    (
        r"cache|session|leaderboard|rate|queue|counter",
        "redis",
        "Redis",
        "Keep counters, sessions or cached lookups fast.",
        ["get_cached_value"],
    ),
    (
        r"summar|classif|sentiment|triage|draft|recommend|reply|description|note",
        "llm",
        "LLM",
        "Summarize, classify or draft text from your records.",
        ["summarize_record"],
    ),
    (
        r"analytic|dashboard|revenue|metric|kpi|report",
        "postgres",
        "Reporting replica (read-only)",
        "Run heavy reports against a read replica instead of production.",
        ["monthly_report"],
    ),
]


def _suggest_integrations(*, message: str, manifest: dict[str, Any] | None, **_: Any) -> Answer:
    m = _model(manifest)
    text = message.lower()
    present: set[str] = set()
    if m is not None:
        text += " " + " ".join([m.metadata.description or "", *(t.name + " " + t.description for t in m.tools)]).lower()
        present = {i.type for i in m.integrations} | {
            getattr(i, "preset", "") for i in m.integrations if i.type == "rest"
        }
    out = []
    for pattern, kind, name, reason, tools in SUGGESTIONS:
        if not re.search(pattern, text):
            continue
        if kind != "rest" and kind in present and kind != "postgres":
            continue
        if name.lower() in present:
            continue
        out.append({"type": kind, "name": name, "reason": reason, "tools": tools})
    out = out[:5]
    if not out:
        return Answer(
            "Nothing obvious to add. Describe the systems your team uses and I'll suggest connectors.",
            {"suggestions": []},
        )
    lines = ["Integrations that would fit this server:", ""]
    lines += [f"- **{s['name']}** ({s['type']}): {s['reason']} Tools: {', '.join(s['tools'])}." for s in out]
    return Answer("\n".join(lines), {"suggestions": out})


# --------------------------------------------------------------------------------------
# review / find_bugs / security
# --------------------------------------------------------------------------------------


def _findings(kind: str, subject: str):  # noqa: ANN202
    def run(*, manifest: dict[str, Any] | None, tool_name: str | None, **_: Any) -> Answer:
        if not manifest:
            return Answer(NO_MANIFEST, {"findings": []})
        found = find_issues(manifest, kind, tool_name=tool_name)  # type: ignore[arg-type]
        return Answer(summarize(found, subject=subject), {"findings": [f.to_dict() for f in found]})

    return run


# --------------------------------------------------------------------------------------
# generate_schema
# --------------------------------------------------------------------------------------

TYPE_WORDS: dict[str, dict[str, Any]] = {
    **dict.fromkeys(("string", "str", "text", "varchar", "char"), {"type": "string", "maxLength": 255}),
    **dict.fromkeys(("int", "integer", "long", "bigint", "count"), {"type": "integer"}),
    **dict.fromkeys(("float", "double", "decimal", "number", "numeric", "money", "price"), {"type": "number"}),
    **dict.fromkeys(("bool", "boolean", "flag"), {"type": "boolean"}),
    "date": {"type": "string", "format": "date"},
    **dict.fromkeys(("datetime", "timestamp", "timestamptz", "time"), {"type": "string", "format": "date-time"}),
    "email": {"type": "string", "format": "email", "maxLength": 254},
    **dict.fromkeys(("url", "uri", "link"), {"type": "string", "format": "uri", "maxLength": 2048}),
    "uuid": {"type": "string", "format": "uuid"},
}
_FORMATS = [
    (re.compile(r"^\d{4}-\d{2}-\d{2}$"), "date"),
    (re.compile(r"^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}"), "date-time"),
    (re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$"), "email"),
    (re.compile(r"^https?://"), "uri"),
    (re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.I), "uuid"),
]


def _describe(name: str) -> str:
    if name.lower() == "id":
        return "Unique identifier."
    if name.lower().endswith("_id"):
        return f"Identifier of the related {humanize(name[:-3]).lower()}."
    return humanize(name).rstrip(".") + "."


def _guess(name: str) -> dict[str, Any]:
    n = name.lower()
    if "email" in n:
        return dict(TYPE_WORDS["email"])
    if n.endswith(("_at", "_time")) or n in ("timestamp", "created", "updated"):
        return dict(TYPE_WORDS["datetime"])
    if n.endswith(("_on", "_date")) or n in ("date", "birthday", "dob"):
        return dict(TYPE_WORDS["date"])
    if n.startswith(("is_", "has_", "can_")) or n in ("active", "enabled", "paid"):
        return {"type": "boolean"}
    if n == "id" or n.endswith(("_id", "_count")) or n in ("count", "quantity", "qty", "age", "year", "stock"):
        node: dict[str, Any] = {"type": "integer"}
        if n == "id" or n.endswith("_id"):
            node["minimum"] = 1
        elif n != "year":
            node["minimum"] = 0
        return node
    if n in ("price", "amount", "cost", "total", "balance", "salary") or n.endswith(("_price", "_amount", "_cost")):
        return {"type": "number", "minimum": 0}
    if n in ("url", "website", "link", "homepage") or n.endswith("_url"):
        return dict(TYPE_WORDS["url"])
    return {"type": "string", "maxLength": 4000 if n in ("description", "notes", "body", "comment") else 255}


def _infer(value: Any, name: str = "") -> dict[str, Any]:
    if isinstance(value, bool):
        node: dict[str, Any] = {"type": "boolean"}
    elif isinstance(value, int):
        node = {"type": "integer"}
    elif isinstance(value, float):
        node = {"type": "number"}
    elif isinstance(value, str):
        node = {"type": "string"}
        fmt = next((f for pattern, f in _FORMATS if pattern.match(value)), None)
        if fmt:
            node["format"] = fmt
        else:
            node["maxLength"] = max(255, len(value) * 4)
    elif isinstance(value, list):
        items = [v for v in value if v is not None]
        node = {"type": "array", "items": _infer(items[0], singular(name)) if items else {"type": "string"}}
    elif isinstance(value, dict):
        node = {
            "type": "object",
            "properties": {k: _infer(v, k) if v is not None else _guess(k) for k, v in value.items()},
            "required": [k for k, v in value.items() if v is not None],
        }
        if not node["required"]:
            del node["required"]
    else:
        node = _guess(name)
    if name:
        node["description"] = _describe(name)
    return node


_FIELD = re.compile(
    r"(?P<name>[A-Za-z_][A-Za-z0-9_]*)\s*(?:[:(=]\s*(?P<type>[A-Za-z_]+(?:\([^)]*\))?))?"
    r"(?P<rest>[^,;\n]*)"
)


def _from_fields(text: str) -> dict[str, Any] | None:
    body = text.split(":", 1)[1] if re.match(r"^[^:\n]{0,60}(fields|properties|columns|with)\s*:", text, re.I) else text
    if not re.search(r"[,;\n]", body):
        return None
    props: dict[str, Any] = {}
    required: list[str] = []
    for chunk in re.split(r"[,;\n]+", body):
        chunk = chunk.strip(" -*\t.")
        m = _FIELD.fullmatch(chunk) or _FIELD.match(chunk)
        if not m or len(chunk.split()) > 6:
            continue
        name = m.group("name").lower()
        kind = (m.group("type") or "").lower()
        if kind.startswith("enum(") and kind.endswith(")"):
            node: dict[str, Any] = {"type": "string", "enum": [v.strip() for v in kind[5:-1].split("|") if v.strip()]}
        else:
            node = dict(TYPE_WORDS.get(kind) or _guess(name))
        node["description"] = _describe(name)
        props[name] = node
        if re.search(r"\b(required|mandatory|not null)\b|!", chunk, re.I):
            required.append(name)
    if len(props) < 2:
        return None
    schema: dict[str, Any] = {"type": "object", "properties": props}
    if required:
        schema["required"] = required
    return schema


def _from_entity(text: str) -> dict[str, Any] | None:
    words = re.findall(r"[a-z]+", text.lower())
    for i in range(len(words)):
        for key in ("_".join(singular(w) for w in words[i : i + 2]), singular(words[i])):
            if key in LEXICON:
                cols = parse_columns(LEXICON[key])
                props = {}
                for col in cols:
                    node = column_schema(col, for_input=True)
                    node["description"] = _describe(col.name)
                    props[col.name] = node
                return {
                    "type": "object",
                    "properties": props,
                    "required": [c.name for c in cols if c.required and c.name != "created_at"],
                }
    return None


def _json_in(text: str) -> Any:
    start = min((i for i in (text.find("{"), text.find("[")) if i >= 0), default=-1)
    if start < 0:
        return None
    try:
        return json.loads(text[start : max(text.rfind("}"), text.rfind("]")) + 1])
    except ValueError:
        return None


def _generate_schema(*, message: str, context: dict[str, Any], **_: Any) -> Answer:
    sample_value = context.get("sample")
    if sample_value is None:
        sample_value = _json_in(message)
    if sample_value is not None:
        schema, how = _infer(sample_value), "inferred from the sample"
    else:
        schema, how = _from_fields(message), "built from the field list"
        if schema is None:
            schema, how = _from_entity(message), "based on the usual fields for that entity"
    if schema is None:
        return Answer(
            "Paste a JSON sample or list the fields (for example `name: text required, price: number`).",
            {"schema": None},
        )
    try:
        SchemaNode.model_validate(schema)
    except ValueError as exc:
        return Answer(f"The schema could not be built: {exc}", {"schema": None})
    return Answer(
        f"Schema {how}. Adjust lengths and required fields to match your data.\n\n```json\n"
        f"{json.dumps(schema, indent=2)}\n```",
        {"schema": schema},
    )


# --------------------------------------------------------------------------------------
# generate_tests
# --------------------------------------------------------------------------------------


def _invalid_cases(tool: ToolSpec, args: dict[str, Any]) -> list[dict[str, Any]]:
    cases: list[dict[str, Any]] = []
    props = tool.input.properties or {}
    for name in tool.input.required or []:
        cases.append(
            {
                "name": f"rejects_missing_{name}",
                "input": {k: v for k, v in args.items() if k != name},
                "expectError": True,
            }
        )
    for name, node in props.items():
        bad: Any = None
        label = ""
        if node.enum:
            bad, label = "not-a-valid-choice", "unknown"
        elif node.type == "string" and node.max_length:
            bad, label = "x" * (node.max_length + 1), "too_long"
        elif node.type in ("integer", "number") and node.minimum is not None:
            bad, label = node.minimum - 1, "below_minimum"
        elif node.type in ("integer", "number") and node.maximum is not None:
            bad, label = node.maximum + 1, "above_maximum"
        if label:
            if isinstance(bad, float) and bad.is_integer() and node.type == "integer":
                bad = int(bad)
            cases.append({"name": f"rejects_{label}_{name}", "input": {**args, name: bad}, "expectError": True})
    return cases[:6]


def _generate_tests(*, manifest: dict[str, Any] | None, tool_name: str | None, **_: Any) -> Answer:
    m = _model(manifest)
    if m is None:
        return Answer(NO_MANIFEST if not manifest else "The manifest is invalid; fix it first.", {"tests": []})
    tool = _tool(m, tool_name)
    if tool is None:
        return Answer("Select a tool to write tests for.", {"tests": []})
    info = ProjectInfo(m)
    args = info.sample_args(tool)
    mocked = auto_mock(info, tool, args)
    happy: dict[str, Any] = {"name": "returns_result_for_valid_input", "input": args}
    if mocked is not None:
        happy["mock"] = mocked[1]
        row = (
            (mocked[1].get("rows") or mocked[1].get("documents") or [None])[0] if isinstance(mocked[1], dict) else None
        )
        if tool.output is not None and tool.output.type == "object" and isinstance(row, dict):
            key = next((k for k in ("id", "name", "title") if isinstance(row.get(k), (int, str))), None)
            if key and key in (tool.output.properties or {}):
                happy["expect"] = {key: row[key]}
    cases = [happy]
    if tool.handler.type in ("sql", "mongo") and tool.output is not None and tool.output.type == "array":
        empty = {"rows": []} if tool.handler.type == "sql" else {"documents": []}
        cases.append({"name": "handles_no_matches", "input": args, "mock": empty})
    cases += _invalid_cases(tool, args)
    valid = []
    for case in cases:
        try:
            valid.append(
                ToolTestCase.model_validate(case).model_dump(by_alias=True, exclude_none=True, exclude_defaults=True)
            )
        except ValueError:
            continue
    lines = [f"{len(valid)} test case(s) for `{tool.name}`:", ""]
    lines += [f"- `{c['name']}`" + (" (expects an error)" if c.get("expectError") else "") for c in valid]
    lines += ["", "Add them to the tool's tests; the generated pytest suite runs them with the mocked handler."]
    return Answer("\n".join(lines), {"tests": valid})


# --------------------------------------------------------------------------------------
# explain_error
# --------------------------------------------------------------------------------------

ERRORS: list[tuple[str, str]] = [
    (
        r"could not determine data type of parameter",
        "PostgreSQL cannot infer the type of a parameter used only in a comparison such as `:status IS NULL`. "
        "Wrap it in a cast: `CAST(:status AS TEXT) IS NULL` (use the column's type).",
    ),
    (
        r"connection refused|ECONNREFUSED|connect call failed|could not connect|can't connect",
        "The server could not reach the database or API. Check the host and port in the integration's environment "
        "variable (`<ID>_DSN`, `<ID>_URI` or `<ID>_BASE_URL`). Inside Docker, `localhost` is the container itself; use "
        "the service name or `host.docker.internal`.",
    ),
    (
        r"password authentication failed|access denied for user|\b1045\b|authentication failed|bad auth",
        "The database rejected the credentials. Fix the user and password in the integration's `_DSN`/`_URI` "
        "variable and confirm the account can connect from this host.",
    ),
    (
        r'relation "?[\w.]+"? does not exist|\b1146\b|table .* doesn\'t exist|no such table',
        "The table does not exist in the database the server is connected to. Check the database name in the DSN "
        "and `defaultSchema`, or create it with the project's development fixtures.",
    ),
    (
        r'column "?[\w.]+"? does not exist|unknown column',
        "A statement references a column the table does not have. Compare the tool's SQL with the real table and "
        "update the statement and the output schema together.",
    ),
    (
        r"read-only transaction|read only|readonly",
        "A write ran on an integration opened read-only. Approve the write tool, set the integration's `readOnly` "
        "to false and use a database account that may write those tables.",
    ),
    (
        r"does not match format|must match format|date-time",
        "A result value does not match the output schema's format. Timestamps need a timezone offset "
        "(`2026-01-05T10:00:00+00:00`); store them as `timestamptz` or keep the database session in UTC.",
    ),
    (
        r"input should be|validation error|field required|-32602|invalid params",
        "The tool's arguments failed validation against its input schema. The message names the field and the rule "
        "it broke (type, length, range or enum); send a valid value or relax the schema.",
    ),
    (
        r"-32601|method not found|unknown tool|tool .* not found",
        "The client called a tool the server does not have. It may be disabled, pending approval (left out of the "
        "generated code) or renamed; approve or enable it and regenerate.",
    ),
    (
        r"\b401\b|unauthori[sz]ed|invalid api key|missing bearer",
        "Authentication failed. Remote clients must send a key listed in `MCP_API_KEYS` (Authorization: Bearer) or "
        "a valid OAuth access token; for APIs, check the integration's `_TOKEN` variable.",
    ),
    (
        r"\b403\b|forbidden|insufficient.scope",
        "The caller is authenticated but lacks a scope this tool requires. Grant the scope to the key or token, or "
        "change the tool's access scopes.",
    ),
    (
        r"\b404\b|not found",
        "The requested item or endpoint was not found. For HTTP tools check the integration's base URL and the "
        "handler path; for lookups confirm the id exists.",
    ),
    (
        r"\b429\b|too many requests|rate limit",
        "A rate limit was hit, either the server's own (`MCP_RATE_LIMIT_PER_MINUTE`) or the upstream API's. Slow "
        "down or raise the limit.",
    ),
    (
        r"timed? ?out|timeout|canceling statement",
        "The operation took longer than allowed. Add an index or a LIMIT, narrow the filters, or raise the tool's "
        "`timeoutSeconds` and the integration's statement timeout together.",
    ),
    (
        r"certificate verify failed|ssl|tls",
        "TLS verification failed. Install the server's CA certificate or fix the hostname; keep `verifyTls` on.",
    ),
    (
        r"enotfound|name or service not known|getaddrinfo|nodename nor servname",
        "The hostname could not be resolved. Check the spelling in the base URL or DSN and the container's DNS.",
    ),
    (
        r"private network|private address|ssrf|egress",
        "The request was blocked because the target resolves to a private address. For internal services set "
        "`allowPrivateNetwork: true` on that integration only.",
    ),
    (
        r"outside the root|path escapes|traversal",
        "A file path pointed outside the filesystem integration's root. Use paths relative to the root.",
    ),
    (
        r"duplicate key|duplicate entry|unique constraint",
        "The insert breaks a unique constraint; a row with that value already exists.",
    ),
    (
        r"foreign key",
        "The row references a parent that does not exist (or still has children when deleting). Create the parent "
        "first or pass an existing id.",
    ),
    (
        r"no module named|modulenotfounderror|cannot find module",
        "A dependency is missing. Run `uv sync` (Python) or `npm install` (TypeScript) in the generated project.",
    ),
    (
        r"address already in use|eaddrinuse",
        "The port is taken by another process. Stop it or set `MCP_PORT` to a free port.",
    ),
    (
        r"environment variable|is not set|keyerror: '\w+'|missing required",
        "A required environment variable is missing. Copy `.env.example` to `.env` and fill in every required value.",
    ),
]


def _explain_error(*, message: str, context: dict[str, Any], **_: Any) -> Answer:
    text = " ".join(str(v) for v in (message, context.get("error"), context.get("logs")) if v)
    matched = [why for pattern, why in ERRORS if re.search(pattern, text, re.IGNORECASE)]
    if not matched:
        return Answer(
            "I don't recognise this error. Check the server log (stderr) around the failure, confirm every required "
            "environment variable is set, and call the tool from the Playground to see the full protocol trace."
        )
    return Answer("**Most likely cause:** " + matched[0] + "".join(f"\n\n**Also possible:** {w}" for w in matched[1:3]))


# --------------------------------------------------------------------------------------
# improve_description
# --------------------------------------------------------------------------------------


def _param_description(name: str, node: SchemaNode, required: bool) -> str:
    parts = [humanize(name).rstrip(".")]
    if node.enum:
        parts.append("one of " + ", ".join(str(v) for v in node.enum))
    elif node.format in ("date", "date-time"):
        parts.append("ISO 8601 " + ("date (YYYY-MM-DD)" if node.format == "date" else "date-time with offset"))
    elif node.minimum is not None and node.maximum is not None:
        parts.append(f"between {node.minimum:g} and {node.maximum:g}")
    elif node.max_length:
        parts.append(f"up to {node.max_length} characters")
    text = ", ".join(parts) + "."
    if not required:
        text += " Optional" + (f"; defaults to {node.default}." if node.default is not None else ".")
    return text


def _improve_description(*, manifest: dict[str, Any] | None, tool_name: str | None, **_: Any) -> Answer:
    m = _model(manifest)
    if m is None:
        return Answer(NO_MANIFEST if not manifest else "The manifest is invalid; fix it first.", None)
    tool = _tool(m, tool_name)
    if tool is None:
        return Answer("Select a tool to improve.", None)
    first = tool.description.split(". ")[0].rstrip(".")
    lead = first if len(first) >= 25 else humanize(tool.name).rstrip(".")
    required = [n for n in tool.input.required or []]
    optional = [n for n in tool.input.properties or {} if n not in required]
    sentences = [lead + "."]
    if required or optional:
        use = []
        if required:
            use.append("requires " + ", ".join(required))
        if optional:
            use.append("optionally filters or pages by " + ", ".join(optional))
        sentences.append(use[0][0].upper() + "; ".join(use)[1:] + ".")
    sentences.append(f"Returns {_output_line(tool.output).replace('`', '')}.")
    if tool.operation == "destructive":
        sentences.append("Permanently deletes data; only call it when the user explicitly asks.")
    elif tool.operation == "write":
        sentences.append("Changes stored data.")
    description = " ".join(sentences)[:4000]
    props = tool.input.properties or {}
    parameters = {
        name: _param_description(name, node, name in required)
        for name, node in props.items()
        if not node.description or len(node.description) < 20
    }
    reply = f"**Suggested description:**\n\n{description}"
    if parameters:
        reply += "\n\n**Parameters:**\n" + "\n".join(f"- `{k}`: {v}" for k, v in parameters.items())
    return Answer(reply, {"description": description, "parameters": parameters})


_TASKS = {
    "chat": _chat,
    "explain": _explain,
    "generate_tool": _generate_tool,
    "generate_schema": _generate_schema,
    "suggest_integrations": _suggest_integrations,
    "review": _findings("review", "review findings"),
    "find_bugs": _findings("bugs", "bugs"),
    "generate_tests": _generate_tests,
    "explain_error": _explain_error,
    "improve_description": _improve_description,
    "security": _findings("security", "security issues"),
    "docs": _docs,
}
