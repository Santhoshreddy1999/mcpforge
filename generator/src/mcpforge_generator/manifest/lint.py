"""Semantic validation of manifests beyond what the JSON Schema can express.

Errors block code generation. Warnings are surfaced in the builder UI and in generated
READMEs but never silently "fixed".
"""

from __future__ import annotations

import keyword
import re
from dataclasses import dataclass, field
from typing import Any, Literal
from urllib.parse import urlparse

from .models import (
    CodeHandler,
    FilesystemHandler,
    FilesystemIntegration,
    HttpHandler,
    LlmHandler,
    LlmIntegration,
    Manifest,
    MongoHandler,
    MongoIntegration,
    PromptSpec,
    RedisHandler,
    RedisIntegration,
    ResourceSpec,
    RestIntegration,
    SchemaNode,
    SqlHandler,
    SqlIntegration,
    StaticHandler,
    ToolSpec,
)
from .templating import (
    BUILTIN_VALUES,
    PROMPT_BUILTINS,
    STRUCTURED_PLACEHOLDER,
    classify_sql,
    optional_segments,
    required_refs,
    sql_params,
    structured_refs,
    text_refs,
)

Severity = Literal["error", "warning", "info"]

_SECRET_KEY = re.compile(
    r"(authorization|api[-_]?key|token|secret|password|passwd|cookie|session|private[-_]?key)", re.IGNORECASE
)
_SECRET_VALUE = re.compile(
    r"(sk-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{16,}|"
    r"xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|"
    r"eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})"
)
_URL_CREDENTIALS = re.compile(r"^[a-z][a-z0-9+.-]*://[^/@\s:]+:[^/@\s]+@", re.IGNORECASE)
_FORBIDDEN_CODE = re.compile(
    r"\b(eval|exec|compile|__import__|os\.system|subprocess|child_process|Function\s*\(|pickle\.loads|marshal\.loads)\b"
)
_MONGO_FORBIDDEN_OPS = {"$where", "$function", "$accumulator", "$out", "$merge"}
HARD_KEYWORDS = set(keyword.kwlist)


@dataclass
class Issue:
    severity: Severity
    code: str
    path: str
    message: str
    hint: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "severity": self.severity,
            "code": self.code,
            "path": self.path,
            "message": self.message,
            "hint": self.hint,
        }


@dataclass
class LintReport:
    issues: list[Issue] = field(default_factory=list)

    def add(self, severity: Severity, code: str, path: str, message: str, hint: str | None = None) -> None:
        self.issues.append(Issue(severity, code, path, message, hint))

    @property
    def errors(self) -> list[Issue]:
        return [i for i in self.issues if i.severity == "error"]

    @property
    def warnings(self) -> list[Issue]:
        return [i for i in self.issues if i.severity == "warning"]

    @property
    def ok(self) -> bool:
        return not self.errors

    def to_dict(self) -> dict[str, Any]:
        return {
            "ok": self.ok,
            "errors": len(self.errors),
            "warnings": len(self.warnings),
            "issues": [i.to_dict() for i in self.issues],
        }


def lint(manifest: Manifest) -> LintReport:
    report = LintReport()
    _check_uniqueness(manifest, report)
    _check_integrations(manifest, report)
    for idx, tool in enumerate(manifest.tools):
        _check_tool(manifest, tool, f"tools[{idx}]", report)
    for idx, res in enumerate(manifest.resources):
        _check_resource(manifest, res, f"resources[{idx}]", report)
    for idx, prompt in enumerate(manifest.prompts):
        _check_prompt(manifest, prompt, f"prompts[{idx}]", report)
    _check_dependencies(manifest, report)
    _check_auth_and_security(manifest, report)
    _check_dev_fixtures(manifest, report)
    if not manifest.active_tools and not manifest.active_resources and not manifest.active_prompts:
        report.add(
            "warning",
            "empty_server",
            "tools",
            "The server exposes no enabled tools, resources or prompts.",
            "Add a tool or enable an existing one.",
        )
    return report


def _dupes(values: list[str]) -> set[str]:
    seen: set[str] = set()
    return {v for v in values if v in seen or seen.add(v)}  # type: ignore[func-returns-value]


def _check_uniqueness(m: Manifest, r: LintReport) -> None:
    for name in _dupes([t.name for t in m.tools]):
        r.add("error", "duplicate_tool", "tools", f"Tool name {name!r} is used more than once.")
    for name in _dupes([x.name for x in m.resources]):
        r.add("error", "duplicate_resource", "resources", f"Resource name {name!r} is used more than once.")
    for uri in _dupes([x.uri for x in m.resources]):
        r.add("error", "duplicate_resource_uri", "resources", f"Resource URI {uri!r} is used more than once.")
    for name in _dupes([p.name for p in m.prompts]):
        r.add("error", "duplicate_prompt", "prompts", f"Prompt name {name!r} is used more than once.")
    for iid in _dupes([i.id for i in m.integrations]):
        r.add("error", "duplicate_integration", "integrations", f"Integration id {iid!r} is used more than once.")
    for name in _dupes([e.name for e in m.env]):
        r.add("error", "duplicate_env", "env", f"Environment variable {name!r} is declared more than once.")


def _check_integrations(m: Manifest, r: LintReport) -> None:
    used = set()
    for t in m.tools:
        if hasattr(t.handler, "integration"):
            used.add(t.handler.integration)  # type: ignore[union-attr]
    for res in m.resources:
        if hasattr(res.handler, "integration"):
            used.add(res.handler.integration)  # type: ignore[union-attr]
    for idx, integ in enumerate(m.integrations):
        path = f"integrations[{idx}]"
        if integ.id not in used:
            r.add("info", "unused_integration", path, f"Integration {integ.id!r} is not used by any tool or resource.")
        if isinstance(integ, RestIntegration):
            url = integ.base_url
            parsed = urlparse(url)
            if parsed.scheme not in ("http", "https") or not parsed.hostname:
                r.add("error", "invalid_base_url", f"{path}.baseUrl", f"{url!r} is not an absolute http(s) URL.")
            elif parsed.scheme == "http" and parsed.hostname not in ("localhost", "127.0.0.1"):
                r.add(
                    "warning",
                    "insecure_base_url",
                    f"{path}.baseUrl",
                    "Plain HTTP exposes credentials and data in transit.",
                    "Use https://.",
                )
            if _URL_CREDENTIALS.search(url):
                r.add(
                    "error",
                    "inline_credentials",
                    f"{path}.baseUrl",
                    "Credentials must not be embedded in URLs.",
                    f"Remove them and set {integ.id.upper()}_TOKEN / _API_KEY via environment variables.",
                )
            if not integ.verify_tls:
                r.add(
                    "warning",
                    "tls_verification_disabled",
                    f"{path}.verifyTls",
                    "TLS certificate verification is disabled.",
                )
            if integ.allow_private_network:
                r.add(
                    "warning",
                    "private_network_allowed",
                    f"{path}.allowPrivateNetwork",
                    "Requests to private/loopback networks are allowed; this weakens SSRF protection.",
                )
            auth = integ.auth
            if auth.type == "api_key_header" and not auth.header_name:
                r.add(
                    "error", "missing_header_name", f"{path}.auth.headerName", "api_key_header auth needs headerName."
                )
            if auth.type == "api_key_query" and not auth.query_param:
                r.add("error", "missing_query_param", f"{path}.auth.queryParam", "api_key_query auth needs queryParam.")
            for hk, hv in integ.headers.items():
                _check_inline_secret(hk, hv, f"{path}.headers.{hk}", r)
        elif isinstance(integ, SqlIntegration) and integ.pool_min > integ.pool_max:
            r.add("error", "invalid_pool", f"{path}.poolMin", "poolMin must be <= poolMax.")
        elif isinstance(integ, FilesystemIntegration) and integ.root.strip() in ("/", "\\", "~", "C:\\"):
            r.add(
                "error",
                "filesystem_root_too_broad",
                f"{path}.root",
                "Exposing the filesystem root is not allowed.",
                "Point root at a dedicated data directory.",
            )


_FIXTURE_TYPES = {
    "sql": ("postgres", "mysql"),
    "mongo": ("mongodb",),
    "mongo_indexes": ("mongodb",),
    "redis": ("redis",),
    "files": ("filesystem",),
}


def _camel(name: str) -> str:
    head, *rest = name.split("_")
    return head + "".join(part.title() for part in rest)


def _check_dev_fixtures(m: Manifest, r: LintReport) -> None:
    fixtures = m.dev_fixtures
    for kind, types in _FIXTURE_TYPES.items():
        for integ_id in getattr(fixtures, kind):
            integ = m.integration(integ_id)
            if integ is None or integ.type not in types:
                r.add(
                    "error",
                    "invalid_fixture_target",
                    f"devFixtures.{_camel(kind)}.{integ_id}",
                    f"{integ_id!r} is not a {' or '.join(types)} integration.",
                )
    for integ_id, entries in fixtures.files.items():
        for rel in entries:
            parts = rel.replace("\\", "/").split("/")
            if rel.startswith(("/", "\\", "~")) or ".." in parts or ":" in parts[0] or not rel.strip():
                r.add(
                    "error",
                    "invalid_fixture_path",
                    f"devFixtures.files.{integ_id}",
                    f"Fixture path {rel!r} must be relative and stay inside the integration root.",
                )


def _check_inline_secret(key: str, value: Any, path: str, r: LintReport) -> None:
    if not isinstance(value, str):
        return
    if _SECRET_VALUE.search(value) or (
        _SECRET_KEY.search(key) and value and "{" not in value and not value.startswith("${")
    ):
        r.add(
            "error",
            "inline_secret",
            path,
            "A credential appears to be stored inline in the manifest.",
            "Credentials are read from environment variables; remove the value from the manifest.",
        )


def _schema_props(schema: SchemaNode) -> dict[str, SchemaNode]:
    return schema.properties or {}


def _check_schema(node: SchemaNode, path: str, r: LintReport, *, top_level: bool = False) -> None:
    if node.type == "object":
        props = node.properties or {}
        for req in node.required or []:
            if req not in props:
                r.add("error", "unknown_required", f"{path}.required", f"Required property {req!r} is not defined.")
        for name, child in props.items():
            # Tool arguments become Python parameters; nested and output properties can be aliased.
            if top_level and not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{0,63}", name):
                r.add(
                    "error",
                    "invalid_property_name",
                    f"{path}.properties.{name}",
                    f"Argument name {name!r} must start with a letter and contain only letters, digits and _.",
                )
            elif not top_level and not re.fullmatch(r"[A-Za-z_$][A-Za-z0-9_$.-]{0,63}", name):
                r.add(
                    "error",
                    "invalid_property_name",
                    f"{path}.properties.{name}",
                    f"Property name {name!r} must be 1-64 characters of letters, digits, _, $, . or -, "
                    "not starting with a digit.",
                )
            elif top_level and (name in HARD_KEYWORDS or name == "ctx"):
                r.add(
                    "error",
                    "reserved_property_name",
                    f"{path}.properties.{name}",
                    f"Argument name {name!r} is reserved.",
                    f"Rename it, e.g. {name}_value, and map it in the handler.",
                )
            _check_schema(child, f"{path}.properties.{name}", r)
    elif node.properties or node.required:
        r.add("error", "properties_on_non_object", path, "properties/required are only valid on object schemas.")
    if node.type == "array":
        if node.items is None:
            r.add("error", "array_without_items", path, "Array schemas must define items.")
        else:
            _check_schema(node.items, f"{path}.items", r)
    elif node.items is not None:
        r.add("error", "items_on_non_array", path, "items is only valid on array schemas.")
    if node.format and node.type != "string":
        r.add("error", "format_on_non_string", path, "format is only valid on string schemas.")
    if node.enum is not None:
        expected = {"string": str, "integer": int, "number": (int, float)}.get(node.type)
        if expected is None or not all(isinstance(v, expected) and not isinstance(v, bool) for v in node.enum):
            r.add(
                "error", "invalid_enum", path, f"enum values must all be of type {node.type} (string/integer/number)."
            )
    if node.pattern:
        try:
            re.compile(node.pattern)
        except re.error as exc:
            r.add("error", "invalid_pattern", f"{path}.pattern", f"Invalid regular expression: {exc}.")
    for lo, hi, label in (
        (node.min_length, node.max_length, "Length"),
        (node.min_items, node.max_items, "Items"),
        (node.minimum, node.maximum, "imum"),
    ):
        if lo is not None and hi is not None and lo > hi:
            r.add("error", "invalid_range", path, f"min{label} is greater than max{label}.")
    if node.type in ("string",) and (node.minimum is not None or node.maximum is not None):
        r.add("error", "numeric_bound_on_string", path, "minimum/maximum apply to numbers only.")


def _check_tool(m: Manifest, t: ToolSpec, path: str, r: LintReport) -> None:
    if t.input.type != "object":
        r.add("error", "input_not_object", f"{path}.input", "Tool input schema must be an object.")
    _check_schema(t.input, f"{path}.input", r, top_level=True)
    if t.output is not None:
        _check_schema(t.output, f"{path}.output", r)
    params = set(_schema_props(t.input))
    if len(t.description) < 20:
        r.add(
            "warning",
            "short_description",
            f"{path}.description",
            "Short descriptions make it hard for models to choose the right tool.",
            "Explain what the tool does, when to use it and what it returns.",
        )
    for pname, pnode in _schema_props(t.input).items():
        if not pnode.description:
            r.add(
                "info",
                "undocumented_parameter",
                f"{path}.input.properties.{pname}",
                f"Parameter {pname!r} has no description.",
            )
    if t.requires_approval:
        if t.approval.status == "pending" or t.approval.status == "not_required":
            r.add(
                "warning",
                "approval_pending",
                f"{path}.approval",
                f"{t.operation.title()} tool {t.name!r} is not approved and will not be registered.",
                "Review the tool and approve it to enable it in generated servers.",
            )
        elif t.approval.status == "rejected":
            r.add("info", "approval_rejected", f"{path}.approval", f"Tool {t.name!r} was rejected and is excluded.")
    if t.annotations is not None and t.annotations.read_only_hint and t.operation != "read":
        r.add(
            "error", "annotation_mismatch", f"{path}.annotations", "readOnlyHint is true but the tool performs writes."
        )
    if t.operation == "destructive" and not t.access.scopes and m.auth.type != "none":
        r.add(
            "warning",
            "destructive_without_scope",
            f"{path}.access.scopes",
            "Destructive tools should require a dedicated scope.",
        )
    _check_handler(m, t.handler, params, path, r, operation=t.operation, tool=t)
    _check_output_shape(t, path, r)


def handler_result_shape(h: Any) -> Literal["array", "object", "scalar", "any"]:
    """The JSON shape a handler produces, used to sanity-check declared output schemas."""
    match h:
        case SqlHandler():
            return {"many": "array", "one": "object", "execute": "object"}.get(h.mode, "scalar")  # type: ignore[return-value]
        case MongoHandler():
            return "array" if h.operation in ("find", "aggregate") else "scalar" if h.operation == "count" else "object"
        case RedisHandler():
            if h.command in ("lrange", "smembers", "scan"):
                return "array"
            if h.command in ("hgetall", "set", "delete", "hset", "hdel", "lpush", "sadd"):
                return "object"
            return "scalar"
        case FilesystemHandler():
            return "array" if h.operation in ("list_dir", "search") else "object"
    return "any"


def _check_output_shape(t: ToolSpec, path: str, r: LintReport) -> None:
    if t.output is None:
        return
    shape = handler_result_shape(t.handler)
    declared = t.output.type
    if (shape == "array" and declared != "array") or (shape == "object" and declared != "object"):
        r.add(
            "warning",
            "output_shape_mismatch",
            f"{path}.output",
            f"The {t.handler.type} handler returns {'a list' if shape == 'array' else 'an object'}, "
            f"but the output schema is {declared!r}; calls will fail output validation.",
            "Make the output schema an array of rows/documents."
            if shape == "array"
            else "Make the output schema an object.",
        )


def _check_resource(m: Manifest, res: ResourceSpec, path: str, r: LintReport) -> None:
    template_vars = set(re.findall(r"\{([A-Za-z_][A-Za-z0-9_]*)\}", res.uri))
    if re.search(r"\{\$", res.uri):
        r.add(
            "error",
            "builtin_in_uri",
            f"{path}.uri",
            "URI variables come from the client; built-in values such as {$now} belong in the handler.",
        )
    for var in template_vars:
        if var in HARD_KEYWORDS or var == "ctx":
            r.add("error", "reserved_property_name", f"{path}.uri", f"URI variable {var!r} is reserved.")
    for var in sorted(set(res.parameter_types) - template_vars):
        r.add(
            "error",
            "unknown_uri_variable",
            f"{path}.parameterTypes.{var}",
            f"{var!r} is not a variable of the URI template {res.uri!r}.",
        )
    if isinstance(res.handler, SqlHandler):
        kind, _ = classify_sql(res.handler.statement)
        if kind == "write":
            r.add("error", "resource_writes", f"{path}.handler", "Resources must be read-only.")
        for var in sorted(template_vars - set(res.parameter_types)):
            cast = rf"CAST\s*\(\s*:{var}\s+AS\b|:{var}::"
            if re.search(cast, res.handler.statement, re.IGNORECASE):
                r.add(
                    "warning",
                    "untyped_uri_variable",
                    f"{path}.parameterTypes",
                    f"URI variable {var!r} is cast in SQL but arrives as a string; drivers such as asyncpg "
                    "reject strings for typed parameters.",
                    f"Declare parameterTypes: {{{var}: integer}} (or number/boolean) and drop the cast.",
                )
    if isinstance(res.handler, HttpHandler) and res.handler.method != "GET":
        r.add("error", "resource_writes", f"{path}.handler.method", "Resources may only use GET requests.")
    if isinstance(res.handler, (MongoHandler, RedisHandler, FilesystemHandler)):
        op = getattr(res.handler, "operation", None) or getattr(res.handler, "command", None)
        if op in {
            "insert_one",
            "update_one",
            "delete_one",
            "set",
            "delete",
            "incr",
            "expire",
            "hset",
            "hdel",
            "lpush",
            "sadd",
            "write_text",
            "append_text",
        }:
            r.add("error", "resource_writes", f"{path}.handler", "Resources must be read-only.")
    _check_handler(m, res.handler, template_vars, path, r, operation="read", tool=None)


def _check_prompt(m: Manifest, p: PromptSpec, path: str, r: LintReport) -> None:
    args = {a.name for a in p.arguments}
    for idx, arg in enumerate(p.arguments):
        if m.runtime.language == "python" and arg.name in HARD_KEYWORDS:
            r.add(
                "error",
                "reserved_argument_name",
                f"{path}.arguments[{idx}].name",
                f"Prompt argument name {arg.name!r} is a reserved word.",
            )
        if arg.required and arg.default is not None:
            r.add(
                "info",
                "default_on_required_argument",
                f"{path}.arguments[{idx}].default",
                f"Prompt argument {arg.name!r} is required, so its default is never used.",
            )
    for name in _dupes([a.name for a in p.arguments]):
        r.add("error", "duplicate_argument", f"{path}.arguments", f"Prompt argument {name!r} is declared twice.")
    for idx, msg in enumerate(p.messages):
        for ref in sorted(text_refs(msg.content) - args - PROMPT_BUILTINS):
            r.add(
                "error",
                "unknown_placeholder",
                f"{path}.messages[{idx}]",
                f"Placeholder {{{{{ref}}}}} does not match any prompt argument.",
                f"Prompts can also use {', '.join(sorted(PROMPT_BUILTINS))}." if ref.startswith("$") else None,
            )


def _check_refs(refs: set[str], params: set[str], path: str, r: LintReport) -> None:
    for ref in sorted(refs - params):
        if ref.startswith("$"):
            if ref not in BUILTIN_VALUES:
                r.add(
                    "error",
                    "unknown_builtin",
                    path,
                    f"{ref} is not a built-in value.",
                    f"Built-in values: {', '.join(BUILTIN_VALUES)}.",
                )
            continue
        r.add(
            "error",
            "unknown_placeholder",
            path,
            f"Placeholder {{{ref}}} does not match any input parameter.",
            f"Available parameters: {', '.join(sorted(params)) or '(none)'}.",
        )


def _check_handler(
    m: Manifest, h: Any, params: set[str], path: str, r: LintReport, *, operation: str, tool: ToolSpec | None
) -> None:
    hpath = f"{path}.handler"
    integ = m.integration(h.integration) if hasattr(h, "integration") else None
    # Pending or disabled write tools are not generated; flipping readOnly can wait for approval.
    ro_severity = "error" if tool is None or tool.name in {t.name for t in m.active_tools} else "warning"
    if hasattr(h, "integration") and integ is None:
        r.add("error", "unknown_integration", f"{hpath}.integration", f"Integration {h.integration!r} does not exist.")
        return
    expected = {
        HttpHandler: (RestIntegration, "rest"),
        SqlHandler: (SqlIntegration, "postgres or mysql"),
        MongoHandler: (MongoIntegration, "mongodb"),
        RedisHandler: (RedisIntegration, "redis"),
        FilesystemHandler: (FilesystemIntegration, "filesystem"),
        LlmHandler: (LlmIntegration, "llm"),
    }
    for handler_type, (integ_type, label) in expected.items():
        if isinstance(h, handler_type) and not isinstance(integ, integ_type):
            r.add(
                "error",
                "integration_type_mismatch",
                f"{hpath}.integration",
                f"{h.type} handlers need a {label} integration, got {integ.type!r}.",
            )  # type: ignore[union-attr]
            return

    if getattr(h, "type", None) not in ("sql", "llm", "code", "static"):
        for segment in optional_segments(h.model_dump(exclude={"type", "integration"})):
            if not STRUCTURED_PLACEHOLDER.search(segment):
                r.add(
                    "info",
                    "optional_segment_without_placeholder",
                    hpath,
                    f"Optional segment {{?{segment}}} has no placeholder, so it is always included.",
                )

    writes = False
    match h:
        case HttpHandler():
            _check_refs(structured_refs([h.path, h.query, h.headers, h.body]), params, hpath, r)
            if tool is not None:
                props = _schema_props(tool.input)
                required = set(tool.input.required or [])
                for ref in sorted(required_refs(h.path)):
                    prop = props.get(ref)
                    if prop is not None and ref not in required and not prop.has_default:
                        r.add(
                            "warning",
                            "optional_path_parameter",
                            f"{hpath}.path",
                            f"Path placeholder {{{ref}}} uses the optional parameter {ref!r}, "
                            "so calls without it fail.",
                            f"Make {ref!r} required, give it a default, or wrap that part of the path in an optional "
                            f"segment such as {{? /{{{ref}}}}}.",
                        )
            if not h.path.startswith("/") or h.path.startswith("//"):
                r.add(
                    "error",
                    "absolute_path",
                    f"{hpath}.path",
                    "Handler paths must start with a single '/' and are always relative to the integration "
                    "baseUrl, so tool input can never change the request host.",
                )
            for hk, hv in h.headers.items():
                _check_inline_secret(hk, hv, f"{hpath}.headers.{hk}", r)
            writes = h.method != "GET"
            if h.body is not None and h.method == "GET":
                r.add("error", "body_on_get", f"{hpath}.body", "GET requests cannot have a body.")
        case SqlHandler():
            kind, problems = classify_sql(h.statement)
            for p in problems:
                r.add(
                    "error",
                    "unsafe_sql",
                    f"{hpath}.statement",
                    p,
                    "Generated servers only run single parameterized DML statements.",
                )
            names = {p.name for p in sql_params(h.statement)}
            _check_refs(names, params, f"{hpath}.statement", r)
            if re.search(r"\{\$?[A-Za-z_][A-Za-z0-9_]*\}", h.statement):
                r.add(
                    "error",
                    "sql_interpolation",
                    f"{hpath}.statement",
                    "SQL must use :param bind parameters, never string interpolation.",
                )
            writes = kind == "write"
            if writes and h.mode in ("many", "one", "scalar") and not re.search(r"\bRETURNING\b", h.statement, re.I):
                r.add(
                    "warning",
                    "write_without_returning",
                    f"{hpath}.mode",
                    "Write statements return no rows unless they use RETURNING; consider mode 'execute'.",
                )
            if kind == "read" and h.mode == "execute":
                r.add("warning", "read_with_execute", f"{hpath}.mode", "A SELECT with mode 'execute' returns no rows.")
            if h.require_match and h.mode != "execute":
                r.add(
                    "info",
                    "require_match_ignored",
                    f"{hpath}.requireMatch",
                    "requireMatch only applies to mode 'execute'; mode 'one' already fails when no row is returned.",
                )
            if writes and isinstance(integ, SqlIntegration) and integ.read_only:
                r.add(
                    ro_severity,
                    "write_on_read_only_integration",
                    f"{hpath}.statement",
                    f"Integration {integ.id!r} is read-only.",
                    "Set readOnly: false on the integration after confirming the database user's privileges.",
                )
        case MongoHandler():
            _check_refs(
                structured_refs(
                    [h.filter, h.document, h.update, h.pipeline, h.limit if isinstance(h.limit, str) else None]
                ),
                params,
                hpath,
                r,
            )
            for op in sorted(_mongo_operators([h.filter, h.update, h.pipeline]) & _MONGO_FORBIDDEN_OPS):
                r.add("error", "unsafe_mongo_operator", hpath, f"MongoDB operator {op} is not allowed.")
            writes = h.operation in ("insert_one", "update_one", "delete_one")
            if h.operation == "insert_one" and not h.document:
                r.add("error", "missing_document", f"{hpath}.document", "insert_one needs a document template.")
            if h.operation == "update_one" and not h.update:
                r.add("error", "missing_update", f"{hpath}.update", "update_one needs an update template.")
            if h.operation in ("update_one", "delete_one") and not h.filter:
                r.add("error", "unbounded_write", f"{hpath}.filter", f"{h.operation} needs a filter.")
            if h.operation == "aggregate" and not h.pipeline:
                r.add("error", "missing_pipeline", f"{hpath}.pipeline", "aggregate needs a pipeline.")
            if h.require_match and h.operation not in ("update_one", "delete_one"):
                r.add(
                    "info",
                    "require_match_ignored",
                    f"{hpath}.requireMatch",
                    "requireMatch only applies to update_one and delete_one; find_one already fails when "
                    "nothing matches.",
                )
            if writes and isinstance(integ, MongoIntegration) and integ.read_only:
                r.add(ro_severity, "write_on_read_only_integration", hpath, f"Integration {integ.id!r} is read-only.")
        case RedisHandler():
            _check_refs(structured_refs([h.key, h.field, h.value]), params, hpath, r)
            writes = h.command in ("set", "delete", "incr", "expire", "hset", "hdel", "lpush", "sadd")
            if h.command in ("set", "hset", "lpush", "sadd") and h.value is None:
                r.add("error", "missing_value", f"{hpath}.value", f"{h.command} needs a value template.")
            if h.command in ("hget", "hset", "hdel") and not h.field:
                r.add("error", "missing_field", f"{hpath}.field", f"{h.command} needs a field template.")
            if writes and isinstance(integ, RedisIntegration) and integ.read_only:
                r.add(ro_severity, "write_on_read_only_integration", hpath, f"Integration {integ.id!r} is read-only.")
        case FilesystemHandler():
            _check_refs(structured_refs([h.path, h.content, h.query]), params, hpath, r)
            writes = h.operation in ("write_text", "append_text", "delete")
            if h.operation in ("write_text", "append_text") and h.content is None:
                r.add("error", "missing_content", f"{hpath}.content", f"{h.operation} needs a content template.")
            if h.operation == "search" and h.query is None:
                r.add("error", "missing_query", f"{hpath}.query", "search needs a query template.")
            if h.write_mode != "upsert" and h.operation not in ("write_text", "append_text"):
                r.add(
                    "info",
                    "write_mode_ignored",
                    f"{hpath}.writeMode",
                    f"writeMode only applies to write_text and append_text, not {h.operation}.",
                )
            if h.write_mode == "create" and h.operation == "append_text":
                r.add(
                    "error",
                    "invalid_write_mode",
                    f"{hpath}.writeMode",
                    "append_text with writeMode 'create' fails whenever the file already exists.",
                    "Use write_text to create files, or writeMode 'replace' to append only to existing files.",
                )
            if writes and isinstance(integ, FilesystemIntegration) and integ.read_only:
                r.add(ro_severity, "write_on_read_only_integration", hpath, f"Integration {integ.id!r} is read-only.")
        case LlmHandler():
            _check_refs(text_refs(h.prompt) | text_refs(h.system), params, hpath, r)
        case StaticHandler():
            pass
        case CodeHandler():
            if h.language != m.runtime.language:
                r.add(
                    "error",
                    "code_language_mismatch",
                    f"{hpath}.language",
                    f"Code handler is {h.language} but the server runtime is {m.runtime.language}.",
                )
            if _FORBIDDEN_CODE.search(h.source):
                r.add(
                    "error",
                    "unsafe_code",
                    f"{hpath}.source",
                    "Code handlers may not use eval/exec, dynamic imports or spawn processes.",
                )
            if h.status == "scaffold":
                r.add(
                    "warning",
                    "scaffold_code",
                    hpath,
                    "This handler is a scaffold; the generated tool reports 'not implemented' until it is completed.",
                )
            if h.language == "python" and not re.search(r"^async def handler\(", h.source, re.M):
                r.add(
                    "error",
                    "code_entrypoint",
                    f"{hpath}.source",
                    "Python code handlers must define `async def handler(args, ctx)`.",
                )
            if h.language == "typescript" and not re.search(r"export (async function handler|const handler)", h.source):
                r.add(
                    "error",
                    "code_entrypoint",
                    f"{hpath}.source",
                    "TypeScript code handlers must `export async function handler(args, ctx)`.",
                )
            writes = operation != "read"

    if tool is None:
        return
    if writes and operation == "read":
        r.add(
            "error",
            "undeclared_write",
            f"{path}.operation",
            f"Tool {tool.name!r} performs writes but is declared as 'read'.",
            "Declare operation 'write' (or 'destructive') so it goes through approval.",
        )
    deletes = (
        (isinstance(h, SqlHandler) and re.match(r"\s*DELETE\b", h.statement, re.I))
        or (isinstance(h, HttpHandler) and h.method == "DELETE")
        or (isinstance(h, MongoHandler) and h.operation == "delete_one")
        or (isinstance(h, RedisHandler) and h.command == "delete")
        or (isinstance(h, FilesystemHandler) and h.operation == "delete")
    )
    if deletes and operation != "destructive":
        r.add(
            "warning",
            "delete_not_destructive",
            f"{path}.operation",
            "Tools that delete data should be declared 'destructive'.",
        )


def _mongo_operators(value: Any) -> set[str]:
    found: set[str] = set()
    if isinstance(value, dict):
        for k, v in value.items():
            if isinstance(k, str) and k.startswith("$"):
                found.add(k)
            found |= _mongo_operators(v)
    elif isinstance(value, list):
        for v in value:
            found |= _mongo_operators(v)
    return found


def _check_dependencies(m: Manifest, r: LintReport) -> None:
    names = {t.name for t in m.tools}
    graph = {t.name: list(t.depends_on) for t in m.tools}
    for idx, t in enumerate(m.tools):
        for dep in t.depends_on:
            if dep not in names:
                r.add("error", "unknown_dependency", f"tools[{idx}].dependsOn", f"Tool {dep!r} does not exist.")
            elif t.enabled and not next(x for x in m.tools if x.name == dep).enabled:
                r.add(
                    "warning",
                    "disabled_dependency",
                    f"tools[{idx}].dependsOn",
                    f"Tool {t.name!r} depends on disabled tool {dep!r}.",
                )
    visiting: set[str] = set()
    done: set[str] = set()

    def visit(n: str, trail: list[str]) -> None:
        if n in done or n not in graph:
            return
        if n in visiting:
            cycle = " -> ".join([*trail[trail.index(n) :], n])
            r.add("error", "dependency_cycle", "tools", f"Tool dependency cycle: {cycle}.")
            return
        visiting.add(n)
        for d in graph[n]:
            visit(d, [*trail, n])
        visiting.discard(n)
        done.add(n)

    for n in graph:
        visit(n, [])


def _check_auth_and_security(m: Manifest, r: LintReport) -> None:
    if m.has_http and m.auth.type == "none":
        r.add(
            "warning",
            "unauthenticated_http",
            "auth.type",
            "HTTP transport is enabled without authentication; anyone who can reach the server can call tools.",
            "Use api_key or oauth2 auth for any server reachable over a network.",
        )
    has_writes = any(t.operation != "read" for t in m.active_tools)
    if has_writes and m.auth.type == "none" and m.has_http:
        r.add(
            "warning",
            "unauthenticated_writes",
            "auth.type",
            "Write tools are exposed over HTTP without authentication.",
        )
    if m.auth.type == "oauth2" and m.auth.oauth2 is not None:
        for key in ("issuer_url", "jwks_url"):
            url = getattr(m.auth.oauth2, key)
            if not url.startswith("https://") and not url.startswith("http://localhost"):
                r.add("error", "insecure_oauth_url", f"auth.oauth2.{key}", "OAuth endpoints must use https.")
    if "sse" in m.runtime.transports:
        r.add(
            "info",
            "legacy_sse",
            "runtime.transports",
            "SSE is a legacy transport kept for older clients; prefer streamable-http.",
        )
    if m.runtime.language == "typescript" and "sse" in m.runtime.transports:
        r.add(
            "error",
            "unsupported_transport",
            "runtime.transports",
            "The TypeScript target does not generate the legacy SSE transport.",
        )
    scopes_in_use = {s for t in m.active_tools for s in t.access.scopes}
    if m.auth.type == "none" and scopes_in_use:
        r.add("info", "scopes_without_auth", "auth.type", "Tool scopes are only enforced when authentication is on.")
    if m.auth.type != "none":
        for idx, t in enumerate(m.tools):
            if t.enabled and not t.access.required:
                r.add(
                    "warning",
                    "anonymous_tool",
                    f"tools[{idx}].access.required",
                    f"Tool {t.name!r} can be called without credentials, and the server then accepts "
                    "unauthenticated MCP sessions (other tools still require credentials).",
                )
    for idx, e in enumerate(m.env):
        if e.secret and e.default:
            r.add("error", "secret_default", f"env[{idx}].default", "Secret variables cannot have defaults.")
