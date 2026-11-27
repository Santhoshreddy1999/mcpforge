"""Python target: a uv project on the official MCP Python SDK (``MCPServer`` API).

The generated package combines static runtime modules copied from ``runtime/`` (transports,
auth, policy, adapters) with modules emitted from the manifest (config, tools, resources,
prompts, adapter wiring). The result depends only on public PyPI packages.
"""

from __future__ import annotations

from importlib import resources

from ...codegen.files import FileSet
from ...codegen.pyformat import format_python
from ...codegen.pyschema import docstring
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

TEMPLATES = "targets/python/templates"
PYTHON_VERSION = "3.13"
UV_VERSION = "0.13.10"
SDK_REQUIREMENT = "mcp>=2.3.0,<3"
RUNTIME_MODULES = (
    "jsonutil",
    "validators",
    "logs",
    "settings",
    "auth",
    "metrics",
    "telemetry",
    "policy",
    "http_app",
    "server",
)
_DRIVERS = {
    "postgres": "asyncpg>=0.30",
    "mysql": "aiomysql>=0.2.0",
    "mongodb": "pymongo>=4.13",
    "redis": "redis>=6.0",
}


def dependencies(info: ProjectInfo) -> list[str]:
    deps = [
        SDK_REQUIREMENT,
        "anyio>=4.9",
        "httpx2>=2.10",
        "pydantic>=2.12",
        "prometheus-client>=0.21",
        "starlette>=0.48",
    ]
    if info.has_http:
        deps.append("uvicorn>=0.31.1")
    if info.auth.type == "oauth2":
        deps.append("pyjwt[crypto]>=2.10.1")
    for integ in info.integrations:
        driver = _DRIVERS.get(integ.type)
        if driver and driver not in deps:
            deps.append(driver)
    return deps


def dev_dependencies(info: ProjectInfo) -> list[str]:
    return ["pytest>=9.0", "jsonschema>=4.23", "ruff>=0.15"]


def profile(info: ProjectInfo) -> LanguageProfile:
    slug, pkg = info.slug, info.python_package
    layout = [
        (f"src/{pkg}/server.py", "Entry point: command line, transports and startup checks."),
        (f"src/{pkg}/config.py", "Static configuration generated from the manifest."),
        (f"src/{pkg}/tools/", "One module per tool: typed signature, schemas, annotations and handler."),
    ]
    if info.resources:
        layout.append((f"src/{pkg}/resources/", "One module per resource or resource template."))
    if info.prompts:
        layout.append((f"src/{pkg}/prompts.py", "Prompt templates."))
    if any(item.handler.type == "code" for item in [*info.tools, *info.resources]):
        layout.append((f"src/{pkg}/handlers/", "Custom handler code copied from the manifest."))
    layout += [
        (f"src/{pkg}/adapters/", "Integration adapters and the outbound request guard."),
        (f"src/{pkg}/auth.py, policy.py", "Authentication, per-call authorization, timeouts and error mapping."),
    ]
    if info.has_http:
        layout.append((f"src/{pkg}/http_app.py", "HTTP gateway: authentication, limits, health and metrics."))
    layout += [
        (f"src/{pkg}/settings.py, logs.py, metrics.py, telemetry.py", "Runtime settings and observability."),
        ("tests/", "Generated pytest suite with in-memory fakes for every integration."),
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
    run_http = f"uv run {slug} --transport {info.http_transport}" if info.http_transport else None
    if info.has_stdio:
        inspector = f"npx @modelcontextprotocol/inspector uv run {slug} -- --env-file .env"
    else:
        inspector = (
            f"{run_http} --env-file .env &\nnpx @modelcontextprotocol/inspector --cli "
            f"--server-url {info.local_url()} --transport {'sse' if info.http_transport == 'sse' else 'http'}"
            " --method tools/list"
        )
    return LanguageProfile(
        language="python",
        label="Python",
        sdk=SDK_REQUIREMENT,
        requirements=["Python 3.12 or newer", "[uv](https://docs.astral.sh/uv/)"],
        install="uv sync",
        test="uv run pytest",
        lint="uv run ruff check .",
        run=f"uv run {slug}",
        run_http=run_http,
        check=f"uv run {slug} --check",
        launch=StdioLaunch("uv", ["--directory", info.install_dir, "run", slug, "--env-file", ".env"]),
        inspector=inspector,
        layout=layout,
        handlers_dir=f"src/{pkg}/handlers",
    )


def _runtime(path: str) -> str:
    return resources.files(__package__).joinpath("runtime", path).read_text(encoding="utf-8")


def generate(info: ProjectInfo) -> FileSet:
    files = FileSet()
    pkg = info.python_package
    src = f"src/{pkg}"

    files.add(
        f"{src}/__init__.py",
        f"{docstring(info.display_name + ' MCP server. Generated by MCPForge.')}\n\n__version__ = {info.version!r}\n",
    )
    files.add(f"{src}/__main__.py", "from .server import run\n\nrun()\n")
    for module in RUNTIME_MODULES:
        files.add(f"{src}/{module}.py", _runtime(f"{module}.py"))
    files.add(f"{src}/config.py", emit_config(info))

    files.add(f"{src}/adapters/__init__.py", emit_adapters_init(info))
    for module in adapter_modules(info):
        files.add(f"{src}/adapters/{module}.py", _runtime(f"adapters/{module}.py"))

    handlers: list[tuple[str, str]] = []
    tool_modules = [emit_tool(info, tool) for tool in info.tools]
    for tm in tool_modules:
        files.add(f"{src}/tools/{tm.module}.py", tm.source)
        if tm.impl:
            handlers.append(tm.impl)
    files.add(f"{src}/tools/__init__.py", emit_tools_init(tool_modules))

    resource_modules = [emit_resource(info, res) for res in info.resources]
    for rm in resource_modules:
        files.add(f"{src}/resources/{rm.module}.py", rm.source)
        if rm.impl:
            handlers.append(rm.impl)
    files.add(f"{src}/resources/__init__.py", emit_resources_init(resource_modules))
    files.add(f"{src}/prompts.py", emit_prompts(info, info.prompts))

    if handlers:
        files.add(f"{src}/handlers/__init__.py", docstring("Custom handlers copied from manifest.yaml.") + "\n")
        for module, source in handlers:
            files.add(f"{src}/handlers/{module}.py", source)

    files.add(
        "pyproject.toml",
        render(
            TEMPLATES,
            "pyproject.toml.j2",
            info=info,
            package=pkg,
            dependencies=dependencies(info),
            dev_dependencies=dev_dependencies(info),
        ),
    )
    files.add(".gitignore", render(TEMPLATES, "gitignore.j2"))
    files.add(".python-version", PYTHON_VERSION)
    if info.options.include_deploy:
        files.add(
            "Dockerfile",
            render(TEMPLATES, "Dockerfile.j2", info=info, python_version=PYTHON_VERSION, uv_version=UV_VERSION),
        )
        files.add(".dockerignore", render(TEMPLATES, "dockerignore.j2"))
    if info.options.include_ci:
        files.add(".github/workflows/ci.yml", render(TEMPLATES, "ci.yml.j2", info=info, python_version=PYTHON_VERSION))
    if info.options.include_tests:
        add_tests(files, info)
    format_python(files, first_party=pkg, exclude=(f"{src}/handlers/",))
    add_common_files(files, info, profile(info))
    return files
