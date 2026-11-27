"""Server assembly and command-line entry point."""

from __future__ import annotations

import argparse
import ipaddress
import json
import logging
import os
import sys
from typing import Any

import anyio
from mcp.server.mcpserver import MCPServer

from . import config
from .adapters import registry
from .auth import Authenticator, use_http_mode, use_local_mode
from .logs import setup_logging
from .policy import bind_server
from .settings import ConfigError, get_settings, load_env_file, reset_settings
from .telemetry import telemetry

log = logging.getLogger("mcp.server")


def build_server() -> MCPServer:
    from .prompts import register_prompts
    from .resources import register_resources
    from .tools import register_tools

    server = MCPServer(
        name=config.SERVER_NAME,
        title=config.DISPLAY_NAME,
        description=config.DESCRIPTION,
        instructions=config.INSTRUCTIONS,
        version=config.VERSION,
        log_level=get_settings().log_level,
    )
    register_tools(server)
    register_resources(server)
    register_prompts(server)
    bind_server(server)
    return server


async def shutdown() -> None:
    await telemetry.aclose()
    await registry.aclose()


async def check() -> int:
    results = await registry.check()
    print(json.dumps({"server": config.SERVER_NAME, "version": config.VERSION, "integrations": results}, indent=2))
    await shutdown()
    return 0 if all(r.get("ok") for r in results.values()) else 1


async def serve_stdio(server: MCPServer) -> None:
    use_local_mode()
    try:
        await server.run_stdio_async()
    finally:
        await shutdown()


def _is_loopback(host: str) -> bool:
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


async def serve_http(server: MCPServer) -> None:
    import uvicorn

    from .http_app import build_http_app

    settings = get_settings()
    authenticator = Authenticator()
    use_http_mode()
    if not authenticator.enforced and not _is_loopback(settings.host):
        log.warning(
            "authentication is disabled and the server listens on a non-loopback address; "
            "anyone who can reach it can call every tool"
        )
    if not settings.trusted_hosts and not _is_loopback(settings.host):
        log.info("DNS rebinding protection is off; set MCP_TRUSTED_HOSTS to the public host name(s)")
    app = build_http_app(server, settings, authenticator)
    uv = uvicorn.Server(
        uvicorn.Config(
            app,
            host=settings.host,
            port=settings.port,
            log_config=None,
            access_log=False,
            server_header=False,
            proxy_headers=True,
            timeout_graceful_shutdown=10,
            lifespan="on",
        )
    )
    log.info(
        "serving",
        extra={
            "transport": settings.transport,
            "host": settings.host,
            "port": settings.port,
            "path": settings.path if settings.transport == "streamable-http" else "/sse",
            "auth": authenticator.mode,
        },
    )
    try:
        await uv.serve()
    finally:
        await shutdown()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog=config.SERVER_NAME, description=config.DESCRIPTION)
    parser.add_argument("--transport", choices=config.TRANSPORTS, help="override MCP_TRANSPORT")
    parser.add_argument("--host", help="override MCP_HOST")
    parser.add_argument("--port", type=int, help="override MCP_PORT")
    parser.add_argument("--env-file", help="load variables from this dotenv file when it exists (set ones win)")
    parser.add_argument("--check", action="store_true", help="check configuration and integrations, then exit")
    parser.add_argument("--version", action="version", version=f"{config.SERVER_NAME} {config.VERSION}")
    args = parser.parse_args(argv)
    for flag, env in ((args.transport, "MCP_TRANSPORT"), (args.host, "MCP_HOST"), (args.port, "MCP_PORT")):
        if flag is not None:
            os.environ[env] = str(flag)
    reset_settings()
    try:
        if args.env_file:
            load_env_file(args.env_file)
        settings = get_settings()
        setup_logging(settings.log_level, settings.log_format)
        server = build_server()
        if args.check:
            return anyio.run(check)
        if settings.transport == "stdio":
            anyio.run(serve_stdio, server)
        else:
            anyio.run(serve_http, server)
    except ConfigError as exc:
        print(f"{config.SERVER_NAME}: configuration error: {exc}", file=sys.stderr)
        return 2
    except KeyboardInterrupt:
        pass
    return 0


def run() -> Any:
    sys.exit(main())
