"""``mcpforge-gen``: validate manifests and generate standalone MCP servers from the command line."""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from typing import Any

from . import __version__

EXIT_OK, EXIT_INVALID, EXIT_USAGE, EXIT_CONFLICT = 0, 1, 2, 3


def _print_json(data: Any) -> None:
    sys.stdout.write(json.dumps(data, indent=2, ensure_ascii=False) + "\n")


def _print_issues(validation: Any) -> None:
    for err in validation.schema_errors:
        print(f"  error   {err.path}: {err.message}", file=sys.stderr)
    for issue in validation.lint.issues:
        print(f"  {issue.severity:<7} {issue.path}: {issue.message} [{issue.code}]", file=sys.stderr)
        if issue.hint:
            print(f"          hint: {issue.hint}", file=sys.stderr)


def cmd_schema(args: argparse.Namespace) -> int:
    from .manifest import manifest_json_schema

    text = json.dumps(manifest_json_schema(), indent=2, ensure_ascii=False) + "\n"
    if args.output:
        Path(args.output).write_text(text, encoding="utf-8")
        print(f"Wrote {args.output}", file=sys.stderr)
    else:
        sys.stdout.write(text)
    return EXIT_OK


def cmd_validate(args: argparse.Namespace) -> int:
    from .codegen.pipeline import validate

    validation = validate(Path(args.manifest))
    if args.json:
        _print_json(validation.to_dict())
    else:
        _print_issues(validation)
        report = validation.lint.to_dict()
        if validation.valid:
            print(f"{args.manifest}: valid ({report['warnings']} warning(s))", file=sys.stderr)
        else:
            count = len(validation.schema_errors) or report["errors"]
            print(f"{args.manifest}: {count} error(s)", file=sys.stderr)
    return EXIT_OK if validation.valid else EXIT_INVALID


def cmd_generate(args: argparse.Namespace) -> int:
    from .codegen.pipeline import GenerationError, generate, validate
    from .codegen.sync import SyncConflictError, apply_sync, plan_sync
    from .targets import GenerateOptions

    validation = validate(Path(args.manifest))
    if not validation.valid or validation.manifest is None:
        if args.json:
            _print_json(validation.to_dict())
        else:
            _print_issues(validation)
            print("Nothing was generated.", file=sys.stderr)
        return EXIT_INVALID
    out = Path(args.output or validation.manifest.metadata.name).resolve()
    options = GenerateOptions(
        include_tests=not args.no_tests,
        include_deploy=not args.no_deploy,
        include_ci=not args.no_ci,
        install_dir=args.install_dir or (None if args.zip else str(out)),
        public_url=args.public_url,
    )
    try:
        result = generate(validation.manifest, options)
    except GenerationError as exc:
        _print_issues(exc.validation)
        return EXIT_INVALID
    summary = result.summary()

    if args.zip:
        Path(args.zip).write_bytes(result.files.to_zip(root=result.info.slug))
        if args.json:
            _print_json({"zip": args.zip, "summary": summary, "lint": result.lint.to_dict()})
        else:
            print(f"Wrote {args.zip} ({summary['fileCount']} files)", file=sys.stderr)
        return EXIT_OK

    plan = plan_sync(result.files, out)
    if args.dry_run:
        if args.json:
            _print_json({"plan": plan.to_dict(), "summary": summary})
        else:
            _print_plan(plan)
        return EXIT_CONFLICT if plan.conflicts else EXIT_OK
    try:
        apply_sync(result.files, plan, force=args.force)
    except SyncConflictError as exc:
        if args.json:
            _print_json({"plan": plan.to_dict(), "error": str(exc)})
        else:
            print(str(exc), file=sys.stderr)
        return EXIT_CONFLICT
    if args.json:
        _print_json({"plan": plan.to_dict(), "summary": summary, "lint": result.lint.to_dict()})
        return EXIT_OK
    for issue in result.lint.warnings:
        print(f"  warning {issue.path}: {issue.message}", file=sys.stderr)
    _print_plan(plan, forced=args.force)
    excluded = summary["excludedTools"]
    print(
        f"\n{result.info.display_name}: {summary['toolCount']} tool(s), {summary['resourceCount']} resource(s), "
        f"{summary['promptCount']} prompt(s) -> {out}",
        file=sys.stderr,
    )
    if excluded:
        names = ", ".join(f"{e['name']} ({e['reason']})" for e in excluded)
        print(f"Not generated: {names}", file=sys.stderr)
    print(f"Next: cd {out} and follow README.md (Quick start).", file=sys.stderr)
    return EXIT_OK


def _print_plan(plan: Any, *, forced: bool = False) -> None:
    for label, paths in (("create", plan.create), ("update", plan.update), ("delete", plan.delete)):
        for path in paths:
            print(f"  {label:<8}{path}", file=sys.stderr)
    for path in plan.keep:
        print(f"  keep    {path} (no longer generated, but edited by hand)", file=sys.stderr)
    for conflict in plan.conflicts:
        label = "overwrite (forced)" if forced else "CONFLICT"
        print(f"  {label} {conflict.message}", file=sys.stderr)
    print(
        f"{len(plan.create)} created, {len(plan.update)} updated, {len(plan.delete)} deleted, "
        f"{len(plan.unchanged)} unchanged, {len(plan.conflicts)} conflict(s)",
        file=sys.stderr,
    )


def cmd_templates(args: argparse.Namespace) -> int:
    from .templates_catalog import TemplateCatalog, TemplateNotFoundError

    catalog = TemplateCatalog.default()
    if args.action == "list":
        items = [t.summary() for t in catalog.all()]
        if args.json:
            _print_json(items)
        else:
            for t in items:
                print(f"{t['id']:<22} {t['difficulty']:<13} {t['name']} - {t['description']}")
        return EXIT_OK
    if not args.id:
        print("A template id is required.", file=sys.stderr)
        return EXIT_USAGE
    try:
        template = catalog.get(args.id)
    except TemplateNotFoundError as exc:
        print(str(exc), file=sys.stderr)
        return EXIT_USAGE
    if args.action == "show":
        if args.json:
            _print_json(template.detail())
        else:
            sys.stdout.write(template.manifest_text)
        return EXIT_OK
    target = Path(args.output or "manifest.yaml")
    if target.exists() and not args.force:
        print(f"{target} already exists (use --force to overwrite).", file=sys.stderr)
        return EXIT_CONFLICT
    text = template.manifest_text if not args.name else template.renamed(args.name)
    target.write_text(text, encoding="utf-8")
    print(f"Wrote {target}. Edit it, then run: mcpforge-gen generate {target}", file=sys.stderr)
    return EXIT_OK


def cmd_import_openapi(args: argparse.Namespace) -> int:
    from .importers.openapi import OpenApiImportError, import_openapi, load_spec_text

    try:
        text = load_spec_text(args.source, allow_private=args.allow_private_networks)
        preview = import_openapi(
            text,
            integration_key=args.integration,
            base_url=args.base_url,
            max_tools=args.max_tools,
        )
    except OpenApiImportError as exc:
        print(f"OpenAPI import failed: {exc}", file=sys.stderr)
        return EXIT_INVALID
    data = preview.to_dict()
    if args.format == "json":
        _print_json(data)
    else:
        import yaml

        fragment = {k: v for k, v in data.items() if k in ("integration", "tools", "resources")}
        if fragment.get("integration"):
            fragment["integrations"] = [fragment.pop("integration")]
        sys.stdout.write(yaml.safe_dump(fragment, sort_keys=False, allow_unicode=True))
    for warning in preview.warnings:
        print(f"  warning: {warning}", file=sys.stderr)
    return EXIT_OK


def cmd_draft(args: argparse.Namespace) -> int:
    import asyncio

    import yaml

    from .ai import ProviderError, SpecError, generate_spec

    source = args.description
    if source == "-":
        description = sys.stdin.read()
    elif source.startswith("@"):
        description = Path(source[1:]).read_text(encoding="utf-8")
    else:
        description = source
    existing = yaml.safe_load(Path(args.update).read_text(encoding="utf-8")) if args.update else None
    target = Path(args.output) if args.output else None
    if target and target.exists() and not args.force and target.resolve() != Path(args.update or "").resolve():
        print(f"{target} exists; pass --force to overwrite it.", file=sys.stderr)
        return EXIT_CONFLICT
    try:
        result = asyncio.run(
            generate_spec(
                description, language=args.language, provider=args.provider, model=args.model, existing=existing
            )
        )
    except (SpecError, ProviderError) as exc:
        print(f"Draft failed: {exc}", file=sys.stderr)
        return EXIT_INVALID
    if args.json:
        _print_json(result.to_dict())
        return EXIT_OK
    text = yaml.safe_dump(result.manifest, sort_keys=False, allow_unicode=True)
    if target:
        target.write_text(text, encoding="utf-8")
    else:
        sys.stdout.write(text)
    for step in result.steps:
        print(f"  {step['node']:<9} {step['status']:<9} {step['detail']}", file=sys.stderr)
    print(f"\n{result.rationale}", file=sys.stderr)
    for warning in result.warnings:
        print(f"  warning: {warning}", file=sys.stderr)
    if target:
        print(f"\nWrote {target}. Review it, then run: mcpforge-gen generate {target}", file=sys.stderr)
    return EXIT_OK


def cmd_serve(args: argparse.Namespace) -> int:
    import uvicorn

    uvicorn.run(
        "mcpforge_generator.service.app:create_app",
        factory=True,
        host=args.host,
        port=args.port,
        log_level=args.log_level,
        log_config=None,
        access_log=False,
        server_header=False,
        proxy_headers=False,
        limit_concurrency=args.limit_concurrency,
        timeout_graceful_shutdown=30,
    )
    return EXIT_OK


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="mcpforge-gen",
        description="Validate MCPForge manifests and generate standalone MCP servers.",
    )
    parser.add_argument("--version", action="version", version=f"%(prog)s {__version__}")
    sub = parser.add_subparsers(dest="command", required=True, metavar="COMMAND")

    p = sub.add_parser("schema", help="print the manifest JSON Schema")
    p.add_argument("-o", "--output", help="write to this file instead of stdout")
    p.set_defaults(func=cmd_schema)

    p = sub.add_parser("validate", help="validate and lint a manifest")
    p.add_argument("manifest", help="manifest file (YAML or JSON)")
    p.add_argument("--json", action="store_true", help="machine-readable output")
    p.set_defaults(func=cmd_validate)

    p = sub.add_parser("generate", help="generate (or regenerate) an MCP server project")
    p.add_argument("manifest", help="manifest file (YAML or JSON)")
    p.add_argument("-o", "--output", help="project directory (default: ./<metadata.name>)")
    p.add_argument("--zip", metavar="FILE", help="write a zip archive instead of a directory")
    p.add_argument("--dry-run", action="store_true", help="show what would change without writing")
    p.add_argument("--force", action="store_true", help="overwrite files edited since the last generation")
    p.add_argument("--no-tests", action="store_true", help="skip the generated test-suite")
    p.add_argument("--no-deploy", action="store_true", help="skip Docker, Compose and Kubernetes files")
    p.add_argument("--no-ci", action="store_true", help="skip the GitHub Actions workflow")
    p.add_argument("--install-dir", help="path used in stdio client configs (default: the output directory)")
    p.add_argument("--public-url", help="public MCP endpoint used in remote client configs")
    p.add_argument("--json", action="store_true", help="machine-readable output")
    p.set_defaults(func=cmd_generate)

    p = sub.add_parser("templates", help="list, show or start from a project template")
    p.add_argument("action", choices=["list", "show", "init"])
    p.add_argument("id", nargs="?", help="template id")
    p.add_argument("-o", "--output", help="init: manifest file to write (default: manifest.yaml)")
    p.add_argument("--name", help="init: project name (kebab-case) to use instead of the template's")
    p.add_argument("--force", action="store_true", help="init: overwrite an existing file")
    p.add_argument("--json", action="store_true", help="machine-readable output")
    p.set_defaults(func=cmd_templates)

    p = sub.add_parser("import-openapi", help="turn an OpenAPI 3.x document into integration and tool specs")
    p.add_argument("source", help="path or https URL of the OpenAPI document")
    p.add_argument("--integration", default="api", help="integration id to use (default: api)")
    p.add_argument("--base-url", help="override the server URL from the document")
    p.add_argument("--max-tools", type=int, default=50, help="maximum number of tools (default: 50)")
    p.add_argument("--format", choices=["yaml", "json"], default="yaml")
    p.add_argument("--allow-private-networks", action="store_true", help="allow fetching from private addresses")
    p.set_defaults(func=cmd_import_openapi)

    p = sub.add_parser("draft", help="draft a manifest from a plain-language description")
    p.add_argument("description", help="the description, @file to read it from a file, or - for stdin")
    p.add_argument("-o", "--output", help="manifest file to write (default: stdout)")
    p.add_argument("--update", metavar="MANIFEST", help="extend this existing manifest instead of starting fresh")
    p.add_argument("--language", choices=["python", "typescript"], default="python")
    p.add_argument("--provider", help="anthropic, openai, gemini or offline (default: first configured)")
    p.add_argument("--model", help="model name for the provider")
    p.add_argument("--force", action="store_true", help="overwrite an existing output file")
    p.add_argument("--json", action="store_true", help="print the full result (manifest, steps, lint) as JSON")
    p.set_defaults(func=cmd_draft)

    p = sub.add_parser("serve", help="run the generator HTTP service")
    p.add_argument("--host", default=os.environ.get("GENERATOR_HOST", "127.0.0.1"))
    p.add_argument("--port", type=int, default=int(os.environ.get("GENERATOR_PORT", "8091")))
    p.add_argument("--log-level", default=os.environ.get("LOG_LEVEL", "info").lower())
    p.add_argument("--limit-concurrency", type=int, default=128, help="reject connections beyond this many (503)")
    p.set_defaults(func=cmd_serve)
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return int(args.func(args))
    except FileNotFoundError as exc:
        print(f"File not found: {exc.filename}", file=sys.stderr)
        return EXIT_USAGE
    except KeyboardInterrupt:
        return 130


if __name__ == "__main__":
    raise SystemExit(main())
