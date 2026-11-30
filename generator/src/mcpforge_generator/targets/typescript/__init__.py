"""TypeScript target: a Node.js project on the official MCP TypeScript SDK.

The generated package combines static runtime modules copied from ``runtime/`` (transports,
auth, policy, adapters) with modules emitted from the manifest (config, tools, resources,
prompts, adapter wiring). The result depends only on public npm packages.
"""

from __future__ import annotations

from importlib import resources

from ...codegen.files import FileSet
from ...codegen.render import render
from ..base import ProjectInfo
from ..common import LanguageProfile, StdioLaunch, add_common_files
from .emit import (
    adapter_modules,
    emit_adapters_init,
    emit_config,
    emit_prompts,
    emit_resource,
    emit_resources_init,
    emit_tool,
    emit_tools_init,
)
from .tests import add_tests

TEMPLATES = "targets/typescript/templates"
NODE_VERSION = "22"
SDK_PACKAGE = "@modelcontextprotocol/sdk"
SDK_VERSION = "^1.32.0"
SDK_LABEL = f"{SDK_PACKAGE}@{SDK_VERSION}"
RUNTIME_MODULES = (
    "jsonutil",
    "logs",
    "settings",
    "auth",
    "policy",
    "server",
)
_DRIVERS = {
    "postgres": ("pg", "^8.23.0"),
    "mysql": ("mysql2", "^3.25.0"),
    "mongodb": ("mongodb", "^7.9.0"),
    "redis": ("ioredis", "^6.1.0"),
}


class _Dep:
    __slots__ = ("name", "version")

    def __init__(self, name: str, version: str) -> None:
        self.name = name
        self.version = version


def dependencies(info: ProjectInfo) -> list[_Dep]:
    deps = [
        _Dep(SDK_PACKAGE, SDK_VERSION),
        _Dep("zod", "^4.6.0"),
        _Dep("express", "^5.3.0"),
    ]
    for integ in info.integrations:
        driver = _DRIVERS.get(integ.type)
        if driver and not any(d.name == driver[0] for d in deps):
            deps.append(_Dep(driver[0], driver[1]))
    return deps


def dev_dependencies(info: ProjectInfo) -> list[_Dep]:
    deps = [
        _Dep("typescript", "^7.0.0"),
        _Dep("vitest", "^5.1.0"),
        _Dep("tsx", "^4.23.0"),
        _Dep("@types/node", "^22.0.0"),
        _Dep("@types/express", "^5.0.0"),
    ]
    if any(d.name == "pg" for d in dependencies(info)):
        deps.append(_Dep("@types/pg", "^8.23.0"))
    return deps


def profile(info: ProjectInfo) -> LanguageProfile:
    slug = info.slug
    layout = [
        ("src/server.ts", "Entry point: command line, transports and startup checks."),
        ("src/config.ts", "Static configuration generated from the manifest."),
        ("src/tools/", "One module per tool: typed signature, Zod schemas and handler."),
    ]
    if info.resources:
        layout.append(("src/resources/", "One module per resource or resource template."))
    if info.prompts:
        layout.append(("src/prompts.ts", "Prompt templates."))
    if any(item.handler.type == "code" for item in [*info.tools, *info.resources]):
        layout.append(("src/handlers/", "Custom handler code copied from the manifest."))
    layout += [
        ("src/adapters/", "Integration adapters and the outbound request guard."),
        ("src/auth.ts, policy.ts", "Authentication, per-call authorization, timeouts and error mapping."),
        ("src/settings.ts, logs.ts", "Runtime settings and observability."),
        ("tests/", "Generated vitest suite with mocks for every integration."),
        ("clients/", "Configuration for Cursor, Claude, VS Code, Codex, Gemini CLI and others."),
    ]
    if info.options.include_deploy:
        layout.append(
            (
                "Dockerfile" + (", docker-compose.yml" if info.has_http else ""),
                "Container image and local orchestration.",
            )
        )
        if info.has_http:
            layout.append(("deploy/k8s/", "Kustomize base and per-environment overlays."))
    layout += [
        ("manifest.yaml", "The server definition this project was generated from."),
        ("mcpforge.json", "Generator version, manifest digest and inventory."),
    ]
    run_http = f"npm start -- --transport {info.http_transport}" if info.http_transport else None
    if info.has_stdio:
        inspector = f"npx @modelcontextprotocol/inspector npx tsx src/server.ts -- --env-file .env"
    else:
        inspector = (
            f"{run_http} --env-file .env &\nnpx @modelcontextprotocol/inspector --cli "
            f"--server-url {info.local_url()} --transport {'sse' if info.http_transport == 'sse' else 'http'}"
            " --method tools/list"
        )
    return LanguageProfile(
        language="typescript",
        label="TypeScript",
        sdk=SDK_LABEL,
        requirements=["Node.js 20 or newer", "[npm](https://docs.npmjs.com/)"],
        install="npm install",
        test="npx vitest run",
        lint="npx tsc --noEmit",
        run="npx tsx src/server.ts",
        run_http=run_http,
        check="node dist/server.js --check",
        launch=StdioLaunch("npx", ["tsx", f"{info.install_dir}/src/server.ts", "--env-file", ".env"]),
        inspector=inspector,
        layout=layout,
        handlers_dir="src/handlers",
    )


def _runtime(path: str) -> str:
    return resources.files(__package__).joinpath("runtime", path).read_text(encoding="utf-8")


def generate(info: ProjectInfo) -> FileSet:
    files = FileSet()
    src = "src"

    for module in RUNTIME_MODULES:
        files.add(f"{src}/{module}.ts", _runtime(f"{module}.ts"))
    files.add(f"{src}/config.ts", emit_config(info))

    files.add(f"{src}/adapters/index.ts", emit_adapters_init(info))
    for module in adapter_modules(info):
        files.add(f"{src}/adapters/{module}.ts", _runtime(f"adapters/{module}.ts"))

    tool_modules = [emit_tool(info, tool) for tool in info.tools]
    for tm in tool_modules:
        files.add(f"{src}/tools/{tm.module}.ts", tm.source)
    files.add(f"{src}/tools/index.ts", emit_tools_init(tool_modules))

    resource_modules = [emit_resource(info, res) for res in info.resources]
    for rm in resource_modules:
        files.add(f"{src}/resources/{rm.module}.ts", rm.source)
    files.add(f"{src}/resources/index.ts", emit_resources_init(resource_modules))
    files.add(f"{src}/prompts.ts", emit_prompts(info, info.prompts))

    files.add(
        "package.json",
        render(
            TEMPLATES,
            "package.json.j2",
            info=info,
            dependencies=dependencies(info),
            dev_dependencies=dev_dependencies(info),
        ),
    )
    files.add("tsconfig.json", render(TEMPLATES, "tsconfig.json.j2"))
    files.add("vitest.config.ts", render(TEMPLATES, "vitest.config.ts.j2"))
    files.add(".gitignore", render(TEMPLATES, "gitignore.j2"))
    if info.options.include_deploy:
        files.add(
            "Dockerfile",
            render(TEMPLATES, "Dockerfile.j2", info=info, node_version=NODE_VERSION),
        )
        files.add(".dockerignore", render(TEMPLATES, "dockerignore.j2"))
    if info.options.include_tests:
        add_tests(files, info)
    add_common_files(files, info, profile(info))
    return files
