"""Language-neutral files of a generated project.

Everything here depends only on the manifest and on a small ``LanguageProfile`` describing
how the target language installs, runs and tests the server: the environment template,
Docker Compose files with optional development services, Kubernetes manifests, client
configurations, README and generation metadata.
"""

from __future__ import annotations

import hashlib
import json
import re
import shlex
from dataclasses import dataclass, field
from typing import Any

import yaml

from ..codegen.files import FileSet
from ..codegen.render import render
from ..codegen.sync import METADATA_FILE
from ..manifest.env import EnvVarInfo, integration_prefix
from ..manifest.io import dump_manifest
from ..manifest.models import (
    FilesystemIntegration,
    MongoIntegration,
    RedisIntegration,
    SqlIntegration,
)
from .base import ProjectInfo, integration_kind

TEMPLATES = "targets/templates"
DEV_IMAGES = {
    "postgres": "postgres:18-alpine",
    "mysql": "mysql:8.4",
    "mongodb": "mongo:8.0",
    "redis": "redis:8-alpine",
}
_DEV_PORT_BASE = {"postgres": 15432, "mysql": 13306, "mongodb": 17017, "redis": 16379}
# Credentials of the throwaway containers in docker-compose.dev.yml only.
_DEV_PASSWORD = "dev-only-password"  # noqa: S105
_DEV_READONLY_PASSWORD = "dev-only-readonly-password"  # noqa: S105
_CONTAINER_HTTP_ENV = ("MCP_TRANSPORT", "MCP_HOST", "MCP_PORT")


@dataclass(frozen=True)
class StdioLaunch:
    command: str
    args: list[str]


@dataclass(frozen=True)
class LanguageProfile:
    """How a target language installs, runs and tests a generated project."""

    language: str
    label: str
    sdk: str
    requirements: list[str]
    install: str
    test: str
    lint: str
    run: str
    run_http: str | None
    check: str
    launch: StdioLaunch
    """Command a desktop client runs (from any working directory) to start the server over stdio."""
    inspector: str
    layout: list[tuple[str, str]]
    handlers_dir: str | None = None


# -- YAML ---------------------------------------------------------------------------------------


class _Dumper(yaml.SafeDumper):
    def increase_indent(self, flow: bool = False, indentless: bool = False) -> Any:
        return super().increase_indent(flow, False)


def _represent_str(dumper: yaml.SafeDumper, data: str) -> yaml.ScalarNode:
    if "\n" in data:
        return dumper.represent_scalar("tag:yaml.org,2002:str", data, style="|")
    return dumper.represent_scalar("tag:yaml.org,2002:str", data)


_Dumper.add_representer(str, _represent_str)


def to_yaml(data: Any) -> str:
    return yaml.dump(data, Dumper=_Dumper, sort_keys=False, default_flow_style=False, width=1000, allow_unicode=True)


def to_json(data: Any) -> str:
    return json.dumps(data, indent=2, ensure_ascii=False) + "\n"


_SERVICE_SUFFIXES = {
    "db": ("db", "database", "postgres", "postgresql", "mysql", "sql"),
    "mongo": ("mongo", "mongodb"),
    "redis": ("redis", "cache"),
}


def _service_name(integration_id: str, suffix: str) -> str:
    base = kebab(integration_id)
    aliases = _SERVICE_SUFFIXES[suffix]
    if base in aliases or base.endswith(tuple(f"-{a}" for a in aliases)):
        return base
    return f"{base}-{suffix}"


def kebab(value: str) -> str:
    return value.replace("_", "-").lower()


# -- development services ------------------------------------------------------------------------


@dataclass
class DevService:
    integration_id: str
    name: str
    definition: dict[str, Any]
    container_env: dict[str, str] = field(default_factory=dict)
    """Variables the server needs inside the Compose network to reach this service."""
    host_env: dict[str, str] = field(default_factory=dict)
    """Variables for a server running on the host (written to .env.example)."""
    files: dict[str, str] = field(default_factory=dict)
    seed: dict[str, Any] | None = None


@dataclass
class DevStack:
    services: list[DevService]
    file_roots: dict[str, str]
    """Filesystem integration id -> fixtures directory relative to the project root."""

    @property
    def host_env(self) -> dict[str, str]:
        env: dict[str, str] = {}
        for svc in self.services:
            env.update(svc.host_env)
        return env


def _sql_service(info: ProjectInfo, integ: SqlIntegration, port: int) -> DevService:
    p = integration_prefix(integ.id)
    name = _service_name(integ.id, "db")
    db = integ.id.lower()
    schema = integ.default_schema or ("public" if integ.type == "postgres" else db)
    seed = info.manifest.dev_fixtures.sql.get(integ.id, "").strip()
    user, password = ("app_readonly", _DEV_READONLY_PASSWORD) if integ.read_only else ("app", _DEV_PASSWORD)
    files: dict[str, str] = {}
    if seed:
        files[f"fixtures/{integ.id}/10-seed.sql"] = seed + "\n"
    if integ.type == "postgres":
        scheme, inner = "postgresql", 5432
        if integ.read_only:
            files[f"fixtures/{integ.id}/90-readonly-role.sql"] = (
                "-- Least-privilege role used by the MCP server (development only).\n"
                + (f"CREATE SCHEMA IF NOT EXISTS {schema};\n" if schema != "public" else "")
                + f"CREATE ROLE app_readonly LOGIN PASSWORD '{_DEV_READONLY_PASSWORD}';\n"
                f"GRANT CONNECT ON DATABASE {db} TO app_readonly;\n"
                f"GRANT USAGE ON SCHEMA {schema} TO app_readonly;\n"
                f"GRANT SELECT ON ALL TABLES IN SCHEMA {schema} TO app_readonly;\n"
                f"ALTER DEFAULT PRIVILEGES IN SCHEMA {schema} GRANT SELECT ON TABLES TO app_readonly;\n"
            )
        definition: dict[str, Any] = {
            "image": DEV_IMAGES["postgres"],
            "environment": {"POSTGRES_USER": "app", "POSTGRES_PASSWORD": _DEV_PASSWORD, "POSTGRES_DB": db},
            "healthcheck": {
                "test": ["CMD-SHELL", f"pg_isready -U app -d {db}"],
                "interval": "5s",
                "timeout": "3s",
                "retries": 20,
            },
        }
    else:
        scheme, inner = "mysql", 3306
        if integ.read_only:
            files[f"fixtures/{integ.id}/90-readonly-role.sql"] = (
                "-- Least-privilege user used by the MCP server (development only).\n"
                f"CREATE USER 'app_readonly'@'%' IDENTIFIED BY '{_DEV_READONLY_PASSWORD}';\n"
                f"GRANT SELECT ON `{db}`.* TO 'app_readonly'@'%';\n"
            )
        definition = {
            "image": DEV_IMAGES["mysql"],
            "environment": {
                "MYSQL_ROOT_PASSWORD": _DEV_PASSWORD,
                "MYSQL_DATABASE": db,
                "MYSQL_USER": "app",
                "MYSQL_PASSWORD": _DEV_PASSWORD,
            },
            "healthcheck": {
                "test": ["CMD-SHELL", "mysqladmin ping -h 127.0.0.1 -uroot -p$$MYSQL_ROOT_PASSWORD"],
                "interval": "5s",
                "timeout": "3s",
                "retries": 30,
            },
        }
    definition["ports"] = [f"127.0.0.1:{port}:{inner}"]
    if files:
        definition["volumes"] = [f"./fixtures/{integ.id}:/docker-entrypoint-initdb.d:ro"]
    return DevService(
        integ.id,
        name,
        definition,
        container_env={f"{p}_DSN": f"{scheme}://{user}:{password}@{name}:{inner}/{db}"},
        host_env={f"{p}_DSN": f"{scheme}://{user}:{password}@127.0.0.1:{port}/{db}"},
        files=files,
    )


def _mongo_service(info: ProjectInfo, integ: MongoIntegration, port: int) -> DevService:
    p = integration_prefix(integ.id)
    name = _service_name(integ.id, "mongo")
    collections = info.manifest.dev_fixtures.mongo.get(integ.id, {})
    indexes = info.manifest.dev_fixtures.mongo_indexes.get(integ.id, {})
    files: dict[str, str] = {}
    if collections or indexes:
        lines = [
            "// Development fixtures, loaded on first start of the container.",
            '// Extended JSON: {"$date": ...}, {"$oid": ...} and {"$numberDecimal": ...} become BSON values.',
            f"const target = db.getSiblingDB({json.dumps(integ.database)});",
        ]
        for coll, specs in indexes.items():
            for spec in specs:
                options: dict[str, Any] = {"unique": True} if spec.unique else {}
                if spec.weights:
                    options["weights"] = spec.weights
                args = json.dumps(spec.keys) + (f", {json.dumps(options)}" if options else "")
                lines.append(f"target.getCollection({json.dumps(coll)}).createIndex({args});")
        for coll, docs in collections.items():
            if docs:
                documents = json.dumps(docs, indent=2)
                lines.append(f"target.getCollection({json.dumps(coll)}).insertMany(EJSON.deserialize({documents}));")
        files[f"fixtures/{integ.id}/10-seed.js"] = "\n".join(lines) + "\n"
    definition: dict[str, Any] = {
        "image": DEV_IMAGES["mongodb"],
        "environment": {
            "MONGO_INITDB_ROOT_USERNAME": "root",
            "MONGO_INITDB_ROOT_PASSWORD": _DEV_PASSWORD,
            "MONGO_INITDB_DATABASE": integ.database,
        },
        "ports": [f"127.0.0.1:{port}:27017"],
        "healthcheck": {
            "test": ["CMD", "mongosh", "--quiet", "--eval", "db.adminCommand('ping').ok"],
            "interval": "5s",
            "timeout": "5s",
            "retries": 20,
        },
    }
    if files:
        definition["volumes"] = [f"./fixtures/{integ.id}:/docker-entrypoint-initdb.d:ro"]
    auth = f"root:{_DEV_PASSWORD}"
    return DevService(
        integ.id,
        name,
        definition,
        container_env={f"{p}_URI": f"mongodb://{auth}@{name}:27017/?authSource=admin"},
        host_env={f"{p}_URI": f"mongodb://{auth}@127.0.0.1:{port}/?authSource=admin"},
        files=files,
    )


def _redis_quote(value: str) -> str:
    escaped = value.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n")
    return f'"{escaped}"'


def _redis_service(info: ProjectInfo, integ: RedisIntegration, port: int) -> DevService:
    p = integration_prefix(integ.id)
    name = _service_name(integ.id, "redis")
    keys = info.manifest.dev_fixtures.redis.get(integ.id, {})
    files: dict[str, str] = {}
    seed = None
    if keys:
        lines = []
        for key, value in keys.items():
            full = _redis_quote(integ.key_prefix + key)
            if isinstance(value, dict):
                pairs = " ".join(f"{_redis_quote(str(k))} {_redis_quote(_scalar(v))}" for k, v in value.items())
                lines.append(f"HSET {full} {pairs}")
            elif isinstance(value, list):
                lines.append(f"RPUSH {full} " + " ".join(_redis_quote(_scalar(v)) for v in value))
            else:
                lines.append(f"SET {full} {_redis_quote(_scalar(value))}")
        files[f"fixtures/{integ.id}/seed.redis"] = "\n".join(lines) + "\n"
        seed = {
            "image": DEV_IMAGES["redis"],
            "command": ["sh", "-c", f"redis-cli -h {name} < /seed/seed.redis"],
            "volumes": [f"./fixtures/{integ.id}:/seed:ro"],
            "depends_on": {name: {"condition": "service_healthy"}},
            "restart": "no",
        }
    definition = {
        "image": DEV_IMAGES["redis"],
        "ports": [f"127.0.0.1:{port}:6379"],
        "healthcheck": {"test": ["CMD", "redis-cli", "ping"], "interval": "5s", "timeout": "3s", "retries": 20},
    }
    return DevService(
        integ.id,
        name,
        definition,
        container_env={f"{p}_URL": f"redis://{name}:6379/0"},
        host_env={f"{p}_URL": f"redis://127.0.0.1:{port}/0"},
        files=files,
        seed=seed,
    )


def _scalar(value: Any) -> str:
    return value if isinstance(value, str) else json.dumps(value)


def dev_stack(info: ProjectInfo) -> DevStack:
    services: list[DevService] = []
    used: dict[str, int] = {}
    file_roots: dict[str, str] = {}
    for integ in info.integrations:
        kind = integ.type
        if kind in _DEV_PORT_BASE:
            port = _DEV_PORT_BASE[kind] + used.get(kind, 0)
            used[kind] = used.get(kind, 0) + 1
            match integ:
                case SqlIntegration():
                    services.append(_sql_service(info, integ, port))
                case MongoIntegration():
                    services.append(_mongo_service(info, integ, port))
                case RedisIntegration():
                    services.append(_redis_service(info, integ, port))
        elif isinstance(integ, FilesystemIntegration):
            file_roots[integ.id] = f"fixtures/{integ.id}"
    return DevStack(services, file_roots)


# -- environment template ------------------------------------------------------------------------

_GROUPS = (
    ("server", "Server"),
    ("auth", "Authentication"),
    ("integration:", "Integrations"),
    ("telemetry", "MCPForge telemetry (optional; the server never depends on it)"),
    ("custom", "Application settings"),
)


def _dotenv_value(value: str) -> str:
    if value == "" or re.fullmatch(r"[A-Za-z0-9_./:@%+,=*?&-]+", value):
        return value
    return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'


def env_example(info: ProjectInfo, stack: DevStack) -> str:
    dev_values = stack.host_env
    for integ_id, root in stack.file_roots.items():
        dev_values[f"{integration_prefix(integ_id)}_ROOT"] = f"./{root}"
    lines = [
        f"# Environment for {info.display_name}.",
        "# Copy to .env and fill in the values; never commit .env. Variables already set in the",
        "# environment take precedence. Commented-out variables show their default.",
    ]
    if stack.services:
        lines.append("# Connection strings below point at the development services in docker-compose.dev.yml.")
    for prefix, title in _GROUPS:
        group = [v for v in info.env if v.source.startswith(prefix)]
        if not group:
            continue
        lines += ["", f"# --- {title} " + "-" * max(4, 76 - len(title))]
        for var in group:
            lines.extend(_env_entry(var, dev_values.get(var.name)))
    return "\n".join(lines) + "\n"


def _env_entry(var: EnvVarInfo, dev_value: str | None) -> list[str]:
    tags = [t for t, on in (("required", var.required), ("secret", var.secret)) if on]
    out = [f"# {var.description}" + (f" [{', '.join(tags)}]" if tags else "")]
    if dev_value is not None:
        out.append(f"{var.name}={_dotenv_value(dev_value)}")
    elif var.required:
        value = var.example if var.example and not var.secret else ""
        out.append(f"{var.name}={_dotenv_value(value)}")
    else:
        value = var.default if var.default is not None else (var.example or "")
        out.append(f"# {var.name}={_dotenv_value(value)}")
    return out


# -- Docker Compose ------------------------------------------------------------------------------


def compose_cpus(value: str) -> str:
    if value.endswith("m"):
        cpus = int(value[:-1]) / 1000
        return f"{cpus:g}"
    return value


def compose_memory(value: str) -> str:
    match = re.fullmatch(r"(\d+)([KMGT])i?", value)
    return f"{match.group(1)}{match.group(2)}" if match else value


def compose_file(info: ProjectInfo) -> str:
    res = info.manifest.deployment.resources
    env: dict[str, str] = {
        "MCP_TRANSPORT": info.http_transport or "streamable-http",
        "MCP_HOST": "0.0.0.0",  # noqa: S104 - inside the container; published on 127.0.0.1
        "MCP_PORT": str(info.container_port),
    }
    volumes: dict[str, Any] = {}
    mounts: list[str] = []
    for integ in info.integrations:
        if isinstance(integ, FilesystemIntegration):
            env[f"{integration_prefix(integ.id)}_ROOT"] = f"/data/{integ.id}"
            volumes[f"{kebab(integ.id)}-data"] = {}
            mounts.append(f"{kebab(integ.id)}-data:/data/{integ.id}")
    server: dict[str, Any] = {
        "build": ".",
        "image": info.image,
        "env_file": [{"path": ".env", "required": False}],
    }
    if env:
        server["environment"] = env
    server["ports"] = [f"127.0.0.1:{info.container_port}:{info.container_port}"]
    server.update(
        {
            "read_only": True,
            "tmpfs": ["/tmp"],  # noqa: S108 - private tmpfs for the read-only container
            "cap_drop": ["ALL"],
            "security_opt": ["no-new-privileges:true"],
            "deploy": {
                "resources": {
                    "limits": {"cpus": compose_cpus(res.cpu_limit), "memory": compose_memory(res.memory_limit)}
                }
            },
        }
    )
    if mounts:
        server["volumes"] = mounts
    server["restart"] = "unless-stopped"
    doc: dict[str, Any] = {"name": info.slug, "services": {"server": server}}
    if volumes:
        doc["volumes"] = volumes
    header = (
        f"# {info.display_name}: production-like container. Configure integrations in .env.\n"
        "#   docker compose up --build\n"
    )
    return header + to_yaml(doc)


def compose_dev_file(info: ProjectInfo, stack: DevStack) -> str | None:
    """Development services; for HTTP servers also an overlay pointing the server at them."""
    if not stack.services and not (info.has_http and stack.file_roots):
        return None
    services: dict[str, Any] = {}
    if info.has_http:
        server: dict[str, Any] = {}
        env: dict[str, str] = {}
        for svc in stack.services:
            env.update(svc.container_env)
        mounts = []
        for integ_id, root in stack.file_roots.items():
            env[f"{integration_prefix(integ_id)}_ROOT"] = f"/data/{integ_id}"
            mounts.append(f"./{root}:/data/{integ_id}")
        if env:
            server["environment"] = env
        if mounts:
            server["volumes"] = mounts
        if stack.services:
            server["depends_on"] = {svc.name: {"condition": "service_healthy"} for svc in stack.services}
        services["server"] = server
    for svc in stack.services:
        services[svc.name] = svc.definition
        if svc.seed:
            services[f"{svc.name}-seed"] = svc.seed
    names = " ".join(svc.name for svc in stack.services)
    lines = [
        "# Development services seeded with the manifest's dev fixtures. Credentials are for",
        "# local development only.",
    ]
    if info.has_http:
        lines += ["#   docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build"]
        if names:
            lines += [
                "# Only the services (run the server on the host with .env from .env.example):",
                f"#   docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d {names}",
            ]
        return "\n".join(lines) + "\n" + to_yaml({"services": services})
    lines += [f"#   docker compose -f docker-compose.dev.yml up -d {names}"]
    return "\n".join(lines) + "\n" + to_yaml({"name": info.slug, "services": services})


# -- Kubernetes ----------------------------------------------------------------------------------


def _labels(info: ProjectInfo) -> dict[str, str]:
    return {"app.kubernetes.io/name": info.slug, "app.kubernetes.io/component": "mcp-server"}


def _kustomize_image(ref: str) -> dict[str, str]:
    if "@" in ref:
        name, _, digest = ref.partition("@")
        return {"name": name, "digest": digest}
    name, _, tag = ref.rpartition(":")
    if not name or "/" in tag:
        return {"name": ref, "newTag": "latest"}
    return {"name": name, "newTag": tag}


def k8s_files(info: ProjectInfo) -> dict[str, str]:
    m = info.manifest
    dep = m.deployment
    k8s = dep.kubernetes
    ns = k8s.namespace
    labels = _labels(info)
    selector = {"app.kubernetes.io/name": info.slug}
    port = info.container_port
    fs = [i for i in info.integrations if isinstance(i, FilesystemIntegration)]
    files: dict[str, str] = {}

    config: dict[str, str] = {}
    skip = set(_CONTAINER_HTTP_ENV) | {f"{integration_prefix(i.id)}_ROOT" for i in fs}
    for var in info.config_env:
        if var.name not in skip and var.default not in (None, ""):
            config[var.name] = var.default
    config["LOG_FORMAT"] = "json"
    if not m.security.trusted_hosts:
        hosts = [
            f"{info.slug}:*",
            f"{info.slug}.{ns}:*",
            f"{info.slug}.{ns}.svc:*",
            f"{info.slug}.{ns}.svc.cluster.local:*",
            "localhost:*",
            "127.0.0.1:*",
        ]
        if k8s.ingress_host:
            hosts = [k8s.ingress_host, f"{k8s.ingress_host}:*", *hosts]
        config["MCP_TRUSTED_HOSTS"] = ",".join(hosts)
    files["base/configmap.yaml"] = to_yaml(
        {
            "apiVersion": "v1",
            "kind": "ConfigMap",
            "metadata": {"name": f"{info.slug}-config", "labels": labels},
            "data": dict(sorted(config.items())),
        }
    )

    env_from: list[dict[str, Any]] = [{"configMapRef": {"name": f"{info.slug}-config"}}]
    if info.secret_env:
        required = any(v.required for v in info.secret_env)
        env_from.append({"secretRef": {"name": f"{info.slug}-secrets", "optional": not required}})
    probe = {"httpGet": {"path": "/healthz", "port": "http"}}
    mounts: list[dict[str, Any]] = [{"name": "tmp", "mountPath": "/tmp"}]  # noqa: S108 - per-pod emptyDir
    volumes: list[dict[str, Any]] = [{"name": "tmp", "emptyDir": {"sizeLimit": "64Mi"}}]
    env = [
        {"name": "MCP_TRANSPORT", "value": info.http_transport or "streamable-http"},
        {"name": "MCP_HOST", "value": "0.0.0.0"},  # noqa: S104 - pod network; exposed through the Service
        {"name": "MCP_PORT", "value": str(port)},
    ]
    for integ in fs:
        vol = f"{kebab(integ.id)}-data"
        env.append({"name": f"{integration_prefix(integ.id)}_ROOT", "value": f"/data/{integ.id}"})
        mounts.append({"name": vol, "mountPath": f"/data/{integ.id}", "readOnly": integ.read_only})
        volumes.append({"name": vol, "persistentVolumeClaim": {"claimName": f"{info.slug}-{vol}"}})
        files[f"base/pvc-{kebab(integ.id)}.yaml"] = to_yaml(
            {
                "apiVersion": "v1",
                "kind": "PersistentVolumeClaim",
                "metadata": {"name": f"{info.slug}-{vol}", "labels": labels},
                "spec": {"accessModes": ["ReadWriteOnce"], "resources": {"requests": {"storage": "1Gi"}}},
            }
        )
    pod_meta: dict[str, Any] = {"labels": labels}
    if m.observability.metrics:
        pod_meta["annotations"] = {
            "prometheus.io/scrape": "true",
            "prometheus.io/port": str(port),
            "prometheus.io/path": "/metrics",
        }
    container = {
        "name": "server",
        "image": info.image,
        "imagePullPolicy": "IfNotPresent",
        "ports": [{"name": "http", "containerPort": port, "protocol": "TCP"}],
        "env": env,
        "envFrom": env_from,
        "resources": {
            "requests": {"cpu": dep.resources.cpu_request, "memory": dep.resources.memory_request},
            "limits": {"cpu": dep.resources.cpu_limit, "memory": dep.resources.memory_limit},
        },
        "securityContext": {
            "allowPrivilegeEscalation": False,
            "readOnlyRootFilesystem": True,
            "capabilities": {"drop": ["ALL"]},
        },
        "startupProbe": {**probe, "periodSeconds": 2, "failureThreshold": 30},
        "livenessProbe": {**probe, "periodSeconds": 20, "timeoutSeconds": 3, "failureThreshold": 3},
        "readinessProbe": {
            "httpGet": {"path": "/readyz", "port": "http"},
            "periodSeconds": 10,
            "timeoutSeconds": 5,
            "failureThreshold": 3,
        },
        "volumeMounts": mounts,
    }
    files["base/deployment.yaml"] = to_yaml(
        {
            "apiVersion": "apps/v1",
            "kind": "Deployment",
            "metadata": {"name": info.slug, "labels": labels},
            "spec": {
                "replicas": dep.replicas,
                "revisionHistoryLimit": 5,
                "selector": {"matchLabels": selector},
                "strategy": {"type": "RollingUpdate", "rollingUpdate": {"maxUnavailable": 0, "maxSurge": 1}},
                "template": {
                    "metadata": pod_meta,
                    "spec": {
                        "serviceAccountName": info.slug,
                        "automountServiceAccountToken": False,
                        "securityContext": {
                            "runAsNonRoot": True,
                            "runAsUser": 10001,
                            "runAsGroup": 10001,
                            "fsGroup": 10001,
                            "seccompProfile": {"type": "RuntimeDefault"},
                        },
                        "terminationGracePeriodSeconds": 30,
                        "containers": [container],
                        "volumes": volumes,
                    },
                },
            },
        }
    )
    files["base/service.yaml"] = to_yaml(
        {
            "apiVersion": "v1",
            "kind": "Service",
            "metadata": {"name": info.slug, "labels": labels},
            "spec": {
                "type": k8s.service_type,
                "selector": selector,
                "ports": [{"name": "http", "port": port, "targetPort": "http", "protocol": "TCP"}],
            },
        }
    )
    files["base/serviceaccount.yaml"] = to_yaml(
        {
            "apiVersion": "v1",
            "kind": "ServiceAccount",
            "metadata": {"name": info.slug, "labels": labels},
            "automountServiceAccountToken": False,
        }
    )
    files["base/networkpolicy.yaml"] = to_yaml(
        {
            "apiVersion": "networking.k8s.io/v1",
            "kind": "NetworkPolicy",
            "metadata": {"name": info.slug, "labels": labels},
            "spec": {
                "podSelector": {"matchLabels": selector},
                "policyTypes": ["Ingress"],
                "ingress": [{"ports": [{"port": port, "protocol": "TCP"}]}],
            },
        }
    )
    files["base/namespace.yaml"] = to_yaml({"apiVersion": "v1", "kind": "Namespace", "metadata": {"name": ns}})
    resources = [
        "namespace.yaml",
        "serviceaccount.yaml",
        "configmap.yaml",
        "deployment.yaml",
        "service.yaml",
        "networkpolicy.yaml",
        *[f"pvc-{kebab(i.id)}.yaml" for i in fs],
    ]
    if k8s.ingress_host:
        ingress: dict[str, Any] = {
            "apiVersion": "networking.k8s.io/v1",
            "kind": "Ingress",
            "metadata": {"name": info.slug, "labels": labels},
            "spec": {
                "rules": [
                    {
                        "host": k8s.ingress_host,
                        "http": {
                            "paths": [
                                {
                                    "path": "/",
                                    "pathType": "Prefix",
                                    "backend": {"service": {"name": info.slug, "port": {"name": "http"}}},
                                }
                            ]
                        },
                    }
                ]
            },
        }
        if k8s.ingress_tls_secret:
            ingress["spec"]["tls"] = [{"hosts": [k8s.ingress_host], "secretName": k8s.ingress_tls_secret}]
        files["base/ingress.yaml"] = to_yaml(ingress)
        resources.append("ingress.yaml")
    if info.secret_env:
        files["base/secret.example.yaml"] = (
            "# Example only: never commit real values. Create the Secret out of band, for example:\n"
            f"#   kubectl -n {ns} create secret generic {info.slug}-secrets --from-env-file=.env.production\n"
            "# This file is intentionally not listed in kustomization.yaml.\n"
            + to_yaml(
                {
                    "apiVersion": "v1",
                    "kind": "Secret",
                    "metadata": {"name": f"{info.slug}-secrets", "labels": labels},
                    "type": "Opaque",
                    "stringData": {v.name: "" for v in info.secret_env},
                }
            )
        )
    files["base/kustomization.yaml"] = to_yaml(
        {
            "apiVersion": "kustomize.config.k8s.io/v1beta1",
            "kind": "Kustomization",
            "namespace": ns,
            "resources": resources,
            "images": [_kustomize_image(info.image)],
        }
    )
    for env_name, overlay in dep.environments.items():
        patches: list[dict[str, Any]] = []
        if overlay.replicas is not None:
            patches.append(
                {
                    "target": {"kind": "Deployment", "name": info.slug},
                    "patch": to_yaml([{"op": "replace", "path": "/spec/replicas", "value": overlay.replicas}]),
                }
            )
        data = dict(overlay.env)
        if overlay.log_level:
            data["LOG_LEVEL"] = overlay.log_level
        if data:
            ops = [{"op": "add", "path": f"/data/{k}", "value": str(v)} for k, v in sorted(data.items())]
            patches.append({"target": {"kind": "ConfigMap", "name": f"{info.slug}-config"}, "patch": to_yaml(ops)})
        kustomization: dict[str, Any] = {
            "apiVersion": "kustomize.config.k8s.io/v1beta1",
            "kind": "Kustomization",
            "resources": ["../../base"],
        }
        if patches:
            kustomization["patches"] = patches
        files[f"overlays/{env_name}/kustomization.yaml"] = to_yaml(kustomization)
    return {f"deploy/k8s/{path}": content for path, content in files.items()}


# -- client configurations ------------------------------------------------------------------------


@dataclass(frozen=True)
class ClientFile:
    client: str
    """Display name, e.g. ``Cursor``."""
    client_id: str
    """Identifier used by the management API (cursor, claude-desktop, claude-code, vscode, windsurf, codex, generic)."""
    mode: str
    """``local`` (stdio subprocess) or ``remote`` (HTTP endpoint)."""
    path: str
    """Location inside the generated project."""
    target: str
    """Where the snippet goes on the user's machine."""
    format: str
    install: str
    content: str


def _toml_str(value: str) -> str:
    return json.dumps(value, ensure_ascii=False)


def _toml_array(values: list[str]) -> str:
    return "[" + ", ".join(_toml_str(v) for v in values) + "]"


def _local_clients(info: ProjectInfo, launch: StdioLaunch, name: str) -> list[ClientFile]:
    stdio = {"command": launch.command, "args": launch.args}
    typed = {"type": "stdio", **stdio}
    portable = to_json({"mcpServers": {name: typed}})
    codex = (
        f"[mcp_servers.{_toml_str(name)}]\ncommand = {_toml_str(launch.command)}\nargs = {_toml_array(launch.args)}\n"
    )
    return [
        ClientFile(
            "Cursor",
            "cursor",
            "local",
            "clients/cursor.local.json",
            ".cursor/mcp.json",
            "json",
            "Merge into .cursor/mcp.json (this project) or ~/.cursor/mcp.json (all projects).",
            to_json({"mcpServers": {name: typed}}),
        ),
        ClientFile(
            "Claude Code",
            "claude-code",
            "local",
            "clients/mcp.local.json",
            ".mcp.json",
            "json",
            "Merge into .mcp.json at the root of the workspace that uses the server.",
            portable,
        ),
        ClientFile(
            "VS Code (Copilot)",
            "vscode",
            "local",
            "clients/mcp.local.json",
            ".mcp.json",
            "json",
            "Merge into .mcp.json at the workspace root (or ~/.copilot/mcp-config.json).",
            portable,
        ),
        ClientFile(
            "Claude Desktop",
            "claude-desktop",
            "local",
            "clients/claude-desktop.local.json",
            "claude_desktop_config.json",
            "json",
            "Merge into claude_desktop_config.json (Settings > Developer > Edit Config) and restart Claude Desktop.",
            to_json({"mcpServers": {name: stdio}}),
        ),
        ClientFile(
            "Codex",
            "codex",
            "local",
            "clients/codex.local.toml",
            "~/.codex/config.toml",
            "toml",
            "Append to ~/.codex/config.toml (or .codex/config.toml in a trusted project).",
            codex,
        ),
        ClientFile(
            "Gemini CLI",
            "generic",
            "local",
            "clients/gemini.local.json",
            ".gemini/settings.json",
            "json",
            "Merge into .gemini/settings.json (project) or ~/.gemini/settings.json.",
            to_json({"mcpServers": {name: stdio}}),
        ),
        ClientFile(
            "Windsurf and other clients",
            "windsurf",
            "local",
            "clients/generic.local.json",
            "mcp_config.json",
            "json",
            "Merge into the client's mcpServers file (Windsurf: ~/.codeium/windsurf/mcp_config.json).",
            to_json({"mcpServers": {name: stdio}}),
        ),
    ]


def _remote_clients(info: ProjectInfo, url: str, name: str) -> list[ClientFile]:
    sse = info.http_transport == "sse"
    header = info.client_auth_header
    key = info.client_key_env
    export = f" Set {key} to an API key accepted by the server (MCP_API_KEYS)." if header else ""

    def with_headers(entry: dict[str, Any], fmt: str) -> dict[str, Any]:
        if header:
            entry["headers"] = {header[0]: header[1] + fmt.format(key)}
        return entry

    cursor = with_headers({"url": url}, "${{env:{}}}")
    portable = to_json({"mcpServers": {name: with_headers({"type": "sse" if sse else "http", "url": url}, "${{{}}}")}})
    gemini = with_headers({"url" if sse else "httpUrl": url}, "${{{}}}")
    bridge_args = ["-y", "mcp-remote@0.17", url]
    bridge: dict[str, Any] = {"command": "npx", "args": bridge_args}
    if header:
        bridge_args += ["--header", f"{header[0]}:${{AUTH_HEADER}}"]
        bridge["env"] = {"AUTH_HEADER": f"{header[1]}<paste the API key here>"}
    out = [
        ClientFile(
            "Cursor",
            "cursor",
            "remote",
            "clients/cursor.remote.json",
            ".cursor/mcp.json",
            "json",
            "Merge into .cursor/mcp.json or ~/.cursor/mcp.json." + export,
            to_json({"mcpServers": {name: cursor}}),
        ),
        ClientFile(
            "Claude Code",
            "claude-code",
            "remote",
            "clients/mcp.remote.json",
            ".mcp.json",
            "json",
            "Merge into .mcp.json at the workspace root." + export,
            portable,
        ),
        ClientFile(
            "VS Code (Copilot)",
            "vscode",
            "remote",
            "clients/mcp.remote.json",
            ".mcp.json",
            "json",
            "Merge into .mcp.json at the workspace root." + export,
            portable,
        ),
        ClientFile(
            "Claude Desktop",
            "claude-desktop",
            "remote",
            "clients/claude-desktop.remote.json",
            "claude_desktop_config.json",
            "json",
            "Merge into claude_desktop_config.json; the mcp-remote bridge needs Node.js."
            + (
                " Replace the placeholder with your key (the file stays on your machine)."
                if header
                else " Claude Desktop can also add the URL directly under Settings > Connectors."
            ),
            to_json({"mcpServers": {name: bridge}}),
        ),
        ClientFile(
            "Gemini CLI",
            "generic",
            "remote",
            "clients/gemini.remote.json",
            ".gemini/settings.json",
            "json",
            "Merge into .gemini/settings.json or ~/.gemini/settings.json." + export,
            to_json({"mcpServers": {name: gemini}}),
        ),
    ]
    if not sse:
        lines = [f"[mcp_servers.{_toml_str(name)}]", f"url = {_toml_str(url)}"]
        if header and header[0] == "Authorization":
            lines.append(f"bearer_token_env_var = {_toml_str(key)}")
        elif header:
            lines.append(f"env_http_headers = {{ {_toml_str(header[0])} = {_toml_str(key)} }}")
        out.insert(
            4,
            ClientFile(
                "Codex",
                "codex",
                "remote",
                "clients/codex.remote.toml",
                "~/.codex/config.toml",
                "toml",
                "Append to ~/.codex/config.toml." + export,
                "\n".join(lines) + "\n",
            ),
        )
    return out


def client_files(
    info: ProjectInfo,
    profile: LanguageProfile,
    *,
    name: str | None = None,
    url: str | None = None,
    launch: StdioLaunch | None = None,
) -> list[ClientFile]:
    name = name or info.slug
    out: list[ClientFile] = []
    if info.has_stdio:
        out += _local_clients(info, launch or profile.launch, name)
    if info.has_http:
        out += _remote_clients(info, url or info.remote_url, name)
    return out


def client_configs(
    info: ProjectInfo,
    profile: LanguageProfile,
    *,
    transport: str,
    name: str | None = None,
    url: str | None = None,
    launch: StdioLaunch | None = None,
) -> list[dict[str, Any]]:
    """Client configurations in the management API's ``ClientConfig`` shape for one transport."""
    mode = "local" if transport == "stdio" else "remote"
    name = name or info.slug
    configs: list[dict[str, Any]] = []
    for f in client_files(info, profile, name=name, url=url, launch=launch):
        if f.mode != mode:
            continue
        configs.append(
            {
                "client": f.client_id,
                "title": f.client,
                "format": f.format,
                "fileName": f.target,
                "content": f.content,
                "instructions": [f.install],
            }
        )
    header = info.client_auth_header
    quoted = shlex.quote(name)
    if mode == "local":
        cmd = " ".join(shlex.quote(a) for a in [(launch or profile.launch).command, *(launch or profile.launch).args])
        configs.append(
            {
                "client": "claude-code",
                "title": "Claude Code (command line)",
                "format": "shell",
                "content": f"claude mcp add --transport stdio {quoted} -- {cmd}\n",
                "instructions": ["Run in the project that should use the server."],
            }
        )
        configs.append(
            {
                "client": "codex",
                "title": "Codex (command line)",
                "format": "shell",
                "content": f"codex mcp add {quoted} -- {cmd}\n",
                "instructions": [],
            }
        )
    elif info.http_transport != "sse":
        target = url or info.remote_url
        flag = f' --header "{header[0]}: {header[1]}${info.client_key_env}"' if header else ""
        configs.append(
            {
                "client": "claude-code",
                "title": "Claude Code (command line)",
                "format": "shell",
                "content": f"claude mcp add --transport http {quoted} {shlex.quote(target)}{flag}\n",
                "instructions": [f"Export {info.client_key_env} first."] if header else [],
            }
        )
    return configs


# -- README and metadata ------------------------------------------------------------------------


def _first_sentence(text: str | None) -> str:
    text = " ".join((text or "").split())
    end = text.find(". ")
    return text if end == -1 else text[: end + 1]


def readme_context(
    info: ProjectInfo, profile: LanguageProfile, stack: DevStack, clients: list[ClientFile]
) -> dict[str, Any]:
    m = info.manifest
    tools = []
    for t in info.tools:
        handler = t.handler
        tools.append(
            {
                "name": t.name,
                "operation": t.operation,
                "summary": _first_sentence(t.description),
                "scopes": ", ".join(t.access.scopes) or ("public" if not t.access.required else "any caller"),
                "scaffold": handler.type == "code" and handler.status == "scaffold",
            }
        )
    integrations = [
        {
            "id": i.id,
            "name": i.name,
            "kind": integration_kind(i),
            "type": i.type,
            "read_only": getattr(i, "read_only", None),
            "env": [v.name for v in info.integration_env(i)],
        }
        for i in info.integrations
    ]
    return {
        "info": info,
        "profile": profile,
        "tools": tools,
        "excluded": info.excluded_tools,
        "resources": info.resources,
        "prompts": info.prompts,
        "integrations": integrations,
        "env": info.env,
        "stack": stack,
        "clients": clients,
        "has_compose_dev": bool(stack.services or stack.file_roots),
        "deploy": info.options.include_deploy,
        "k8s": info.options.include_deploy and info.has_http,
        "environments": list(m.deployment.environments),
        "rate_limit": m.security.rate_limit,
        "metrics": m.observability.metrics,
        "telemetry": m.observability.telemetry.enabled,
        "writes": [t.name for t in info.tools if t.operation != "read"],
        "code_handlers": [t.name for t in info.tools if t.handler.type == "code"]
        + [r.name for r in info.resources if r.handler.type == "code"],
    }


def metadata(info: ProjectInfo, profile: LanguageProfile, manifest_text: str, files: FileSet) -> str:
    m = info.manifest
    return to_json(
        {
            "generator": info.generator,
            "manifest": {
                "apiVersion": m.api_version,
                "name": info.slug,
                "version": info.version,
                "sha256": hashlib.sha256(manifest_text.encode()).hexdigest(),
            },
            "target": {"language": profile.language, "sdk": profile.sdk},
            "transports": info.transports,
            "auth": info.auth.type,
            "tools": [
                {
                    "name": t.name,
                    "operation": t.operation,
                    "status": "scaffold" if t.handler.type == "code" and t.handler.status == "scaffold" else "active",
                }
                for t in info.tools
            ],
            "excludedTools": [{"name": e.name, "reason": e.reason} for e in info.excluded_tools],
            "resources": [r.uri for r in info.resources],
            "prompts": [p.name for p in info.prompts],
            "integrations": [{"id": i.id, "type": i.type} for i in info.integrations],
            "scopes": info.scopes,
            "env": [{"name": v.name, "required": v.required, "secret": v.secret} for v in info.env],
            # Hashes of the generated files, so regeneration can detect hand edits and stale files.
            "files": {f.path: f.sha256 for f in files},
        }
    )


def add_common_files(files: FileSet, info: ProjectInfo, profile: LanguageProfile) -> None:
    manifest_text = dump_manifest(info.manifest, "yaml")
    stack = dev_stack(info)
    clients = client_files(info, profile)
    files.add("manifest.yaml", manifest_text)
    files.add(".env.example", env_example(info, stack))
    for client in clients:
        if client.path not in files:
            files.add(client.path, client.content)
    files.add("clients/README.md", render(TEMPLATES, "clients.md.j2", info=info, profile=profile, clients=clients))
    if info.options.include_deploy:
        if info.has_http:
            files.add("docker-compose.yml", compose_file(info))
            for path, content in k8s_files(info).items():
                files.add(path, content)
        dev = compose_dev_file(info, stack)
        if dev:
            files.add("docker-compose.dev.yml", dev)
            for svc in stack.services:
                for path, content in svc.files.items():
                    files.add(path, content)
    for integ_id, root in stack.file_roots.items():
        seeded = info.manifest.dev_fixtures.files.get(integ_id, {})
        for rel, content in seeded.items():
            files.add(f"{root}/{rel}", content)
        if not seeded:
            files.add(f"{root}/.gitkeep", "")
    files.add("README.md", render(TEMPLATES, "README.md.j2", **readme_context(info, profile, stack, clients)))
    files.add(METADATA_FILE, metadata(info, profile, manifest_text, files))
