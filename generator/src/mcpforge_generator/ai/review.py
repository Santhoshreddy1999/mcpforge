"""Deterministic review, bug and security findings for a manifest.

These always run, with or without a model: the assistant merges them into model-written reviews so
a review never misses what the linter already knows, and they are the whole answer offline.
"""

from __future__ import annotations

import re
from dataclasses import asdict, dataclass
from typing import Any, Literal

from ..codegen.pipeline import validate
from ..manifest.models import (
    FilesystemIntegration,
    Manifest,
    MongoHandler,
    SqlHandler,
    SqlIntegration,
    ToolSpec,
)
from ..manifest.templating import sql_params, strip_sql_comments_and_literals, structured_refs, text_refs

Kind = Literal["review", "bugs", "security"]
SEVERITY_ORDER = {"error": 0, "warning": 1, "info": 2}

SECURITY_CODES = {
    "absolute_path",
    "anonymous_tool",
    "approval_pending",
    "destructive_without_scope",
    "filesystem_root_too_broad",
    "inline_credentials",
    "inline_secret",
    "insecure_base_url",
    "invalid_fixture_path",
    "private_network_allowed",
    "sql_interpolation",
    "tls_verification_disabled",
    "unauthenticated_http",
    "unauthenticated_writes",
    "unsafe_code",
    "unsafe_sql",
    "write_on_read_only_integration",
}
STYLE_CODES = {"short_description", "undocumented_parameter", "legacy_sse", "empty_server"}
GENERIC_NAMES = {"query", "run", "execute", "exec", "do", "call", "get", "fetch", "tool", "action", "process", "handle"}
_UNTYPED_NULL = re.compile(r"(?<![:\w]):([A-Za-z_]\w*)\s+IS\s+(?:NOT\s+)?NULL\b", re.IGNORECASE)


@dataclass(frozen=True)
class Finding:
    severity: str
    code: str
    path: str
    message: str
    suggestion: str = ""

    def to_dict(self) -> dict[str, str]:
        return asdict(self)


def _tool_path(m: Manifest, tool: ToolSpec) -> str:
    return f"tools[{m.tools.index(tool)}]"


def _bug_checks(m: Manifest) -> list[Finding]:
    out: list[Finding] = []
    for tool in m.tools:
        path = _tool_path(m, tool)
        h = tool.handler
        if isinstance(h, SqlHandler):
            sql = strip_sql_comments_and_literals(h.statement)
            integ = m.integration(h.integration)
            first = (sql.split(None, 1) or [""])[0].upper()
            if re.search(r"\bSELECT\s+\*", sql, re.IGNORECASE):
                out.append(
                    Finding(
                        "warning",
                        "select_star",
                        f"{path}.handler.statement",
                        "SELECT * returns whatever columns the table has today, so the output schema drifts when "
                        "the table changes.",
                        "List the columns the tool returns.",
                    )
                )
            if first in ("UPDATE", "DELETE") and not re.search(r"\bWHERE\b", sql, re.IGNORECASE):
                out.append(
                    Finding(
                        "error",
                        "write_without_where",
                        f"{path}.handler.statement",
                        f"{first} without WHERE changes every row in the table.",
                        "Add a WHERE clause on the row's key.",
                    )
                )
            if first in ("SELECT", "WITH") and h.mode == "many" and not re.search(r"\b(LIMIT|FETCH)\b", sql, re.I):
                out.append(
                    Finding(
                        "info",
                        "unbounded_select",
                        f"{path}.handler.statement",
                        f"The query has no LIMIT; results are cut at maxRows ({h.max_rows}) "
                        "without telling the client.",
                        "Add LIMIT :limit with a bounded limit parameter.",
                    )
                )
            if first == "SELECT" and h.mode == "one" and not re.search(r"\bWHERE\b", sql, re.IGNORECASE):
                out.append(
                    Finding(
                        "warning",
                        "one_without_filter",
                        f"{path}.handler.statement",
                        "A single-row query without WHERE returns an arbitrary row.",
                        "Filter by the row's key.",
                    )
                )
            if isinstance(integ, SqlIntegration) and integ.type == "postgres":
                for name in dict.fromkeys(_UNTYPED_NULL.findall(sql)):
                    out.append(
                        Finding(
                            "error",
                            "untyped_null_check",
                            f"{path}.handler.statement",
                            f"PostgreSQL cannot infer the type of :{name} in ':{name} IS NULL' and rejects the query "
                            "with 'could not determine data type of parameter'.",
                            f"Write CAST(:{name} AS <type>) IS NULL.",
                        )
                    )
            if isinstance(integ, SqlIntegration) and tool.timeout_seconds * 1000 < integ.statement_timeout_ms:
                out.append(
                    Finding(
                        "info",
                        "timeout_below_statement_timeout",
                        f"{path}.timeoutSeconds",
                        f"The tool gives up after {tool.timeout_seconds:g}s while the database allows "
                        f"{integ.statement_timeout_ms / 1000:g}s, so slow queries keep running after the client "
                        "saw a timeout.",
                        "Keep the statement timeout below the tool timeout.",
                    )
                )
        if isinstance(h, MongoHandler) and h.operation == "find" and h.limit is None:
            out.append(
                Finding(
                    "warning",
                    "unbounded_find",
                    f"{path}.handler.limit",
                    "find without a limit can return the whole collection.",
                    "Set limit, ideally to a bounded {limit} parameter.",
                )
            )
        used = _handler_refs(tool)
        if used is not None:
            for name in tool.input.properties or {}:
                if name not in used:
                    out.append(
                        Finding(
                            "warning",
                            "unused_parameter",
                            f"{path}.input.properties.{name}",
                            f"Parameter '{name}' is accepted but never reaches the handler, so it has no effect.",
                            "Use it in the handler or remove it.",
                        )
                    )
    return out


def _handler_refs(tool: ToolSpec) -> set[str] | None:
    h = tool.handler
    if h.type in ("code", "static"):
        return None
    if h.type == "sql":
        return {p.name for p in sql_params(h.statement)}
    if h.type == "llm":
        return text_refs(h.prompt) | text_refs(h.system)
    return structured_refs(h.model_dump(exclude={"type", "integration"}))


def _review_checks(m: Manifest) -> list[Finding]:
    out: list[Finding] = []
    if not m.metadata.description:
        out.append(
            Finding(
                "info",
                "missing_server_description",
                "metadata.description",
                "The server has no description; clients show it when users pick servers.",
                "Describe what the server is for in one sentence.",
            )
        )
    if len(m.active_tools) > 30:
        out.append(
            Finding(
                "warning",
                "too_many_tools",
                "tools",
                f"{len(m.active_tools)} tools is a lot for a model to choose from; selection accuracy drops.",
                "Split the server by domain or merge overlapping tools.",
            )
        )
    seen: dict[str, str] = {}
    for tool in m.tools:
        path = _tool_path(m, tool)
        if tool.name.lower() in GENERIC_NAMES:
            out.append(
                Finding(
                    "warning",
                    "generic_tool_name",
                    f"{path}.name",
                    f"'{tool.name}' does not say what the tool does, so models pick it at the wrong time.",
                    "Use verb_noun names such as list_orders or create_invoice.",
                )
            )
        if tool.output is None and tool.handler.type != "code":
            out.append(
                Finding(
                    "warning",
                    "missing_output_schema",
                    f"{path}.output",
                    "Without an output schema the result is unvalidated text and clients cannot rely on its shape.",
                    "Declare the output schema.",
                )
            )
        if tool.output is not None and tool.output.type == "array" and "limit" not in (tool.input.properties or {}):
            out.append(
                Finding(
                    "info",
                    "list_without_limit",
                    f"{path}.input",
                    "This tool returns a list but the caller cannot ask for fewer results.",
                    "Add a bounded limit parameter.",
                )
            )
        key = tool.description.strip().lower()
        if key in seen:
            out.append(
                Finding(
                    "warning",
                    "duplicate_description",
                    f"{path}.description",
                    f"'{tool.name}' has the same description as '{seen[key]}', so models cannot tell them apart.",
                    "Say what makes each tool different.",
                )
            )
        seen.setdefault(key, tool.name)
    return out


def _security_checks(m: Manifest) -> list[Finding]:
    out: list[Finding] = []
    sec = m.security
    if "*" in sec.cors_origins:
        out.append(
            Finding(
                "warning",
                "cors_wildcard",
                "security.corsOrigins",
                "Any website can call this server from a visitor's browser.",
                "List the exact origins that need browser access.",
            )
        )
    if sec.rate_limit is None and m.has_http:
        out.append(
            Finding(
                "warning",
                "no_rate_limit",
                "security.rateLimit",
                "The HTTP endpoint has no rate limit, so one client can exhaust the server and its databases.",
                "Set requestsPerMinute and burst.",
            )
        )
    if sec.max_request_bytes > 10 * 1024 * 1024:
        out.append(
            Finding(
                "warning",
                "large_request_limit",
                "security.maxRequestBytes",
                f"Requests up to {sec.max_request_bytes // (1024 * 1024)} MiB are accepted.",
                "Keep the limit near the largest legitimate request.",
            )
        )
    if m.observability.log_level == "DEBUG":
        out.append(
            Finding(
                "info",
                "debug_logging",
                "observability.logLevel",
                "DEBUG logging is verbose and may include request details.",
                "Use INFO in production.",
            )
        )
    for tool in m.active_tools:
        path = _tool_path(m, tool)
        if tool.requires_approval and m.auth.type != "none" and not tool.access.scopes:
            out.append(
                Finding(
                    "warning",
                    "write_without_scope",
                    f"{path}.access.scopes",
                    f"Every authenticated client can call write tool '{tool.name}'.",
                    "Require a scope such as 'write' so read-only keys cannot change data.",
                )
            )
        if tool.requires_approval and tool.approval.status == "approved":
            out.append(
                Finding(
                    "info",
                    "approved_write",
                    f"{path}.approval",
                    f"Write tool '{tool.name}' is approved and live; changing its handler should send it back "
                    "for review.",
                )
            )
        if tool.handler.type == "code":
            out.append(
                Finding(
                    "warning",
                    "custom_code",
                    f"{path}.handler",
                    f"'{tool.name}' runs custom code inside the server with the server's credentials.",
                    "Review the code and keep it to the integrations it needs.",
                )
            )
        if tool.handler.type == "llm" and text_refs(tool.handler.prompt):
            out.append(
                Finding(
                    "info",
                    "prompt_injection",
                    f"{path}.handler.prompt",
                    "Caller text is inserted into an LLM prompt, so callers can steer the model's answer.",
                    "Treat the output as untrusted text; never let it trigger writes on its own.",
                )
            )
    for i, integ in enumerate(m.integrations):
        path = f"integrations[{i}]"
        if getattr(integ, "read_only", True) is False:
            out.append(
                Finding(
                    "info",
                    "writable_integration",
                    f"{path}.readOnly",
                    f"'{integ.id}' connects with write access.",
                    "Use a database account that can only write the tables these tools change.",
                )
            )
        if isinstance(integ, FilesystemIntegration) and not integ.read_only and not integ.allowed_extensions:
            out.append(
                Finding(
                    "warning",
                    "unrestricted_file_writes",
                    f"{path}.allowedExtensions",
                    "Tools can write files of any type under the root.",
                    "Limit allowedExtensions to the file types the tools need.",
                )
            )
    return out


def find_issues(manifest: dict[str, Any] | Manifest, kind: Kind, *, tool_name: str | None = None) -> list[Finding]:
    """Findings of one kind, most severe first; ``tool_name`` narrows them to one tool."""
    validation = validate(manifest)
    if validation.manifest is None:
        return [Finding("error", "schema", e.path, e.message) for e in validation.schema_errors]
    m = validation.manifest
    lint_findings = [
        Finding(i.severity, i.code, i.path, i.message, i.hint or "")
        for i in validation.lint.issues
        if (kind == "security" and i.code in SECURITY_CODES)
        or (kind == "bugs" and i.code not in SECURITY_CODES and i.code not in STYLE_CODES)
        or kind == "review"
    ]
    extra = {"review": _review_checks, "bugs": _bug_checks, "security": _security_checks}[kind](m)
    if kind == "review":
        extra += [f for f in _bug_checks(m) if f.severity == "error"]
    found = list({(f.code, f.path): f for f in [*lint_findings, *extra]}.values())
    if tool_name:
        tool = m.tool(tool_name)
        if tool is None:
            return []
        prefix = _tool_path(m, tool)
        found = [f for f in found if f.path == prefix or f.path.startswith((prefix + ".", prefix + "["))]
    return sorted(found, key=lambda f: (SEVERITY_ORDER.get(f.severity, 3), f.path))


def summarize(findings: list[Finding], *, subject: str) -> str:
    """Markdown summary of findings for the assistant's reply."""
    if not findings:
        return f"No {subject} found."
    counts = {s: sum(1 for f in findings if f.severity == s) for s in SEVERITY_ORDER}
    head = ", ".join(f"{n} {s}{'s' if n != 1 else ''}" for s, n in counts.items() if n)
    lines = [f"**{head}**", ""]
    for f in findings:
        fix = f" *Fix:* {f.suggestion}" if f.suggestion else ""
        lines.append(f"- **{f.severity}** `{f.path}`: {f.message}{fix}")
    return "\n".join(lines)
