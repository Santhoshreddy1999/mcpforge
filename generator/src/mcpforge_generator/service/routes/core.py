"""Validation, generation, environment variables, client configs, deployment bundles and templates."""

from __future__ import annotations

import functools
from typing import Any

from fastapi import APIRouter, Path, Request, Response

from ...codegen.deploy import IMAGE_REF, BundleError, deployment_bundle
from ...codegen.pipeline import GenerationError, GenerationResult, generate
from ...manifest import manifest_json_schema
from ...manifest.env import all_env
from ...targets import GenerateOptions, ProjectInfo, UnsupportedTargetError, get_target
from ...targets.common import client_configs
from ...templates_catalog import TemplateNotFoundError
from ..errors import ApiError
from ..jobs import run_sync
from ..manifests import as_dict, invalid_manifest, require_parsed, validation_for
from ..models import ClientConfigRequest, DeploymentBundleRequest, GenerateRequest, ManifestRequest

router = APIRouter(prefix="/v1")


@functools.cache
def _schema() -> dict[str, Any]:
    return manifest_json_schema()


def _unsupported(exc: UnsupportedTargetError) -> ApiError:
    return ApiError(422, "unsupported_target", str(exc), errors=[{"path": "runtime.language", "message": str(exc)}])


@router.get("/schema")
async def schema() -> dict[str, Any]:
    return _schema()


@router.post("/validate")
async def validate_manifest(body: ManifestRequest, request: Request) -> dict[str, Any]:
    validation = await run_sync(request, validation_for, body.manifest)
    return validation.to_dict()


def _options(body: GenerateRequest) -> GenerateOptions:
    opts = body.options
    if opts is None:
        return GenerateOptions()
    if opts.image_ref is not None and not IMAGE_REF.match(opts.image_ref):
        raise ApiError(
            400, "invalid_image_ref", "imageRef needs an explicit tag or digest (repo:tag or repo@sha256:...)."
        )
    return GenerateOptions(
        include_tests=opts.include_tests,
        include_deploy=opts.include_deploy,
        include_ci=opts.include_ci,
        install_dir=opts.install_dir,
        public_url=opts.public_url,
        image_ref=opts.image_ref,
    )


@router.post("/generate", response_model=None)
async def generate_project(body: GenerateRequest, request: Request) -> dict[str, Any] | Response:
    manifest, options = as_dict(body.manifest), _options(body)
    metrics = request.app.state.metrics
    runtime = manifest.get("runtime")
    language = runtime.get("language", "python") if isinstance(runtime, dict) else "python"
    language = language if language in ("python", "typescript", "java") else "other"
    try:
        result: GenerationResult = await run_sync(request, generate, manifest, options)
    except GenerationError as exc:
        metrics.generations.labels(language, "invalid").inc()
        raise invalid_manifest(exc.validation) from None
    except UnsupportedTargetError as exc:
        metrics.generations.labels(language, "unsupported").inc()
        raise _unsupported(exc) from None
    summary = result.summary()
    metrics.generations.labels(result.manifest.runtime.language, "ok").inc()
    metrics.generated_bytes.observe(summary["totalBytes"])
    if "application/zip" in request.headers.get("accept", ""):
        slug = result.info.slug
        data = await run_sync(request, result.files.to_zip, root=slug)
        return Response(
            data,
            media_type="application/zip",
            headers={
                "X-Manifest-Hash": result.manifest_hash,
                "X-Files-Digest": summary["digest"],
                "Content-Disposition": f'attachment; filename="{slug}.zip"',
            },
        )
    return await run_sync(request, result.to_dict)


@router.post("/env")
async def environment_variables(body: ManifestRequest, request: Request) -> dict[str, Any]:
    validation = await run_sync(request, require_parsed, body.manifest)
    return {"variables": [v.to_dict() for v in all_env(validation.manifest)]}


def _client_configs(body: ClientConfigRequest) -> list[dict[str, Any]]:
    manifest = require_parsed(body.manifest).manifest
    conn = body.connection
    info = ProjectInfo(manifest, GenerateOptions(install_dir=conn.project_dir, public_url=conn.url))
    enabled = info.has_stdio if conn.transport == "stdio" else info.has_http
    if not enabled:
        message = f"The manifest does not enable the {conn.transport} transport; add it to runtime.transports."
        raise ApiError(
            422, "transport_not_enabled", message, errors=[{"path": "runtime.transports", "message": message}]
        )
    try:
        profile = get_target(manifest.runtime.language).profile(info)
    except UnsupportedTargetError as exc:
        raise _unsupported(exc) from None
    return client_configs(info, profile, transport=conn.transport, name=conn.server_name, url=conn.url)


@router.post("/client-config")
async def client_config(body: ClientConfigRequest, request: Request) -> dict[str, Any]:
    return {"configs": await run_sync(request, _client_configs, body)}


@router.post("/deployment-bundle")
async def deployment(body: DeploymentBundleRequest, request: Request) -> dict[str, Any]:
    manifest = as_dict(body.manifest)
    try:
        bundle = await run_sync(
            request,
            deployment_bundle,
            manifest,
            target=body.target,
            image_ref=body.image_ref,
            replicas=body.replicas,
            namespace=body.namespace,
            environment=body.environment,
        )
    except BundleError as exc:
        raise ApiError(400, "invalid_bundle_request", str(exc)) from None
    except GenerationError as exc:
        raise invalid_manifest(exc.validation) from None
    except UnsupportedTargetError as exc:
        raise _unsupported(exc) from None
    return bundle.to_dict()


@router.get("/templates")
async def templates(request: Request) -> list[dict[str, Any]]:
    catalog = request.app.state.catalog
    return await run_sync(request, lambda: [t.summary() for t in catalog.all()])


@router.get("/templates/{template_id}")
async def template(request: Request, template_id: str = Path(max_length=64)) -> dict[str, Any]:
    catalog = request.app.state.catalog
    try:
        found = await run_sync(request, catalog.get, template_id)
    except TemplateNotFoundError as exc:
        raise ApiError(404, "template_not_found", str(exc)) from None
    return found.detail()
