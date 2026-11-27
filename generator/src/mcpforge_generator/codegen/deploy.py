"""Deployment bundles: the subset of a generated project needed to run it on one target."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

from ..manifest.models import Manifest
from ..targets.base import GenerateOptions
from .files import FileSet
from .pipeline import GenerationError, generate, validate

DeployTarget = Literal["local", "docker", "docker-compose", "kubernetes"]
TARGETS: tuple[str, ...] = ("local", "docker", "docker-compose", "kubernetes")

IMAGE_REF = re.compile(
    r"^(?:[a-z0-9]+(?:[.-][a-z0-9]+)*(?::[0-9]{1,5})?/)?"
    r"[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*(?:/[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*)*"
    r"(?::[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}|@sha256:[a-f0-9]{64})$"
)
NAMESPACE = re.compile(r"^[a-z0-9]([-a-z0-9]{0,61}[a-z0-9])?$")


class BundleError(ValueError):
    pass


@dataclass
class DeploymentBundle:
    target: str
    image: str
    files: FileSet
    instructions: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {
            "target": self.target,
            "image": self.image,
            "files": [f.to_dict() for f in self.files],
            "instructions": self.instructions,
            "warnings": self.warnings,
        }


def _with_overrides(manifest: Manifest, replicas: int | None, namespace: str | None) -> Manifest:
    deployment = manifest.deployment
    if replicas is not None:
        if not 1 <= replicas <= 100:
            raise BundleError("replicas must be between 1 and 100.")
        deployment = deployment.model_copy(update={"replicas": replicas})
    if namespace is not None:
        if not NAMESPACE.match(namespace):
            raise BundleError("namespace must be a valid Kubernetes namespace name.")
        deployment = deployment.model_copy(
            update={"kubernetes": deployment.kubernetes.model_copy(update={"namespace": namespace})}
        )
    return manifest.model_copy(update={"deployment": deployment})


def deployment_bundle(
    source: Manifest | dict[str, Any] | str | Path,
    *,
    target: str,
    image_ref: str | None = None,
    replicas: int | None = None,
    namespace: str | None = None,
    environment: str | None = None,
) -> DeploymentBundle:
    if target not in TARGETS:
        raise BundleError(f"target must be one of: {', '.join(TARGETS)}.")
    if image_ref is not None and not IMAGE_REF.match(image_ref):
        raise BundleError(
            "imageRef needs an explicit tag or digest, for example ghcr.io/acme/server:1.2.0 or "
            "ghcr.io/acme/server@sha256:<digest>."
        )
    validation = validate(source)
    if not validation.valid or validation.manifest is None:
        raise GenerationError(validation)
    manifest = _with_overrides(validation.manifest, replicas, namespace)
    if target in ("docker-compose", "kubernetes") and not manifest.has_http:
        raise BundleError(
            f"The {target} target serves the MCP endpoint over the network; add the streamable-http "
            "transport to runtime.transports first (stdio servers are launched by the client)."
        )
    envs = list(manifest.deployment.environments)
    env_name = environment or ("production" if "production" in envs else (envs[0] if envs else "production"))
    if target == "kubernetes" and envs and env_name not in envs:
        raise BundleError(f"Unknown environment {env_name!r}; the manifest defines: {', '.join(envs)}.")

    result = generate(manifest, GenerateOptions(include_tests=False, include_ci=False, image_ref=image_ref))
    info = result.info
    image = info.image
    selected = FileSet()

    def take(*patterns: str) -> None:
        for f in result.files:
            if any(f.path == p or (p.endswith("/") and f.path.startswith(p)) for p in patterns):
                selected.add(f.path, f.content, executable=f.executable)

    slug, port, path = info.slug, info.http.port, info.mcp_path
    warnings: list[str] = []
    secrets = [v.name for v in info.secret_env]
    if target == "local":
        take(".env.example", "docker-compose.dev.yml", "dev/")
        steps = [
            "Install uv (https://docs.astral.sh/uv/) and unpack the generated project.",
            "cp .env.example .env  # then fill in the values",
            "uv sync",
            f"uv run {slug} --check --env-file .env",
            f"uv run {slug} --env-file .env  # stdio, for desktop clients",
        ]
        if info.has_http:
            steps.append(f"uv run {slug} --transport streamable-http --env-file .env  # http://127.0.0.1:{port}{path}")
        if "docker-compose.dev.yml" in selected:
            steps.insert(2, "docker compose -f docker-compose.dev.yml up -d  # local databases seeded with fixtures")
    elif target == "docker":
        take("Dockerfile", ".dockerignore", ".env.example")
        steps = [
            f"docker build -t {image} .",
            "cp .env.example .env  # fill in values; never bake secrets into the image",
        ]
        if info.has_http:
            steps.append(
                f"docker run --rm -p 127.0.0.1:{port}:{port} --env-file .env --read-only --tmpfs /tmp "
                f"--cap-drop ALL --security-opt no-new-privileges {image}"
            )
        else:
            steps.append(f"docker run --rm -i --env-file .env {image}  # stdio: launch it from your MCP client")
        if image_ref:
            steps.insert(1, f"docker push {image}")
    elif target == "docker-compose":
        take("Dockerfile", ".dockerignore", ".env.example", "docker-compose.yml", "docker-compose.dev.yml", "dev/")
        steps = [
            "cp .env.example .env  # fill in values",
            "docker compose up --build -d",
            f"curl -fsS http://127.0.0.1:{port}/healthz",
            "docker compose logs -f",
        ]
        if "docker-compose.dev.yml" in selected:
            steps.insert(
                1,
                "docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build -d  "
                "# optional: with local databases",
            )
    else:
        take("Dockerfile", ".dockerignore", ".env.example", "deploy/k8s/")
        ns = manifest.deployment.kubernetes.namespace
        steps = [
            f"# {image} is pinned by digest: build and push it from CI before applying."
            if "@" in image
            else f"docker build -t {image} . && docker push {image}",
            f"kubectl create namespace {ns} --dry-run=client -o yaml | kubectl apply -f -",
        ]
        if secrets:
            steps.append(
                f"kubectl -n {ns} create secret generic {slug}-secrets --from-env-file=.env.{env_name}  "
                f"# keys: {', '.join(secrets)}"
            )
        steps += [
            f"kubectl apply -k deploy/k8s/overlays/{env_name}",
            f"kubectl -n {ns} rollout status deployment/{slug}",
            f"kubectl -n {ns} port-forward svc/{slug} {port}:{port}  # then open http://127.0.0.1:{port}{path}",
        ]
        if not image_ref and not manifest.deployment.image_repository:
            warnings.append(
                "No image repository is configured; the manifests reference a local image name. "
                "Push the image to a registry your cluster can pull from and pass imageRef."
            )
    if info.auth.type == "none" and info.has_http and target != "local":
        warnings.append("Authentication is disabled; anyone who can reach the endpoint can call every tool.")
    excluded = [e.name for e in info.excluded_tools]
    if excluded:
        warnings.append(f"Not deployed until approved or enabled: {', '.join(excluded)}.")
    return DeploymentBundle(target, image, selected, steps, warnings)
