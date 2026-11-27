"""Generates the pytest suite shipped with every Python MCP server.

Each active tool gets a sample call with realistic mocked integration data that checks the
result against the published output schema, a validation test for missing arguments, and
any test cases written in the manifest. Resources, prompts, server metadata and the
security layer (scopes, authentication, HTTP limits) are covered as well.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import quote, urlsplit

from ...codegen.files import FileSet
from ...codegen.render import render
from ...codegen.samples import sample_output
from ...manifest.env import integration_prefix
from ...manifest.models import (
    CodeHandler,
    FilesystemHandler,
    FilesystemIntegration,
    HttpHandler,
    LlmHandler,
    LlmIntegration,
    MongoHandler,
    RedisHandler,
    ResourceSpec,
    RestIntegration,
    SchemaNode,
    SqlHandler,
    SqlIntegration,
    ToolSpec,
)
from ...manifest.templating import STRUCTURED_PLACEHOLDER, expand_optional
from ..base import ProjectInfo, integration_kind, test_value
from .emit import py_pretty, resource_variables

TEMPLATES = "targets/python/templates"
TEST_API_KEY = "test-api-key-0123456789abcdef"


@dataclass
class Case:
    name: str
    tool: str
    arguments: dict[str, Any]
    mocks: list[tuple[str, Any]] = field(default_factory=list)
    expect_error: bool = False
    error_contains: str | None = None
    expect: Any = None
    check_schema: bool = True
    asserts: list[str] = field(default_factory=list)
    doc: str | None = None


# -- sample data ------------------------------------------------------------------------------


def _row(node: SchemaNode | None) -> dict[str, Any]:
    value = sample_output(node)
    return value if isinstance(value, dict) else {"value": value}


def _items(node: SchemaNode | None) -> list[Any]:
    if node is not None and node.type == "array":
        return [sample_output(node.items)] if node.items is not None else []
    return [_row(node)]


def wrap_at_path(value: Any, path: str | None) -> Any:
    """Build a response body that yields ``value`` at a dotted ``response_path``."""
    if not path:
        return value
    parts = re.findall(r"([^.\[\]]+)|\[(\d+)\]", path)
    result = value
    for name, index in reversed(parts):
        result = [result] * (int(index) + 1) if index else {name: result}
    return result


def render_template_string(template: str, args: dict[str, Any]) -> Any:
    """Render sample arguments; built-in values ({$today}) stay for the test fakes to fill in at run time."""

    def text(m: re.Match[str]) -> str:
        if m.group(1).startswith("$"):
            return m.group(0)
        return "" if args.get(m.group(1)) is None else str(args.get(m.group(1)))

    template = expand_optional(template, args)
    whole = STRUCTURED_PLACEHOLDER.fullmatch(template)
    if whole and not whole.group(1).startswith("$"):
        return args.get(whole.group(1))
    return STRUCTURED_PLACEHOLDER.sub(text, template)


def auto_mock(info: ProjectInfo, tool: ToolSpec, args: dict[str, Any]) -> tuple[str, Any] | None:
    """A mocked integration response that lets ``tool`` succeed with its sample arguments."""
    h = tool.handler
    out = tool.output
    match h:
        case SqlHandler():
            if h.mode == "many":
                return h.integration, {"rows": _items(out)}
            if h.mode == "one":
                return h.integration, {"rows": [_row(out)]}
            if h.mode == "scalar":
                return h.integration, {"rows": [{"value": sample_output(out) if out is not None else 1}]}
            return h.integration, {"rowcount": 1}
        case MongoHandler():
            if h.operation in ("find", "aggregate"):
                return h.integration, {"documents": _items(out)}
            if h.operation == "find_one":
                return h.integration, {"documents": [_row(out)]}
            if h.operation == "count":
                return h.integration, {"documents": [{}, {}, {}]}
            return None
        case RedisHandler():
            if h.command in ("get", "hget") and out is not None and out.type == "string":
                return h.integration, {"value": sample_output(out)}
            return None
        case HttpHandler():
            body = sample_output(out) if out is not None else {"ok": True}
            return h.integration, {"status": 200, "body": wrap_at_path(body, h.response_path)}
        case LlmHandler():
            if h.response_format == "json":
                return h.integration, {"text": json.dumps(sample_output(out) if out is not None else {"ok": True})}
            text = sample_output(out) if out is not None and out.type == "string" else "Example answer."
            return h.integration, {"text": str(text)}
        case FilesystemHandler():
            files = filesystem_seed(info, h, args)
            return (h.integration, {"files": files}) if files else None
    return None


def filesystem_seed(info: ProjectInfo, h: FilesystemHandler, args: dict[str, Any]) -> dict[str, str]:
    integ = info.manifest.integration(h.integration)
    ext = ".txt"
    if isinstance(integ, FilesystemIntegration) and integ.allowed_extensions:
        first = integ.allowed_extensions[0]
        ext = first if first.startswith(".") else f".{first}"
    target = str(render_template_string(h.path, args) or "").strip("/")
    query = str(render_template_string(h.query, args)) if h.query else "example"
    content = f"Example text mentioning {query}.\n"
    if h.operation in ("read_text", "stat", "delete", "append_text") or (
        h.operation == "write_text" and h.write_mode == "replace"
    ):
        return {target: content} if target else {}
    if h.operation in ("list_dir", "search"):
        prefix = f"{target}/" if target and target != "." else ""
        return {f"{prefix}example{ext}": content}
    return {}


# -- cases ------------------------------------------------------------------------------------------


def _http_asserts(info: ProjectInfo, tool: ToolSpec, args: dict[str, Any]) -> list[str]:
    h = tool.handler
    assert isinstance(h, HttpHandler)
    integ = info.manifest.integration(h.integration)
    lines = [f"request = fakes[{h.integration!r}].requests[-1]", f"assert request.method == {h.method!r}"]
    if not isinstance(integ, RestIntegration):
        return lines
    rendered = expand_optional(h.path, args)
    for name in STRUCTURED_PLACEHOLDER.findall(rendered):
        value = args.get(name)
        if value is None:
            return lines
        text = ("true" if value else "false") if isinstance(value, bool) else str(value)
        if quote(text, safe="") != text:
            return lines
        rendered = rendered.replace("{" + name + "}", text)
    base_path = urlsplit(integ.base_url).path.rstrip("/")
    lines.append(f"assert request.url.path == {base_path + rendered!r}")
    return lines


def tool_cases(info: ProjectInfo, tool: ToolSpec) -> list[Case]:
    cases: list[Case] = []
    used: set[str] = set()

    def unique(name: str) -> str:
        n = name
        while n in used:
            n += "_case"
        used.add(n)
        return n

    h = tool.handler
    integration = getattr(h, "integration", None)
    args = info.sample_args(tool)
    scaffold = isinstance(h, CodeHandler) and h.status == "scaffold"
    if scaffold:
        cases.append(
            Case(
                unique(f"test_{tool.name}_reports_not_implemented"),
                tool.name,
                args,
                expect_error=True,
                error_contains="not implemented",
                check_schema=False,
                doc="Scaffolded handlers must fail loudly instead of pretending to work.",
            )
        )
    elif not isinstance(h, CodeHandler):
        mock = auto_mock(info, tool, args)
        asserts: list[str] = []
        if isinstance(h, SqlHandler):
            asserts.append(f'assert fakes[{h.integration!r}].calls[-1]["write"] is {tool.operation != "read"}')
        if isinstance(h, HttpHandler):
            asserts += _http_asserts(info, tool, args)
        cases.append(
            Case(
                unique(f"test_{tool.name}_sample_call"),
                tool.name,
                args,
                mocks=[mock] if mock else [],
                asserts=asserts,
                doc="Calls the tool with sample arguments against mocked integration data.",
            )
        )
    for tc in tool.tests:
        mocks = [(integration, tc.mock)] if tc.mock is not None and integration else []
        cases.append(
            Case(
                unique(f"test_{tool.name}_{tc.name}"),
                tool.name,
                dict(tc.input),
                mocks=mocks,
                expect_error=tc.expect_error,
                expect=tc.expect,
                check_schema=not tc.expect_error,
                doc=f"Manifest test case {tc.name!r}.",
            )
        )
    required = tool.input.required or []
    if required and not scaffold:
        cases.append(
            Case(
                unique(f"test_{tool.name}_rejects_missing_arguments"),
                tool.name,
                {},
                expect_error=True,
                check_schema=False,
                doc=f"Required argument(s): {', '.join(required)}.",
            )
        )
    return cases


def render_case(case: Case) -> str:
    lines = [f"async def {case.name}(client: Client, fakes: Fakes) -> None:"]
    if case.doc:
        lines.append(f"    {_docstring(case.doc)}")
    for integration_id, mock in case.mocks:
        lines.append(f"    fakes.queue({integration_id!r}, {py_pretty(mock, 4)})")
    lines.append(f"    result = await client.call_tool({case.tool!r}, {py_pretty(case.arguments, 4)})")
    if case.expect_error:
        lines.append("    assert result.is_error, structured(result)")
        if case.error_contains:
            lines.append(f"    assert {case.error_contains!r} in text_of(result)")
    else:
        lines.append("    assert not result.is_error, text_of(result)")
        if case.check_schema:
            lines.append(f"    await assert_matches_output_schema(client, {case.tool!r}, result)")
        if case.expect is not None:
            lines.append(f"    assert_subset({py_pretty(case.expect, 4)}, structured(result))")
    lines += [f"    {a}" for a in case.asserts]
    return "\n".join(lines)


def _docstring(text: str) -> str:
    return '"""' + text.replace("\\", "\\\\").replace('"""', '\\"\\"\\"') + '"""'


# -- resources and prompts ----------------------------------------------------------------------------


def resource_sample_uri(res: ResourceSpec) -> tuple[str, dict[str, Any]]:
    values: dict[str, Any] = {}
    uri = res.uri
    for var in resource_variables(res):
        kind = res.parameter_types.get(var, "string")
        value: Any = {"integer": 1, "number": 1.5, "boolean": "true"}.get(kind, "example")
        values[var] = value
        uri = uri.replace("{" + var + "}", str(value))
    return uri, values


def resource_mock(res: ResourceSpec) -> tuple[str, Any] | None:
    h = res.handler
    match h:
        case SqlHandler():
            if h.mode == "many":
                return h.integration, {"rows": [{"id": 1, "name": "Example"}]}
            return h.integration, {"rows": [{"id": 1, "name": "Example"}]}
        case MongoHandler():
            return h.integration, {"documents": [{"_id": "65f1c0ffee0000000000c0de", "name": "Example"}]}
        case RedisHandler():
            return h.integration, {"value": "example"}
        case HttpHandler():
            return h.integration, {"status": 200, "body": wrap_at_path({"id": 1, "name": "Example"}, h.response_path)}
        case LlmHandler():
            return h.integration, {
                "text": json.dumps({"summary": "Example"}) if h.response_format == "json" else "Example answer."
            }
        case FilesystemHandler():
            target = str(render_template_string(h.path, resource_sample_uri(res)[1]) or "").strip("/")
            if h.operation in ("read_text", "stat") and target:
                return h.integration, {"files": {target: "Example text.\n"}}
            if h.operation in ("list_dir", "search"):
                prefix = f"{target}/" if target and target != "." else ""
                return h.integration, {"files": {f"{prefix}example.txt": "Example text mentioning example.\n"}}
    return None


def resource_tests(info: ProjectInfo) -> list[str]:
    out: list[str] = []
    for res in info.resources:
        h = res.handler
        uri, _ = resource_sample_uri(res)
        lines = [f"async def test_resource_{res.name}(client: Client, fakes: Fakes) -> None:"]
        scaffold = isinstance(h, CodeHandler) and h.status == "scaffold"
        if isinstance(h, CodeHandler) and not scaffold:
            continue
        mock = resource_mock(res)
        if mock:
            lines.append(f"    fakes.queue({mock[0]!r}, {py_pretty(mock[1], 4)})")
        if scaffold:
            lines += [
                '    with pytest.raises(MCPError, match="not implemented"):',
                f"        await client.read_resource({uri!r})",
            ]
        else:
            lines += [
                f"    result = await client.read_resource({uri!r})",
                '    assert result.contents, "resource returned no contents"',
                "    text = result.contents[0].text",
            ]
            if res.mime_type == "application/json" or res.mime_type.endswith("+json"):
                lines.append("    json.loads(text)")
            else:
                lines.append("    assert isinstance(text, str)")
        out.append("\n".join(lines))
    return out


def prompt_tests(info: ProjectInfo) -> list[str]:
    out: list[str] = []
    for p in info.prompts:
        args = {a.name: f"sample-{a.name.replace('_', '-')}" for a in p.arguments if a.required}
        lines = [
            f"async def test_prompt_{p.name}(client: Client) -> None:",
            f"    result = await client.get_prompt({p.name!r}, {py_pretty(args, 4)})",
            f"    assert len(result.messages) == {len(p.messages)}",
        ]
        text_refs = set().union(
            *(set(re.findall(r"\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}", m.content)) for m in p.messages)
        )
        for name, value in args.items():
            if name in text_refs:
                lines.append(f"    assert any({value!r} in m.content.text for m in result.messages)")
        out.append("\n".join(lines))
        if any(a.required for a in p.arguments):
            out.append(
                "\n".join(
                    [
                        f"async def test_prompt_{p.name}_requires_arguments(client: Client) -> None:",
                        "    with pytest.raises(MCPError):",
                        f"        await client.get_prompt({p.name!r}, {{}})",
                    ]
                )
            )
    return out


# -- environment ------------------------------------------------------------------------------------


def test_environment(info: ProjectInfo) -> list[tuple[str, str]]:
    env: dict[str, str] = {
        "LOG_LEVEL": "WARNING",
        "LOG_FORMAT": "text",
        "MCP_TRANSPORT": "stdio",
        "MCP_ALLOW_PRIVATE_NETWORKS": "true",
    }
    for var in info.env:
        if var.source.startswith("integration:") or var.source == "custom":
            if var.name.endswith("_ROOT"):
                continue
            if var.required or var.default is not None:
                env.setdefault(var.name, test_value(var))
    return sorted(env.items())


def integration_rows(info: ProjectInfo) -> list[dict[str, Any]]:
    rows = []
    fixtures = info.manifest.dev_fixtures.files
    for integ in info.integrations:
        kind = integration_kind(integ)
        row: dict[str, Any] = {"id": integ.id, "kind": kind}
        if isinstance(integ, SqlIntegration):
            row["dialect"] = integ.type
        if isinstance(integ, LlmIntegration):
            row["provider"] = integ.provider
        if isinstance(integ, FilesystemIntegration):
            row["root_env"] = f"{integration_prefix(integ.id)}_ROOT"
            row["seed"] = dict(fixtures.get(integ.id, {}))
        rows.append(row)
    return rows


# -- security --------------------------------------------------------------------------------------


def security_context(info: ProjectInfo) -> dict[str, Any]:
    scoped = next(
        (t for t in info.tools if t.access.scopes and t.access.required and not (isinstance(t.handler, CodeHandler))),
        None,
    )
    protected = next((t for t in info.tools if t.access.required and not isinstance(t.handler, CodeHandler)), None)
    open_tool = next((t for t in info.tools if not t.access.required and not isinstance(t.handler, CodeHandler)), None)
    sec = info.manifest.security
    oauth = info.manifest.auth.oauth2
    return {
        "auth_type": info.auth.type,
        "has_http": info.has_http,
        "http_transport": info.http_transport,
        "mcp_path": info.mcp_path,
        "scoped_tool": scoped.name if scoped else None,
        "scoped_args": info.sample_args(scoped) if scoped else {},
        "scoped_scopes": list(scoped.access.scopes) if scoped else [],
        "protected_tool": protected.name if protected else None,
        "protected_args": info.sample_args(protected) if protected else {},
        "open_tool": open_tool.name if open_tool else None,
        "api_key": TEST_API_KEY,
        "api_key_header": (info.auth.api_key.header if info.auth.api_key else "authorization"),
        "allow_anonymous": any(not t.access.required for t in info.tools)
        or any(not r.access.required for r in info.resources),
        "metrics": info.manifest.observability.metrics,
        "rate_limited": sec.rate_limit is not None,
        "max_request_bytes": sec.max_request_bytes,
        "oauth_audience": (oauth.audience or oauth.resource_server_url or "https://mcp.example.test/mcp")
        if oauth
        else None,
        "oauth_algorithm": (oauth.algorithms[0] if oauth else "RS256"),
        "required_scopes": list(oauth.required_scopes) if oauth else [],
        "all_scopes": list(info.scopes),
        "tool_names": [t.name for t in info.tools],
    }


# -- assembly ----------------------------------------------------------------------------------------


def py_set(items: Any) -> str:
    values = [repr(v) for v in sorted(set(items))]
    if not values:
        return "set()"
    inline = "{" + ", ".join(values) + "}"
    return inline if len(inline) <= 80 else "{\n" + "".join(f"    {v},\n" for v in values) + "}"


def add_tests(files: FileSet, info: ProjectInfo) -> None:
    package = info.python_package
    files.add("tests/__init__.py", "")
    files.add("tests/fakes.py", render(TEMPLATES, "fakes.py.j2", package=package))
    files.add(
        "tests/conftest.py",
        render(
            TEMPLATES,
            "conftest.py.j2",
            package=package,
            test_env=test_environment(info),
            integrations=integration_rows(info),
        ),
    )
    blocks = [render_case(c) for t in info.tools for c in tool_cases(info, t)]
    blocks += resource_tests(info) + prompt_tests(info)
    if blocks:
        body = "\n".join(blocks)
        helpers = ["Fakes", "assert_matches_output_schema", "assert_subset", "structured", "text_of"]
        used = [h for h in helpers if re.search(rf"\b{h}\b", body)]
        files.add(
            "tests/test_tools.py",
            render(
                TEMPLATES,
                "test_tools.py.j2",
                blocks=blocks,
                fake_imports=used,
                needs_json="json." in body,
                needs_mcp_error="MCPError" in body,
            ),
        )
    files.add(
        "tests/test_server.py",
        render(
            TEMPLATES,
            "test_server.py.j2",
            package=package,
            info=info,
            tool_names=py_set(t.name for t in info.tools),
            excluded=py_set(t.name for t in info.excluded_tools),
            write_tools=py_set(t.name for t in info.tools if t.operation != "read"),
            resource_uris=py_set(r.uri for r in info.resources if not resource_variables(r)),
            resource_templates=py_set(r.uri for r in info.resources if resource_variables(r)),
            prompt_names=py_set(p.name for p in info.prompts),
            integration_ids=py_set(i.id for i in info.integrations),
        ),
    )
    files.add(
        "tests/test_security.py",
        render(
            TEMPLATES,
            "test_security.py.j2",
            package=package,
            s=security_context(info),
        ),
    )
