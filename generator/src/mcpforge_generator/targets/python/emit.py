"""Python sources for the manifest-specific modules of a generated server.

Everything else in a generated project (auth, policy, adapters, transports) is static code
copied from ``runtime/``. Generated modules only declare typed signatures, schemas and the
handler call for each tool, resource and prompt.
"""

from __future__ import annotations

import keyword
from dataclasses import dataclass, field
from typing import Any

from ...codegen.pyschema import FieldSource, PyModule, PyTypes, docstring, py_literal, render_parameter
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
    SqlHandler,
    SqlIntegration,
    StaticHandler,
    ToolSpec,
)
from ...manifest.templating import PROMPT_BUILTINS, STRUCTURED_PLACEHOLDER, builtin_refs, text_refs
from ..base import ProjectInfo

_TOOL_MODULE_NAMES = {"datetime", "uuid", "register", "annotations"}
_PROMPT_MODULE_NAMES = {"register_prompts", "annotations"}
_ADAPTER_IMPORTS = {
    "rest": ("rest", "RestClient"),
    "sql": ("sql", "SqlDatabase"),
    "mongo": ("mongo", "MongoDatabase"),
    "redis": ("redis_store", "RedisStore"),
    "filesystem": ("files", "FileStore"),
    "llm": ("llm", "LlmClient"),
}


# -- literals ---------------------------------------------------------------------------------


def py_pretty(value: Any, indent: int = 0, width: int = 110) -> str:
    """A Python literal for JSON-like data that wraps nested containers to stay readable."""
    flat = py_literal(value)
    if len(flat) + indent <= width or not isinstance(value, (dict, list)) or not value:
        return flat
    pad = " " * (indent + 4)
    if isinstance(value, dict):
        items = [f"{pad}{py_literal(str(k))}: {py_pretty(v, indent + 4, width)}," for k, v in value.items()]
        return "{\n" + "\n".join(items) + "\n" + " " * indent + "}"
    items = [f"{pad}{py_pretty(v, indent + 4, width)}," for v in value]
    return "[\n" + "\n".join(items) + "\n" + " " * indent + "]"


def py_text(value: str) -> str:
    """A readable literal for multi-line text such as SQL statements and prompt templates."""
    if "\n" not in value.strip():
        return repr(value)
    safe = (
        '"""' not in value
        and "\\" not in value
        and not value.endswith('"')
        and all(c in "\n\t" or ord(c) >= 32 for c in value)
    )
    if not safe:
        return repr(value)
    return '"""\\\n' + value + '"""'


def module_name(name: str, taken: set[str]) -> str:
    return f"{name}_" if keyword.iskeyword(name) or name in taken else name


def tool_module(tool: ToolSpec) -> str:
    return module_name(tool.name, set())


def function_name(name: str, taken: set[str]) -> str:
    if keyword.iskeyword(name) or name in taken:
        return f"{name}_handler"
    return name


def handler_module(kind: str, name: str) -> str:
    return f"{kind}_{name}"


# -- handler bodies ---------------------------------------------------------------------------


@dataclass
class HandlerCode:
    constants: list[str] = field(default_factory=list)
    imports: set[str] = field(default_factory=set)
    body: list[str] = field(default_factory=list)
    may_be_empty: bool = False
    raises_only: bool = False


def _adapter_class(kind: str) -> tuple[str, str]:
    module, cls = _ADAPTER_IMPORTS[kind]
    return f"from ..adapters.{module} import {cls} as _{cls}", f"_{cls}"


def emit_handler(handler: Any, *, write: bool, kind: str, name: str, has_output: bool) -> HandlerCode:
    code = HandlerCode()
    match handler:
        case HttpHandler():
            imp, cls = _adapter_class("rest")
            code.imports.add(imp)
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
            code.constants.append(f"_REQUEST = {py_pretty(request)}")
            code.body.append(
                f"_result = await _h.adapter({handler.integration!r}, {cls}).request(args=_args, **_REQUEST)"
            )
        case SqlHandler():
            imp, cls = _adapter_class("sql")
            code.imports.add(imp)
            code.constants.append(f"_STATEMENT = {py_text(handler.statement.strip() + chr(10))}")
            db = f"_h.adapter({handler.integration!r}, {cls})"
            if handler.mode == "many":
                code.body.append(
                    f"_result = await {db}.fetch_many(_STATEMENT, _args, max_rows={handler.max_rows}, write={write})"
                )
            elif handler.mode == "one":
                code.body.append(f"_result = await {db}.fetch_one(_STATEMENT, _args, write={write})")
                code.may_be_empty = True
            elif handler.mode == "scalar":
                code.body.append(f"_result = await {db}.fetch_scalar(_STATEMENT, _args, write={write})")
                code.may_be_empty = True
            elif handler.require_match:
                code.body.append(f"_result = await {db}.execute(_STATEMENT, _args, require_match=True)")
            else:
                code.body.append(f"_result = await {db}.execute(_STATEMENT, _args)")
        case MongoHandler():
            imp, cls = _adapter_class("mongo")
            code.imports.add(imp)
            query: dict[str, Any] = {}
            for key in ("filter", "projection", "sort", "limit", "document", "update", "pipeline"):
                value = getattr(handler, key)
                if value is not None and value != {}:
                    query[key] = value
            code.constants.append(f"_QUERY = {py_pretty(query)}")
            extra = ", require_match=True" if handler.require_match else ""
            code.body.append(
                f"_result = await _h.adapter({handler.integration!r}, {cls}).run("
                f"{handler.collection!r}, {handler.operation!r}, _args, **_QUERY{extra})"
            )
            code.may_be_empty = handler.operation == "find_one"
        case RedisHandler():
            imp, cls = _adapter_class("redis")
            code.imports.add(imp)
            command: dict[str, Any] = {"key": handler.key}
            for key in ("field", "value", "ttl_seconds"):
                if getattr(handler, key) is not None:
                    command[key] = getattr(handler, key)
            if handler.command == "lrange":
                command.update(start=handler.start, stop=handler.stop)
            if handler.command == "scan":
                command["count"] = handler.count
            code.constants.append(f"_COMMAND = {py_pretty(command)}")
            code.body.append(
                f"_result = await _h.adapter({handler.integration!r}, {cls}).run("
                f"{handler.command!r}, _args, **_COMMAND)"
            )
            code.may_be_empty = handler.command in ("get", "hget") and has_output
        case FilesystemHandler():
            imp, cls = _adapter_class("filesystem")
            code.imports.add(imp)
            op: dict[str, Any] = {"path": handler.path}
            if handler.content is not None:
                op["content"] = handler.content
            if handler.query is not None:
                op["query"] = handler.query
            if handler.operation in ("list_dir", "search"):
                op["max_results"] = handler.max_results
            if handler.operation in ("write_text", "append_text") and handler.write_mode != "upsert":
                op["write_mode"] = handler.write_mode
            code.constants.append(f"_FILE_OPERATION = {py_pretty(op)}")
            code.body.append(
                f"_result = await _h.adapter({handler.integration!r}, {cls}).run("
                f"{handler.operation!r}, _args, **_FILE_OPERATION)"
            )
        case LlmHandler():
            imp, cls = _adapter_class("llm")
            code.imports.update({imp, "from ..jsonutil import render_text as _render_text"})
            code.constants.append(f"_PROMPT = {py_text(handler.prompt)}")
            if handler.system:
                code.constants.append(f"_SYSTEM = {py_text(handler.system)}")
            code.body += [
                f"_result = await _h.adapter({handler.integration!r}, {cls}).complete(",
                "    prompt=_render_text(_PROMPT, _args),",
                *(["    system=_render_text(_SYSTEM, _args),"] if handler.system else []),
                f"    max_tokens={handler.max_tokens},",
                f"    temperature={handler.temperature!r},",
                f"    response_format={handler.response_format!r},",
                ")",
            ]
        case StaticHandler():
            code.imports.add("from ..jsonutil import render_structured as _render_structured")
            code.constants.append(f"_VALUE = {py_pretty(handler.value)}")
            code.body.append("_result = _render_structured(_VALUE, _args)")
        case CodeHandler():
            if handler.status == "scaffold":
                code.body += [
                    f"# Scaffold: implement handler() in handlers/{handler_module(kind, name)}.py, then set",
                    "# `status: complete` on this handler in manifest.yaml and regenerate.",
                    "raise NotImplementedError(_POLICY.name)",
                ]
                code.raises_only = True
            else:
                code.imports.add(f"from ..handlers import {handler_module(kind, name)} as _impl")
                code.body.append("_result = await _impl.handler(_args, _h)")
        case _:
            raise TypeError(f"Unsupported handler {handler!r}")
    if builtin_refs(handler) and not code.raises_only:
        code.body.insert(0, "_args = _h.context_args(_args)")
    return code


def _policy(name: str, kind: str, access: Any, timeout: float, operation: str, depends_on: list[str]) -> str:
    args = [f"name={name!r}", f"kind={kind!r}"]
    if access.scopes:
        args.append(f"scopes={tuple(access.scopes)!r}")
    if not access.required:
        args.append("auth_required=False")
    args.append(f"timeout_seconds={float(timeout)!r}")
    if operation != "read":
        args.append(f"operation={operation!r}")
    if depends_on:
        args.append(f"depends_on={tuple(depends_on)!r}")
    return f"_POLICY = _CallPolicy({', '.join(args)})"


def _imports_block(module: PyModule, sdk: list[str], local: set[str]) -> list[str]:
    std = [f"import {m}" for m in sorted(module.stdlib)]
    if module.typing:
        std.append(f"from typing import {', '.join(sorted(module.typing))}")
    third = list(sdk)
    if module.pydantic:
        third.append(f"from pydantic import {', '.join(sorted(module.pydantic))}")
    third.sort(key=lambda line: line.split()[1])
    local_lines = sorted(local)
    if module.validators:
        local_lines.append(f"from ..validators import {', '.join(sorted(module.validators))}")
        local_lines.sort()
    blocks = [b for b in (std, third, local_lines) if b]
    out: list[str] = []
    for b in blocks:
        if out:
            out.append("")
        out += b
    return out


def _args_dict(params: list[FieldSource]) -> str:
    if not params:
        return "{}"
    return "{" + ", ".join(f"{p.name!r}: {p.name}" for p in params) + "}"


def _signature(fn: str, params: list[str], returns: str) -> list[str]:
    one_line = f"async def {fn}({', '.join(params)}) -> {returns}:"
    if len(one_line) <= 110:
        return [one_line]
    return [f"async def {fn}(", *[f"    {p}," for p in params], f") -> {returns}:"]


# -- tools ----------------------------------------------------------------------------------------


@dataclass
class ToolModule:
    name: str
    module: str
    source: str
    wrapped_output: bool
    impl: tuple[str, str] | None = None


def emit_tool(info: ProjectInfo, tool: ToolSpec) -> ToolModule:
    module = PyModule()
    inputs = PyTypes(module, "input")
    outputs = PyTypes(module, "output")
    props = tool.input.properties or {}
    required = set(tool.input.required or [])
    params = [inputs.parameter(n, node, required=n in required, hint=f"{tool.name}_{n}") for n, node in props.items()]
    ordered = [p for p in params if p.default is None] + [p for p in params if p.default is not None]
    rendered_params = [render_parameter(p, module) for p in ordered]
    output_ann = outputs.annotation(tool.output, f"{tool.name}_output") if tool.output is not None else None

    write = tool.operation != "read"
    code = emit_handler(tool.handler, write=write, kind="tool", name=tool.name, has_output=output_ann is not None)
    fn = function_name(tool.name, _TOOL_MODULE_NAMES)

    sdk = ["from mcp.server.mcpserver import Context, MCPServer", "from mcp_types import ToolAnnotations"]
    local = {
        "from ..jsonutil import normalize_args as _normalize_args",
        "from ..policy import CallPolicy as _CallPolicy",
        "from ..policy import guard as _guard",
    } | code.imports
    if output_ann is not None:
        module.pydantic.add("TypeAdapter")
    else:
        module.typing.add("Any")
        if not code.raises_only:
            local.add("from ..jsonutil import to_jsonable as _to_jsonable")
    if code.may_be_empty:
        sdk.append("from mcp.server.mcpserver.exceptions import ToolError as _ToolError")

    annotations = tool.annotations
    ann_args = [f"title={info.title(tool.name, tool.title)!r}"]
    if annotations is not None:
        for attr in ("read_only_hint", "destructive_hint", "idempotent_hint", "open_world_hint"):
            value = getattr(annotations, attr)
            if value is not None:
                ann_args.append(f"{attr}={value!r}")
    meta: dict[str, Any] = {"mcpforge/operation": tool.operation, "mcpforge/version": tool.version}
    if tool.access.scopes:
        meta["mcpforge/scopes"] = list(tool.access.scopes)
    if tool.tags:
        meta["mcpforge/tags"] = list(tool.tags)
    description = tool.description.strip()
    if code.raises_only:
        meta["mcpforge/status"] = "scaffold"
        description += " (Not implemented yet: calls return an error.)"

    lines = [
        docstring(f"Tool `{tool.name}`: {_first_sentence(tool.description)} Generated by MCPForge from manifest.yaml."),
        "",
    ]
    lines += _imports_block(module, sdk, local)
    lines += ["", ""]
    for cls in module.classes:
        lines += [cls, "", ""]
    lines.append(_policy(tool.name, "tool", tool.access, tool.timeout_seconds, tool.operation, tool.depends_on))
    lines.append(f"_DESCRIPTION = {py_text(description)}")
    lines.append(f"_ANNOTATIONS = ToolAnnotations({', '.join(ann_args)})")
    lines.append(f"_META = {py_pretty(meta)}")
    lines += code.constants
    if output_ann is not None:
        lines.append(f"_OUTPUT = TypeAdapter({output_ann})")
    lines += ["", ""]
    lines += _signature(fn, [*rendered_params, "ctx: Context | None = None"], output_ann or "Any")
    lines.append(f"    {docstring(tool.description)}")
    lines.append(f"    _args = _normalize_args({_args_dict(ordered)})")
    lines.append("    async with _guard(_POLICY, ctx) as _h:")
    lines += [f"        {line}" if line else "" for line in code.body]
    if not code.raises_only:
        if code.may_be_empty:
            lines += ["        if _result is None:", '            raise _ToolError("No matching record was found.")']
        if output_ann is not None:
            lines.append("        return _h.output(_OUTPUT, _result)")
        else:
            lines.append("        return _to_jsonable(_result)")
    lines += [
        "",
        "",
        "def register(server: MCPServer) -> None:",
        "    server.add_tool(",
        f"        {fn},",
        f"        name={tool.name!r},",
        f"        title={info.title(tool.name, tool.title)!r},",
        "        description=_DESCRIPTION,",
        "        annotations=_ANNOTATIONS,",
        "        meta=_META,",
        f"        structured_output={output_ann is not None},",
        "    )",
    ]
    impl = None
    if isinstance(tool.handler, CodeHandler):
        impl = (handler_module("tool", tool.name), _impl_source(tool.name, "tool", tool.handler))
    wrapped = tool.output is not None and tool.output.type != "object"
    return ToolModule(tool.name, tool_module(tool), "\n".join(lines) + "\n", wrapped, impl)


def _first_sentence(text: str) -> str:
    text = " ".join(text.split())
    end = text.find(". ")
    sentence = text if end == -1 else text[: end + 1]
    return sentence if sentence.endswith((".", "!", "?")) else sentence + "."


def _impl_source(name: str, kind: str, handler: CodeHandler) -> str:
    status = "scaffold (not wired in until marked complete)" if handler.status == "scaffold" else "complete"
    header = (
        f'"""Custom handler for {kind} `{name}` ({status}).\n\n'
        "Signature: ``async def handler(args, ctx)`` where ``args`` holds the validated arguments\n"
        "and ``ctx`` is a HandlerContext (``ctx.adapter(id)``, ``ctx.call_tool(name, args)``,\n"
        "``ctx.principal``, ``ctx.ctx`` for MCP logging/progress). Copied from manifest.yaml.\n"
        '"""\n\n'
    )
    source = handler.source.strip("\n")
    if source.lstrip().startswith(('"""', "'''")):
        return source + "\n"
    return header + source + "\n"


def emit_tools_init(modules: list[ToolModule]) -> str:
    lines = [
        docstring("Tool registry. Generated by MCPForge from manifest.yaml."),
        "",
        "from mcp.server.mcpserver import MCPServer",
        "",
    ]
    if modules:
        lines += [f"from . import {m.module} as _{m.module}" for m in modules]
        lines.append("")
    names = ", ".join(repr(m.name) for m in modules)
    wrapped = ", ".join(repr(m.name) for m in modules if m.wrapped_output)
    lines += [
        f"TOOL_NAMES: tuple[str, ...] = ({names}{',' if len(modules) == 1 else ''})",
        '# Tools whose structured result the MCP SDK wraps as {"result": ...} because it is not an object.',
        f"WRAPPED_OUTPUTS: frozenset[str] = frozenset({{{wrapped}}})"
        if wrapped
        else "WRAPPED_OUTPUTS: frozenset[str] = frozenset()",
        "",
        "",
        "def register_tools(server: MCPServer) -> None:",
    ]
    if modules:
        lines += [f"    _{m.module}.register(server)" for m in modules]
    else:
        lines.append("    return None")
    return "\n".join(lines) + "\n"


# -- resources ------------------------------------------------------------------------------------

_RESOURCE_TYPES = {"string": "str", "integer": "int", "number": "float", "boolean": "bool"}


@dataclass
class ResourceModule:
    name: str
    module: str
    source: str
    impl: tuple[str, str] | None = None


def resource_variables(res: ResourceSpec) -> list[str]:
    return list(dict.fromkeys(v for v in STRUCTURED_PLACEHOLDER.findall(res.uri) if not v.startswith("$")))


def emit_resource(info: ProjectInfo, res: ResourceSpec) -> ResourceModule:
    variables = resource_variables(res)
    code = emit_handler(res.handler, write=False, kind="resource", name=res.name, has_output=True)
    fn = function_name(res.name, _TOOL_MODULE_NAMES)
    sdk = ["from mcp.server.mcpserver import MCPServer"]
    if variables:
        sdk[0] = "from mcp.server.mcpserver import Context, MCPServer"
    if code.may_be_empty:
        sdk.append("from mcp.server.mcpserver.exceptions import ResourceNotFoundError as _NotFound")
    local = {"from ..policy import CallPolicy as _CallPolicy", "from ..policy import guard as _guard"} | code.imports
    if not code.raises_only:
        local.add("from ..jsonutil import dumps as _dumps")
    lines = [docstring(f"Resource `{res.name}` ({res.uri}). Generated by MCPForge from manifest.yaml."), ""]
    lines += _imports_block(PyModule(), sdk, local)
    lines += ["", ""]
    lines.append(_policy(res.name, "resource", res.access, 30.0, "read", []))
    lines += code.constants
    lines += ["", ""]
    params = [f"{v}: {_RESOURCE_TYPES[res.parameter_types.get(v, 'string')]}" for v in variables]
    if variables:
        params.append("ctx: Context | None = None")
    lines += _signature(fn, params, "str")
    lines.append(f"    {docstring(res.description or info.title(res.name, res.title))}")
    lines.append("    _args = {" + ", ".join(f"{v!r}: {v}" for v in variables) + "}")
    lines.append(f"    async with _guard(_POLICY, {'ctx' if variables else 'None'}) as _h:")
    lines += [f"        {line}" if line else "" for line in code.body]
    if not code.raises_only:
        if code.may_be_empty:
            lines += ["        if _result is None:", '            raise _NotFound("No matching record was found.")']
        if res.mime_type == "application/json" or res.mime_type.endswith("+json"):
            lines.append("        return _dumps(_result)")
        else:
            lines.append("        return _result if isinstance(_result, str) else _dumps(_result)")
    reg = [f"{res.uri!r}", f"name={res.name!r}", f"title={info.title(res.name, res.title)!r}"]
    if res.description:
        reg.append(f"description={res.description.strip()!r}")
    reg.append(f"mime_type={res.mime_type!r}")
    lines += ["", "", "def register(server: MCPServer) -> None:", f"    server.resource({', '.join(reg)})({fn})"]
    impl = None
    if isinstance(res.handler, CodeHandler):
        impl = (handler_module("resource", res.name), _impl_source(res.name, "resource", res.handler))
    return ResourceModule(res.name, module_name(res.name, set()), "\n".join(lines) + "\n", impl)


def emit_resources_init(modules: list[ResourceModule]) -> str:
    lines = [
        docstring("Resource registry. Generated by MCPForge from manifest.yaml."),
        "",
        "from mcp.server.mcpserver import MCPServer",
        "",
    ]
    if modules:
        lines += [f"from . import {m.module} as _{m.module}" for m in modules]
        lines.append("")
    lines += ["", "def register_resources(server: MCPServer) -> None:"]
    if modules:
        lines += [f"    _{m.module}.register(server)" for m in modules]
    else:
        lines.append("    return None")
    return "\n".join(lines) + "\n"


# -- prompts --------------------------------------------------------------------------------------


def emit_prompts(info: ProjectInfo, prompts: list[PromptSpec]) -> str:
    lines = [docstring("Prompt templates. Generated by MCPForge from manifest.yaml."), ""]
    roles = {m.role for p in prompts for m in p.messages}
    clocked = {p.name for p in prompts if any(text_refs(m.content) & PROMPT_BUILTINS for m in p.messages)}
    if prompts:
        lines += ["from typing import Annotated", ""]
        message_imports = sorted({"Message"} | {"UserMessage" if r == "user" else "AssistantMessage" for r in roles})
        lines += [
            "from mcp.server.mcpserver import MCPServer",
            f"from mcp.server.mcpserver.prompts.base import {', '.join(message_imports)}",
            "from pydantic import Field",
            "",
            *(["from .jsonutil import clock_values as _clock_values"] if clocked else []),
            "from .jsonutil import render_text as _render_text",
            "",
        ]
    else:
        lines += ["from mcp.server.mcpserver import MCPServer", ""]
    registrations: list[str] = []
    for p in prompts:
        const = f"_{p.name.upper()}"
        for idx, msg in enumerate(p.messages):
            lines.append(f"{const}_{idx} = {py_text(msg.content)}")
        lines += ["", ""]
        fn = function_name(p.name, _PROMPT_MODULE_NAMES)
        ordered = [a for a in p.arguments if a.required] + [a for a in p.arguments if not a.required]
        params = []
        for a in ordered:
            described = a.description
            if a.default is not None and not a.required:
                described = f"{(a.description or '').rstrip('.')} (default: {a.default})".lstrip()
            field_args = f"Field(description={described!r})" if described else "Field()"
            if a.required:
                params.append(f"{a.name}: Annotated[str, {field_args}]")
            else:
                params.append(f"{a.name}: Annotated[str | None, {field_args}] = None")
        sig = f"def {fn}({', '.join(params)}) -> list[Message]:"
        if len(sig) <= 110:
            lines.append(sig)
        else:
            lines += [f"def {fn}(", *[f"    {x}," for x in params], ") -> list[Message]:"]
        if p.description:
            lines.append(f"    {docstring(p.description)}")
        values = [
            f"{a.name!r}: {a.name} if {a.name} and {a.name}.strip() else {a.default!r}"
            if a.default is not None and not a.required
            else f"{a.name!r}: {a.name}"
            for a in ordered
        ]
        if p.name in clocked:
            values.insert(0, "**_clock_values()")
        lines.append("    _args = {" + ", ".join(values) + "}")
        lines.append("    return [")
        for idx, msg in enumerate(p.messages):
            cls = "UserMessage" if msg.role == "user" else "AssistantMessage"
            lines.append(f"        {cls}(_render_text({const}_{idx}, _args)),")
        lines.append("    ]")
        lines += ["", ""]
        reg = [f"name={p.name!r}", f"title={info.title(p.name, p.title)!r}"]
        if p.description:
            reg.append(f"description={p.description.strip()!r}")
        registrations.append(f"    server.prompt({', '.join(reg)})({fn})")
    if not prompts:
        lines.append("")
    lines.append("def register_prompts(server: MCPServer) -> None:")
    lines += registrations or ["    return None"]
    return "\n".join(lines) + "\n"


# -- adapters and config ------------------------------------------------------------------------


def _adapter_options(integ: Integration) -> tuple[str, dict[str, Any]]:
    p = integration_prefix(integ.id)
    match integ:
        case RestIntegration():
            auth: dict[str, Any] = {"type": integ.auth.type}
            if integ.auth.optional and integ.auth.type != "none":
                auth["optional"] = True
            if integ.auth.type == "bearer":
                auth.update(token_env=f"{p}_TOKEN", scheme=integ.auth.scheme or "Bearer")
            elif integ.auth.type in ("api_key_header", "api_key_query"):
                auth["api_key_env"] = f"{p}_API_KEY"
                if integ.auth.type == "api_key_header":
                    auth["header_name"] = integ.auth.header_name or "X-API-Key"
                else:
                    auth["query_param"] = integ.auth.query_param or "api_key"
            elif integ.auth.type == "basic":
                auth.update(username_env=f"{p}_USERNAME", password_env=f"{p}_PASSWORD")
            elif integ.auth.type == "oauth2_client_credentials":
                auth.update(
                    client_id_env=f"{p}_CLIENT_ID",
                    client_secret_env=f"{p}_CLIENT_SECRET",
                    token_url_env=f"{p}_TOKEN_URL",
                    token_url=integ.auth.token_url,
                    scopes=list(integ.auth.scopes),
                )
            return "rest", {
                "base_url_env": f"{p}_BASE_URL",
                "base_url": integ.base_url,
                "auth": auth,
                "headers": dict(integ.headers),
                "timeout_seconds": float(integ.timeout_seconds),
                "max_retries": integ.max_retries,
                "max_response_bytes": integ.max_response_bytes,
                "allowed_hosts": list(integ.allowed_hosts),
                "allow_private_network": integ.allow_private_network,
                "verify_tls": integ.verify_tls,
            }
        case SqlIntegration():
            return "sql", {
                "dialect": integ.type,
                "dsn_env": f"{p}_DSN",
                "read_only": integ.read_only,
                "pool_min": integ.pool_min,
                "pool_max": integ.pool_max,
                "statement_timeout_ms": integ.statement_timeout_ms,
                "default_schema": integ.default_schema,
            }
        case MongoIntegration():
            return "mongo", {"uri_env": f"{p}_URI", "database": integ.database, "read_only": integ.read_only}
        case RedisIntegration():
            return "redis", {"url_env": f"{p}_URL", "key_prefix": integ.key_prefix, "read_only": integ.read_only}
        case FilesystemIntegration():
            return "filesystem", {
                "root_env": f"{p}_ROOT",
                "root": integ.root,
                "read_only": integ.read_only,
                "max_file_bytes": integ.max_file_bytes,
                "allowed_extensions": list(integ.allowed_extensions),
            }
        case LlmIntegration():
            return "llm", {
                "provider": integ.provider,
                "model": integ.model,
                "model_env": f"{p}_MODEL",
                "api_key_env": f"{p}_API_KEY",
                "base_url": integ.base_url,
                "base_url_env": f"{p}_BASE_URL",
                "timeout_seconds": float(integ.timeout_seconds),
            }
    raise TypeError(f"Unsupported integration {integ!r}")


def adapter_modules(info: ProjectInfo) -> list[str]:
    """Runtime adapter modules a project needs (always including the shared base modules)."""
    needed = ["base", "netguard", "registry"]
    for kind in sorted(info.integration_kinds()):
        needed.append(_ADAPTER_IMPORTS[kind][0])
    return needed


def emit_adapters_init(info: ProjectInfo) -> str:
    kinds = sorted(info.integration_kinds())
    lines = [
        '"""Integration adapters of this server. Generated by MCPForge from manifest.yaml.',
        "",
        "Adapters are created on first use, so a server starts even when an integration is",
        "unreachable; credentials are read from environment variables at that point. Pass keyword",
        "overrides to a factory (for example ``transport=`` for HTTP mocks) when testing.",
        '"""',
        "",
        "from __future__ import annotations",
        "",
        "from collections.abc import Callable",
        "from typing import Any",
        "",
        "from .base import Adapter, AdapterError",
        "from .registry import Registry",
    ]
    for kind in kinds:
        module, cls = _ADAPTER_IMPORTS[kind]
        lines.append(f"from .{module} import {cls}")
    lines += ["", ""]
    for integ in info.integrations:
        kind, options = _adapter_options(integ)
        cls = _ADAPTER_IMPORTS[kind][1]
        lines += [
            f"def _{integ.id}(**overrides: Any) -> {cls}:",
            f"    {docstring(f'{integ.name} ({integ.type}).')}",
            f"    options: dict[str, Any] = {py_pretty(options, 4)}",
            f"    return {cls}({integ.id!r}, {integ.name!r}, **{{**options, **overrides}})",
            "",
            "",
        ]
    entries = ", ".join(f"{i.id!r}: _{i.id}" for i in info.integrations)
    lines += [
        f"FACTORIES: dict[str, Callable[..., Adapter]] = {{{entries}}}",
        "registry = Registry(FACTORIES)",
        "",
        "__all__ = "
        + py_pretty(
            [
                "FACTORIES",
                "Adapter",
                "AdapterError",
                "Registry",
                "registry",
                *sorted(_ADAPTER_IMPORTS[k][1] for k in kinds),
            ]
        ),
    ]
    return "\n".join(lines) + "\n"


def emit_config(info: ProjectInfo) -> str:
    m = info.manifest
    sec = m.security
    oauth = None
    if m.auth.type == "oauth2" and m.auth.oauth2 is not None:
        o = m.auth.oauth2
        oauth = {
            "issuer_url": o.issuer_url,
            "jwks_url": o.jwks_url,
            "audience": o.audience,
            "algorithms": list(o.algorithms),
            "required_scopes": list(o.required_scopes),
            "resource_server_url": o.resource_server_url,
        }
    security = {
        "trusted_hosts": list(sec.trusted_hosts),
        "cors_origins": list(sec.cors_origins),
        "max_request_bytes": sec.max_request_bytes,
        "rate_limit": sec.rate_limit.model_dump() if sec.rate_limit else None,
        "allow_private_networks": sec.allow_private_networks,
        "allowed_hosts": list(sec.allowed_hosts),
    }
    allow_anonymous = any(not item.access.required for item in [*info.tools, *info.resources])
    rows: list[tuple[str, str]] = [
        ("SERVER_NAME", repr(info.slug)),
        ("DISPLAY_NAME", repr(info.display_name)),
        ("DESCRIPTION", repr(info.description)),
        ("INSTRUCTIONS", repr(_instructions(info))),
        ("VERSION", repr(info.version)),
        ("TRANSPORTS", repr(tuple(info.transports))),
        ("DEFAULT_TRANSPORT", repr(info.default_transport)),
        ("HTTP_HOST", repr(info.http.host)),
        ("HTTP_PORT", repr(info.http.port)),
        ("HTTP_PATH", repr(info.http.path)),
        ("STATELESS_HTTP", repr(info.http.stateless)),
        ("JSON_RESPONSE", repr(info.http.json_response)),
        ("LOG_LEVEL", repr(m.observability.log_level)),
        ("LOG_FORMAT", repr(m.observability.log_format)),
        ("LOCAL_SCOPES", repr(tuple(m.auth.local_scopes))),
        ("AUTH_TYPE", repr(m.auth.type)),
        ("ALLOW_ANONYMOUS", repr(allow_anonymous)),
        ("OAUTH", py_pretty(oauth)),
        ("SCOPES", repr(tuple(info.scopes))),
        ("SECURITY", py_pretty(security)),
        ("METRICS", repr(m.observability.metrics)),
        ("TELEMETRY", repr(m.observability.telemetry.enabled)),
    ]
    lines = [
        '"""Static configuration of this server. Generated by MCPForge from manifest.yaml.',
        "",
        "Values that differ between environments are overridable through environment variables",
        "(see settings.py and .env.example); the constants below are their defaults.",
        '"""',
        "",
        "from typing import Any",
        "",
    ]
    for name, value in rows:
        ann = ": dict[str, Any] | None" if name == "OAUTH" else ": dict[str, Any]" if name == "SECURITY" else ""
        lines.append(f"{name}{ann} = {value}")
    return "\n".join(lines) + "\n"


def _instructions(info: ProjectInfo) -> str:
    parts = [info.description.strip()]
    writes = [t for t in info.tools if t.operation != "read"]
    if writes:
        parts.append(
            "Tools that change data: " + ", ".join(t.name for t in writes) + ". Confirm with the user "
            "before calling them."
        )
    return " ".join(p for p in parts if p)
