"""``mcpforge-runtime``: run the sandbox supervisor HTTP service."""

from __future__ import annotations

import argparse
import os
import sys

EXIT_OK = 0


def cmd_serve(args: argparse.Namespace) -> int:
    import uvicorn

    uvicorn.run(
        "mcpforge_runtime.app:create_app",
        factory=True,
        host=args.host,
        port=args.port,
        log_level=args.log_level,
        log_config=None,
        access_log=False,
        server_header=False,
        proxy_headers=False,
        timeout_graceful_shutdown=30,
    )
    return EXIT_OK


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="mcpforge-runtime",
        description="Run the MCPForge runtime supervisor.",
    )
    sub = parser.add_subparsers(dest="command", required=True, metavar="COMMAND")
    p = sub.add_parser("serve", help="run the runtime HTTP service")
    p.add_argument("--host", default=os.environ.get("RUNTIME_HOST", "127.0.0.1"))
    p.add_argument("--port", type=int, default=int(os.environ.get("PORT", os.environ.get("RUNTIME_PORT", "8092"))))
    p.add_argument("--log-level", default=os.environ.get("LOG_LEVEL", "info").lower())
    p.set_defaults(func=cmd_serve)
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())