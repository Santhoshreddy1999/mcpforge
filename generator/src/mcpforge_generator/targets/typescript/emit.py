"""TypeScript sources for the manifest-specific modules of a generated server."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any

from ...manifest.env import integration_prefix
from ...manifest.models import (
    CodeHandler,
    FilesystemHandler,
    FilesystemIntegration,
    HttpHandler,
    Integration,
    LlmHandler,
    LlmIntegration,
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
from ...manifest.naming import camel, pascal, ts_ident
from ...manifest.templating import PROMPT_BUILTINS, STRUCTURED_PLACEHOLDER, builtin_refs, text_refs
from ..base import ProjectInfo

_ADAPTER_IMPORTS: dict[str, tuple[str, str]] = {
    "rest": ("rest", "RestClient"),
    "sql": ("sql", "SqlDatabase"),
    "mongo": ("mongo", "MongoDatabase"),
    "redis": ("redis_store", "RedisStore"),
    "filesystem": ("files", "FileStore"),
    "llm": ("llm", "LlmClient"),
}


def ts_literal(value: Any) -> str:
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (int, float)):
        return repr(value)
    if isinstance(value, str):
        return json.dumps(value, ensure_ascii=False)
    if isinstance(value, list):
        return "[" + ", ".join(ts_literal(v) for v in value) + "]"
    if isinstance(value, dict):
        entries = ", ".join(f"{json.dumps(k)}: {ts_literal(v)}" for k, v in value.items())
        return "{ " + entries + " }"
    return json.dumps(str(value))


def ts_pretty(value: Any, indent: int = 0, width: int = 100) -> str:
    flat = ts_literal(value)
    if len(flat) + indent <= width or not isinstance(value, (dict, list)) or not value:
        return flat
    pad = " " * (indent + 2)
    if isinstance(value, dict):
        items = [f"{pad}{json.dumps(k)}: {ts_pretty(v, indent + 2, width)}," for k, v in value.items()]
        return "{\n" + "\n".join(items) + "\n" + " " * indent + "}"
    items = [f"{pad}{ts_pretty(v, indent + 2, width)}," for v in value]
    return "[\n" + "\n".join(items) + "\n" + " " * indent + "]"


def zod_schema(node: SchemaNode | None) -> str:
    """Generate a Zod schema expression from a SchemaNode."""
    if node is None:
        return "z.any()"
    match node.type:
        case "string":
            s = "z.string()"
            if node.format == "date":
                s = "z.string().date()"
            elif node.format == "date-time":
                s = "z.coerce.date()"
            elif node.format == "email":
                s = "z.string().email()"
            elif node.format == "uri":
                s = "z.string().url()"
            elif node.format == "uuid":
                s = "z.string().uuid()"
            if node.min_length is not None:
                s += f".min({node.min_length})"
            if node.max_length is not None:
                s += f".max({node.max_length})"
            if node.pattern:
                s += f".regex(/{node.pattern}/)"
            if node.enum:
                vals = ", ".join(json.dumps(v) for v in node.enum)
                return f"z.enum([{vals}])"
            return s
        case "integer":
            s = "z.number().int()"
            if node.minimum is not None:
                s += f".gte({node.minimum})"
            if node.maximum is not None:
                s += f".lte({node.maximum})"
            if node.exclusive_minimum is not None:
                s += f".gt({node.exclusive_minimum})"
            if node.exclusive_maximum is not None:
                s += f".lt({node.exclusive_maximum})"
            if node.multiple_of is not None:
                s += f".multipleOf({node.multiple_of})"
            return s
        case "number":
            s = "z.number()"
            if node.minimum is not None:
                s += f".gte({node.minimum})"
            if node.maximum is not None:
                s += f".lte({node.maximum})"
            if node.exclusive_minimum is not None:
                s += f".gt({node.exclusive_minimum})"
            if node.exclusive_maximum is not None:
                s += f".lt({node.exclusive_maximum})"
            if node.multiple_of is not None:
                s += f".multipleOf({node.multiple_of})"
            return s
        case "boolean":
            return "z.boolean()"
        case "array":
            items = zod_schema(node.items) if node.items else "z.any()"
            s = f"z.array({items})"
            if node.min_items is not None:
                s += f".min({node.min_items})"
            if node.max_items is not None:
                s += f".max({node.max_items})"
            return s
        case "object":
            if not node.properties:
                return "z.record(z.string(), z.any())"
            required = set(node.required or [])
            props: list[str] = []
            for name, child in node.properties.items():
                schema = zod_schema(child)
                if name not in required:
                    schema += ".optional()"
                if child.description:
                    schema += f".describe({json.dumps(child.description)})"
                props.append(f"  {ts_ident(name)}: {schema}")
            return "z.object({\n" + ",\n".join(props) + "\n})"
    return "z.any()"


def ts_type(node: SchemaNode | None) -> str:
    """Generate a TypeScript type annotation from a SchemaNode."""
    if node is None:
        return "any"
    match node.type:
        case "string":
            if node.enum:
                return " | ".join(json.dumps(v) for v in node.enum)
            return "string"
        case "integer" | "number":
            return "number"
        case "boolean":
            return "boolean"
        case "array":
            inner = ts_type(node.items)
            return f"({inner})[]" if " | " in inner else f"{inner}[]"
        case "object":
            if not node.properties:
                return "Record<string, any>"
            required = set(node.required or [])
            fields: list[str] = []
            for name, child in node.properties.items():
                opt = "" if name in required else "?"
                fields.append(f"  {ts_ident(name)}{opt}: {ts_type(child)}")
            return "{\n" + ";\n".join(fields) + "\n}"
    return "any"


@dataclass
class HandlerCode:
    constants: list[str] = field(default_factory=list)
    imports: list[str] = field(default_factory=list)
    body: list[str] = field(default_factory=list)
    may_be_empty: bool = False
    raises_only: bool = False


def _adapter_ref(kind: str) -> tuple[str, str]:
    module, cls = _ADAPTER_IMPORTS[kind]
    return f'import {{ {cls} }} from "../adapters/{module}.js";', cls


def emit_handler(handler: Any, *, write: bool, kind: str, name: str, has_output: bool) -> HandlerCode:
    code = HandlerCode()
    match handler:
        case HttpHandler():
            imp, cls = _adapter_ref("rest")
            code.imports.append(imp)
            request: dict[str, Any] = {"method": handler.method, "path": handler.path}
            if handler.query:
                request["query"] = handler.query
            if handler.headers:
                request["headers"] = handler.headers
            if handler.body is not None:
                request["body"] = handler.body
            if handler.body_mode != "json":
                request["body_mode"] = handler.body_mode
            if handler.response_path:
                request["response_path"] = handler.response_path
                if handler.response_default is not None:
                    request["response_default"] = handler.response_default
            if handler.error_messages:
                request["error_messages"] = handler.error_messages
            code.constants.append(f"const _REQUEST = {ts_pretty(request)} as const;")
            code.body.append(
                f'const _result = await _h.adapter({handler.integration!r}, {cls}).request(args, _REQUEST);'
            )
        case SqlHandler():
            imp, cls = _adapter_ref("sql")
            code.imports.append(imp)
            code.constants.append(f"const _STATEMENT = {json.dumps(handler.statement.strip())};")
            db = f"_h.adapter({handler.integration!r}, {cls})"
            if handler.mode == "many":
                code.body.append(
                    f"const _result = await {db}.fetchMany(_STATEMENT, args, {handler.max_rows}, {str(write).lower()});"
                )
            elif handler.mode == "one":
                code.body.append(f"const _result = await {db}.fetchOne(_STATEMENT, args, {str(write).lower()});")
                code.may_be_empty = True
            elif handler.mode == "scalar":
                code.body.append(f"const _result = await {db}.fetchScalar(_STATEMENT, args, {str(write).lower()});")
                code.may_be_empty = True
            elif handler.require_match:
                code.body.append(f"const _result = await {db}.execute(_STATEMENT, args, true);")
            else:
                code.body.append(f"const _result = await {db}.execute(_STATEMENT, args);")
        case MongoHandler():
            imp, cls = _adapter_ref("mongo")
            code.imports.append(imp)
            query: dict[str, Any] = {}
            for key in ("filter", "projection", "sort", "limit", "document", "update", "pipeline"):
                value = getattr(handler, key)
                if value is not None and value != {}:
                    query[key] = value
            code.constants.append(f"const _QUERY = {ts_pretty(query)} as const;")
            rm = ", true" if handler.require_match else ""
            code.body.append(
                f'const _result = await _h.adapter({handler.integration!r}, {cls})'
                f'.run({handler.collection!r}, {handler.operation!r}, args, _QUERY{rm});'
            )
            code.may_be_empty = handler.operation == "find_one"
        case RedisHandler():
            imp, cls = _adapter_ref("redis")
            code.imports.append(imp)
            command: dict[str, Any] = {"key": handler.key}
            for key in ("field", "value", "ttl_seconds"):
                if getattr(handler, key) is not None:
                    command[key] = getattr(handler, key)
            if handler.command == "lrange":
                command.update(start=handler.start, stop=handler.stop)
            if handler.command == "scan":
                command["count"] = handler.count
            code.constants.append(f"const _COMMAND = {ts_pretty(command)} as const;")
            code.body.append(
                f'const _result = await _h.adapter({handler.integration!r}, {cls})'
                f'.run({handler.command!r}, args, _COMMAND);'
            )
            code.may_be_empty = handler.command in ("get", "hget") and has_output
        case FilesystemHandler():
            imp, cls = _adapter_ref("filesystem")
            code.imports.append(imp)
            op: dict[str, Any] = {"path": handler.path}
            if handler.content is not None:
                op["content"] = handler.content
            if handler.query is not None:
                op["query"] = handler.query
            if handler.operation in ("list_dir", "search"):
                op["max_results"] = handler.max_results
            if handler.operation in ("write_text", "append_text") and handler.write_mode != "upsert":
                op["write_mode"] = handler.write_mode
            code.constants.append(f"const _FILE_OP = {ts_pretty(op)} as const;")
            code.body.append(
                f'const _result = await _h.adapter({handler.integration!r}, {cls})'
                f'.run({handler.operation!r}, args, _FILE_OP);'
            )
        case LlmHandler():
            imp, cls = _adapter_ref("llm")
            code.imports.append(imp)
            code.imports.append('import { renderText } from "../jsonutil.js";')
            code.constants.append(f"const _PROMPT = {json.dumps(handler.prompt)};")
            if handler.system:
                code.constants.append(f"const _SYSTEM = {json.dumps(handler.system)};")
            system_arg = "renderText(_SYSTEM, args)" if handler.system else "undefined"
            code.body.append(
                f"const _result = await _h.adapter({handler.integration!r}, {cls}).complete({{\n"
                f"  prompt: renderText(_PROMPT, args),\n"
                f"  system: {system_arg},\n"
                f"  maxTokens: {handler.max_tokens},\n"
                f"  temperature: {handler.temperature!r},\n"
                f"  responseFormat: {handler.response_format!r},\n"
                f"}});"
            )
        case StaticHandler():
            code.imports.append('import { renderStructured } from "../jsonutil.js";')
            code.constants.append(f"const _VALUE = {ts_pretty(handler.value)};")
            code.body.append("const _result = renderStructured(_VALUE, args);")
        case CodeHandler():
            if handler.status == "scaffold":
                code.body += [
                    f"// Scaffold: implement handler in handlers/{kind}_{name}.ts, then set",
                    "// `status: complete` on this handler in manifest.yaml and regenerate.",
                    'throw new Error(`Tool ${_POLICY.name} is not implemented yet.`);',
                ]
                code.raises_only = True
            else:
                code.imports.append(f'import {{ handler as _implHandler }} from "../handlers/{kind}_{name}.js";')
                code.body.append("const _result = await _implHandler(args, _h);")
        case _:
            raise TypeError(f"Unsupported handler {handler!r}")
    if builtin_refs(handler) and not code.raises_only:
        code.body.insert(0, "args = _h.contextArgs(args);")
    return code


@dataclass
class ToolModule:
    name: str
    module: str
    source: str
    wrapped_output: bool


def _first_sentence(text: str) -> str:
    text = " ".join(text.split())
    end = text.find(". ")
    sentence = text if end == -1 else text[: end + 1]
    return sentence if sentence.endswith((".", "!", "?")) else sentence + "."


def emit_tool(info: ProjectInfo, tool: ToolSpec) -> ToolModule:
    fn = ts_ident(tool.name)
    if fn == tool.name and fn in ("register", "default"):
        fn = f"{fn}Tool"

    props = tool.input.properties or {}
    required = set(tool.input.required or [])
    write = tool.operation != "read"
    code = emit_handler(tool.handler, write=write, kind="tool", name=tool.name, has_output=tool.output is not None)

    lines: list[str] = [
        f'/** Tool `{tool.name}`: {_first_sentence(tool.description)} Generated by MCPForge. */',
        "",
        'import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";',
        'import { z } from "zod";',
        'import { CallPolicy, guard } from "../policy.js";',
        'import { normalizeArgs, toJsonable } from "../jsonutil.js";',
    ]
    seen = set()
    for imp in code.imports:
        if imp not in seen:
            lines.append(imp)
            seen.add(imp)
    lines.append("")

    description = tool.description.strip()
    if code.raises_only:
        description += " (Not implemented yet: calls return an error.)"

    policy_args: list[str] = [f'name: {tool.name!r}', f'kind: "tool"']
    if tool.access.scopes:
        policy_args.append(f"scopes: {ts_literal(list(tool.access.scopes))}")
    if not tool.access.required:
        policy_args.append("authRequired: false")
    policy_args.append(f"timeoutSeconds: {float(tool.timeout_seconds)}")
    if tool.operation != "read":
        policy_args.append(f"operation: {tool.operation!r}")
    if tool.depends_on:
        policy_args.append(f"dependsOn: {ts_literal(tool.depends_on)}")

    lines.append(f"const _POLICY: CallPolicy = {{ {', '.join(policy_args)} }};")
    lines.append(f"const _DESCRIPTION = {json.dumps(description)};")
    for c in code.constants:
        lines.append(c)

    input_schema = "z.object({"
    ordered = [(n, node) for n, node in props.items() if n in required]
    ordered += [(n, node) for n, node in props.items() if n not in required]
    for name, node in ordered:
        schema = zod_schema(node)
        if name not in required:
            schema += ".optional()"
        if node.description:
            schema += f".describe({json.dumps(node.description)})"
        input_schema += f"\n  {ts_ident(name)}: {schema},"
    input_schema += "\n})"

    lines += [
        "",
        f"const _INPUT = {input_schema};",
        "",
        "export function register(server: McpServer): void {",
        "  server.tool(",
        f"    {tool.name!r},",
        "    _DESCRIPTION,",
        "    _INPUT.shape,",
        "    async (args_raw) => {",
        "      const parsed = _INPUT.parse(args_raw);",
        "      let args = normalizeArgs(parsed as Record<string, unknown>);",
        "      const _h = await guard(_POLICY);",
        "      try {",
    ]
    for b in code.body:
        lines.append(f"        {b}")
    if not code.raises_only:
        if code.may_be_empty:
            lines += [
                '        if (_result == null) return { content: [{ type: "text", text: "No matching record was found." }], isError: true };',
            ]
        lines += [
            '        return { content: [{ type: "text", text: JSON.stringify(toJsonable(_result), null, 2) }] };',
        ]
    lines += [
        "      } finally { _h.done(); }",
        "    },",
        "  );",
        "}",
    ]
    wrapped = tool.output is not None and tool.output.type != "object"
    return ToolModule(tool.name, camel(tool.name), "\n".join(lines) + "\n", wrapped)


def emit_tools_init(modules: list[ToolModule]) -> str:
    lines = [
        '/** Tool registry. Generated by MCPForge from manifest.yaml. */',
        "",
        'import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";',
    ]
    if modules:
        for m in modules:
            lines.append(f'import {{ register as register_{m.module} }} from "./{m.module}.js";')
    lines += [
        "",
        f"export const TOOL_NAMES = {ts_literal([m.name for m in modules])};",
        "",
        "export function registerTools(server: McpServer): void {",
    ]
    if modules:
        for m in modules:
            lines.append(f"  register_{m.module}(server);")
    lines.append("}")
    return "\n".join(lines) + "\n"


@dataclass
class ResourceModule:
    name: str
    module: str
    source: str


def emit_resource(info: ProjectInfo, res: ResourceSpec) -> ResourceModule:
    variables = list(dict.fromkeys(
        v for v in STRUCTURED_PLACEHOLDER.findall(res.uri) if not v.startswith("$")
    ))
    code = emit_handler(res.handler, write=False, kind="resource", name=res.name, has_output=True)
    fn = ts_ident(res.name)
    if fn in ("register", "default"):
        fn = f"{fn}Resource"

    lines: list[str] = [
        f'/** Resource `{res.name}` ({res.uri}). Generated by MCPForge. */',
        "",
        'import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";',
        'import { CallPolicy, guard } from "../policy.js";',
        'import { dumps } from "../jsonutil.js";',
    ]
    seen = set()
    for imp in code.imports:
        if imp not in seen:
            lines.append(imp)
            seen.add(imp)
    lines.append("")

    policy_args = [f'name: {res.name!r}', 'kind: "resource"']
    if res.access.scopes:
        policy_args.append(f"scopes: {ts_literal(list(res.access.scopes))}")
    if not res.access.required:
        policy_args.append("authRequired: false")
    policy_args.append("timeoutSeconds: 30.0")
    lines.append(f"const _POLICY: CallPolicy = {{ {', '.join(policy_args)} }};")
    for c in code.constants:
        lines.append(c)

    lines += [
        "",
        "export function register(server: McpServer): void {",
        "  server.resource(",
        f"    {res.name!r},",
        f"    {res.uri!r},",
        "    async (uri, _extra) => {",
        "      const args: Record<string, unknown> = {};",
    ]
    for v in variables:
        lines.append(f'      args[{v!r}] = uri.pathname;')
    lines += [
        "      const _h = await guard(_POLICY);",
        "      try {",
    ]
    for b in code.body:
        lines.append(f"        {b}")
    if not code.raises_only:
        if code.may_be_empty:
            lines.append('        if (_result == null) throw new Error("No matching record was found.");')
        lines.append('        return { contents: [{ uri: uri.href, text: dumps(_result), mimeType: ' + json.dumps(res.mime_type) + ' }] };')
    lines += [
        "      } finally { _h.done(); }",
        "    },",
        "  );",
        "}",
    ]
    return ResourceModule(res.name, camel(res.name), "\n".join(lines) + "\n")


def emit_resources_init(modules: list[ResourceModule]) -> str:
    lines = [
        '/** Resource registry. Generated by MCPForge from manifest.yaml. */',
        "",
        'import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";',
    ]
    if modules:
        for m in modules:
            lines.append(f'import {{ register as register_{m.module} }} from "./{m.module}.js";')
    lines += [
        "",
        "export function registerResources(server: McpServer): void {",
    ]
    if modules:
        for m in modules:
            lines.append(f"  register_{m.module}(server);")
    lines.append("}")
    return "\n".join(lines) + "\n"


def emit_prompts(info: ProjectInfo, prompts: list[PromptSpec]) -> str:
    lines = [
        '/** Prompt templates. Generated by MCPForge from manifest.yaml. */',
        "",
        'import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";',
        'import { renderText } from "./jsonutil.js";',
    ]
    clocked = {p.name for p in prompts if any(text_refs(m.content) & PROMPT_BUILTINS for m in p.messages)}
    if clocked:
        lines.append('import { clockValues } from "./jsonutil.js";')
    lines += [""]

    for p in prompts:
        for idx, msg in enumerate(p.messages):
            lines.append(f"const _{p.name.upper()}_{idx} = {json.dumps(msg.content)};")
    lines.append("")

    lines += [
        "export function registerPrompts(server: McpServer): void {",
    ]
    for p in prompts:
        ordered = [a for a in p.arguments if a.required] + [a for a in p.arguments if not a.required]
        lines += [
            "  server.prompt(",
            f"    {p.name!r},",
        ]
        if p.description:
            lines.append(f"    {json.dumps(p.description.strip())},")
        args_schema: list[str] = []
        for a in ordered:
            arg_obj = [f'name: {a.name!r}']
            if a.description:
                arg_obj.append(f'description: {json.dumps(a.description)}')
            if a.required:
                arg_obj.append('required: true')
            else:
                arg_obj.append('required: false')
            args_schema.append("{ " + ", ".join(arg_obj) + " }")
        lines.append(f"    [{', '.join(args_schema)}],")
        lines += [
            "    async (args_raw) => {",
            "      const args: Record<string, unknown> = {};",
        ]
        for a in ordered:
            if a.default is not None and not a.required:
                lines.append(
                    f"      args[{a.name!r}] = (args_raw.{ts_ident(a.name)} && args_raw.{ts_ident(a.name)}.trim()) ? args_raw.{ts_ident(a.name)} : {json.dumps(a.default)};"
                )
            else:
                lines.append(f"      args[{a.name!r}] = args_raw.{ts_ident(a.name)} ?? null;")
        if p.name in clocked:
            lines.append("      Object.assign(args, clockValues());")
        lines.append("      return {")
        lines.append("        messages: [")
        for idx, msg in enumerate(p.messages):
            role = "user" if msg.role == "user" else "assistant"
            lines.append(
                f'          {{ role: "{role}", content: {{ type: "text", text: renderText(_{p.name.upper()}_{idx}, args) }} }},'
            )
        lines.append("        ],")
        lines.append("      };")
        lines.append("    },")
        lines.append("  );")
    if not prompts:
        lines.append("  // No prompts defined.")
    lines.append("}")
    return "\n".join(lines) + "\n"


def _adapter_options(integ: Integration) -> tuple[str, dict[str, Any]]:
    p = integration_prefix(integ.id)
    match integ:
        case RestIntegration():
            auth: dict[str, Any] = {"type": integ.auth.type}
            if integ.auth.optional and integ.auth.type != "none":
                auth["optional"] = True
            if integ.auth.type == "bearer":
                auth.update(tokenEnv=f"{p}_TOKEN", scheme=integ.auth.scheme or "Bearer")
            elif integ.auth.type in ("api_key_header", "api_key_query"):
                auth["apiKeyEnv"] = f"{p}_API_KEY"
                if integ.auth.type == "api_key_header":
                    auth["headerName"] = integ.auth.header_name or "X-API-Key"
                else:
                    auth["queryParam"] = integ.auth.query_param or "api_key"
            elif integ.auth.type == "basic":
                auth.update(usernameEnv=f"{p}_USERNAME", passwordEnv=f"{p}_PASSWORD")
            elif integ.auth.type == "oauth2_client_credentials":
                auth.update(
                    clientIdEnv=f"{p}_CLIENT_ID",
                    clientSecretEnv=f"{p}_CLIENT_SECRET",
                    tokenUrlEnv=f"{p}_TOKEN_URL",
                    tokenUrl=integ.auth.token_url,
                    scopes=list(integ.auth.scopes),
                )
            return "rest", {
                "baseUrlEnv": f"{p}_BASE_URL",
                "baseUrl": integ.base_url,
                "auth": auth,
                "headers": dict(integ.headers),
                "timeoutSeconds": float(integ.timeout_seconds),
                "maxRetries": integ.max_retries,
                "maxResponseBytes": integ.max_response_bytes,
                "allowedHosts": list(integ.allowed_hosts),
                "allowPrivateNetwork": integ.allow_private_network,
                "verifyTls": integ.verify_tls,
            }
        case SqlIntegration():
            return "sql", {
                "dialect": integ.type,
                "dsnEnv": f"{p}_DSN",
                "readOnly": integ.read_only,
                "poolMin": integ.pool_min,
                "poolMax": integ.pool_max,
                "statementTimeoutMs": integ.statement_timeout_ms,
                "defaultSchema": integ.default_schema,
            }
        case MongoIntegration():
            return "mongo", {"uriEnv": f"{p}_URI", "database": integ.database, "readOnly": integ.read_only}
        case RedisIntegration():
            return "redis", {"urlEnv": f"{p}_URL", "keyPrefix": integ.key_prefix, "readOnly": integ.read_only}
        case FilesystemIntegration():
            return "filesystem", {
                "rootEnv": f"{p}_ROOT",
                "root": integ.root,
                "readOnly": integ.read_only,
                "maxFileBytes": integ.max_file_bytes,
                "allowedExtensions": list(integ.allowed_extensions),
            }
        case LlmIntegration():
            return "llm", {
                "provider": integ.provider,
                "model": integ.model,
                "modelEnv": f"{p}_MODEL",
                "apiKeyEnv": f"{p}_API_KEY",
                "baseUrl": integ.base_url,
                "baseUrlEnv": f"{p}_BASE_URL",
                "timeoutSeconds": float(integ.timeout_seconds),
            }
    raise TypeError(f"Unsupported integration {integ!r}")


def adapter_modules(info: ProjectInfo) -> list[str]:
    needed = ["base", "registry"]
    for kind in sorted(info.integration_kinds()):
        needed.append(_ADAPTER_IMPORTS[kind][0])
    return needed


def emit_adapters_init(info: ProjectInfo) -> str:
    kinds = sorted(info.integration_kinds())
    lines = [
        '/** Integration adapters. Generated by MCPForge from manifest.yaml. */',
        "",
        'import { Adapter, AdapterError } from "./base.js";',
        'import { Registry } from "./registry.js";',
    ]
    for kind in kinds:
        module, cls = _ADAPTER_IMPORTS[kind]
        lines.append(f'import {{ {cls} }} from "./{module}.js";')
    lines.append("")

    for integ in info.integrations:
        kind, options = _adapter_options(integ)
        cls = _ADAPTER_IMPORTS[kind][1]
        lines += [
            f"function _{ts_ident(integ.id)}(overrides?: Record<string, any>): {cls} {{",
            f"  const options = {ts_pretty(options, 2)};",
            f"  return new {cls}({integ.id!r}, {integ.name!r}, {{ ...options, ...overrides }});",
            "}",
            "",
        ]
    entries = ", ".join(f"{json.dumps(i.id)}: _{ts_ident(i.id)}" for i in info.integrations)
    lines += [
        f"const FACTORIES: Record<string, (overrides?: Record<string, any>) => Adapter> = {{ {entries} }};",
        "export const registry = new Registry(FACTORIES);",
        'export { Adapter, AdapterError };',
    ]
    return "\n".join(lines) + "\n"


def emit_config(info: ProjectInfo) -> str:
    m = info.manifest
    sec = m.security
    oauth = None
    if m.auth.type == "oauth2" and m.auth.oauth2 is not None:
        o = m.auth.oauth2
        oauth = {
            "issuerUrl": o.issuer_url,
            "jwksUrl": o.jwks_url,
            "audience": o.audience,
            "algorithms": list(o.algorithms),
            "requiredScopes": list(o.required_scopes),
            "resourceServerUrl": o.resource_server_url,
        }
    security = {
        "trustedHosts": list(sec.trusted_hosts),
        "corsOrigins": list(sec.cors_origins),
        "maxRequestBytes": sec.max_request_bytes,
        "rateLimit": sec.rate_limit.model_dump() if sec.rate_limit else None,
        "allowPrivateNetworks": sec.allow_private_networks,
        "allowedHosts": list(sec.allowed_hosts),
    }
    allow_anonymous = any(not item.access.required for item in [*info.tools, *info.resources])
    writes = [t for t in info.tools if t.operation != "read"]
    instructions = info.description.strip()
    if writes:
        instructions += " Tools that change data: " + ", ".join(t.name for t in writes) + ". Confirm with the user before calling them."

    lines = [
        '/** Static configuration. Generated by MCPForge from manifest.yaml. */',
        "",
        f"export const SERVER_NAME = {info.slug!r};",
        f"export const DISPLAY_NAME = {info.display_name!r};",
        f"export const DESCRIPTION = {json.dumps(info.description)};",
        f"export const INSTRUCTIONS = {json.dumps(instructions)};",
        f"export const VERSION = {info.version!r};",
        f"export const TRANSPORTS = {ts_literal(list(info.transports))};",
        f"export const DEFAULT_TRANSPORT = {info.default_transport!r};",
        f"export const HTTP_HOST = {info.http.host!r};",
        f"export const HTTP_PORT = {info.http.port!r};",
        f"export const HTTP_PATH = {info.http.path!r};",
        f"export const STATELESS_HTTP = {ts_literal(info.http.stateless)};",
        f"export const JSON_RESPONSE = {ts_literal(info.http.json_response)};",
        f"export const LOG_LEVEL = {m.observability.log_level!r};",
        f"export const LOG_FORMAT = {m.observability.log_format!r};",
        f"export const LOCAL_SCOPES = {ts_literal(list(m.auth.local_scopes))};",
        f"export const AUTH_TYPE = {m.auth.type!r};",
        f"export const ALLOW_ANONYMOUS = {ts_literal(allow_anonymous)};",
        f"export const OAUTH: any = {ts_pretty(oauth)};",
        f"export const SCOPES = {ts_literal(list(info.scopes))};",
        f"export const SECURITY: any = {ts_pretty(security)};",
        f"export const METRICS = {ts_literal(m.observability.metrics)};",
        f"export const TELEMETRY = {ts_literal(m.observability.telemetry.enabled)};",
    ]
    return "\n".join(lines) + "\n"
