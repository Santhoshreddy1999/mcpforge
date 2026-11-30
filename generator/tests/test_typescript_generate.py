"""TypeScript generation target: completeness, structure and safety properties."""

from __future__ import annotations

import json
from typing import Any

import pytest
import yaml

from mcpforge_generator.codegen.pipeline import generate
from mcpforge_generator.targets import GenerateOptions


@pytest.fixture(scope="module")
def ts_source(bike_source: dict[str, Any]) -> dict[str, Any]:
    source = dict(bike_source)
    source["runtime"] = {**source.get("runtime", {}), "language": "typescript"}
    return source


@pytest.fixture(scope="module")
def ts_project(ts_source: dict[str, Any]) -> dict[str, str]:
    return {f.path: f.content for f in generate(ts_source).files}


def test_package_json_is_valid(ts_project: dict[str, str]) -> None:
    raw = ts_project["package.json"]
    pkg = json.loads(raw)
    assert pkg["name"]
    assert pkg["version"]
    assert "scripts" in pkg
    assert "build" in pkg["scripts"]
    assert "test" in pkg["scripts"]
    assert "dependencies" in pkg
    assert "@modelcontextprotocol/sdk" in pkg["dependencies"]
    assert "zod" in pkg["dependencies"]
    assert "express" in pkg["dependencies"]
    assert "devDependencies" in pkg
    assert "typescript" in pkg["devDependencies"]
    assert "vitest" in pkg["devDependencies"]


def test_tsconfig_is_valid(ts_project: dict[str, str]) -> None:
    tsconfig = json.loads(ts_project["tsconfig.json"])
    assert tsconfig["compilerOptions"]["target"]
    assert tsconfig["compilerOptions"]["module"]
    assert tsconfig["compilerOptions"]["outDir"] == "dist"
    assert tsconfig["compilerOptions"]["rootDir"] == "src"


def test_src_structure(ts_project: dict[str, str]) -> None:
    ts_files = [p for p in ts_project if p.endswith(".ts")]
    assert len(ts_files) > 10
    assert "src/server.ts" in ts_project
    assert "src/config.ts" in ts_project
    assert "src/jsonutil.ts" in ts_project
    assert "src/settings.ts" in ts_project
    assert "src/logs.ts" in ts_project
    assert "src/auth.ts" in ts_project
    assert "src/policy.ts" in ts_project
    assert "src/prompts.ts" in ts_project
    assert "src/tools/index.ts" in ts_project
    assert "src/resources/index.ts" in ts_project
    assert "src/adapters/index.ts" in ts_project
    assert "src/adapters/base.ts" in ts_project
    assert "src/adapters/registry.ts" in ts_project


def test_tool_modules_generated(ts_project: dict[str, str]) -> None:
    tool_files = [p for p in ts_project if p.startswith("src/tools/") and p != "src/tools/index.ts"]
    assert len(tool_files) >= 1
    for path in tool_files:
        content = ts_project[path]
        assert "export function register" in content
        assert "POLICY" in content


def test_config_has_expected_exports(ts_project: dict[str, str]) -> None:
    config = ts_project["src/config.ts"]
    assert "export const SERVER_NAME" in config
    assert "export const VERSION" in config
    assert "export const TRANSPORTS" in config
    assert "export const HTTP_PORT" in config
    assert "export const SECURITY" in config


def test_adapters_init_references_all_integrations(ts_project: dict[str, str]) -> None:
    adapters = ts_project["src/adapters/index.ts"]
    assert "Registry" in adapters
    assert "registry" in adapters


def test_vitest_config_exists(ts_project: dict[str, str]) -> None:
    assert "vitest.config.ts" in ts_project
    content = ts_project["vitest.config.ts"]
    assert "defineConfig" in content


def test_vitest_test_files_exist(ts_project: dict[str, str]) -> None:
    test_files = [p for p in ts_project if p.startswith("tests/") and p.endswith(".test.ts")]
    assert len(test_files) >= 1


def test_dockerfile_exists_and_is_secure(ts_project: dict[str, str]) -> None:
    dockerfile = ts_project["Dockerfile"]
    assert "USER " in dockerfile
    assert ".env" in ts_project[".dockerignore"]
    assert ".env" in ts_project[".gitignore"]


def test_structured_files_parse(ts_project: dict[str, str]) -> None:
    for path, content in ts_project.items():
        if path.endswith(".json") and not path.startswith("clients/"):
            json.loads(content)
        elif path.endswith((".yaml", ".yml")):
            list(yaml.safe_load_all(content))


def test_no_secrets_baked_in(ts_project: dict[str, str]) -> None:
    env_example = ts_project[".env.example"]
    assert "BIKES_DB_DSN=" in env_example
    dockerfile = ts_project["Dockerfile"]
    assert "BIKES_DB_DSN" not in dockerfile


def test_kubernetes_assets(ts_project: dict[str, str]) -> None:
    deployment = yaml.safe_load(ts_project["deploy/k8s/base/deployment.yaml"])
    pod = deployment["spec"]["template"]["spec"]
    container = pod["containers"][0]
    assert container["securityContext"]["readOnlyRootFilesystem"] is True
    assert container["securityContext"]["allowPrivilegeEscalation"] is False
    assert container["resources"]["limits"]
    assert container["readinessProbe"] and container["livenessProbe"]
    assert "deploy/k8s/base/networkpolicy.yaml" in ts_project


def test_client_configs_generated(ts_project: dict[str, str]) -> None:
    client_files = [p for p in ts_project if p.startswith("clients/")]
    assert len(client_files) >= 2
    assert "clients/README.md" in ts_project


def test_readme_mentions_typescript(ts_project: dict[str, str]) -> None:
    readme = ts_project["README.md"]
    assert "TypeScript" in readme
    assert "npm" in readme


def test_manifest_yaml_included(ts_project: dict[str, str]) -> None:
    assert "manifest.yaml" in ts_project


def test_mcpforge_json_metadata(ts_project: dict[str, str]) -> None:
    metadata = json.loads(ts_project["mcpforge.json"])
    assert metadata["target"]["language"] == "typescript"
    assert "@modelcontextprotocol/sdk" in metadata["target"]["sdk"]


def test_options_shape_the_output(ts_source: dict[str, Any]) -> None:
    files = generate(ts_source, GenerateOptions(include_tests=False, include_deploy=False, include_ci=False)).files
    paths = {f.path for f in files}
    assert not any(p.startswith(("tests/", "deploy/", ".github/")) for p in paths)
    assert "src/server.ts" in paths


def test_sql_adapter_included_for_sql_integrations(ts_project: dict[str, str]) -> None:
    assert "src/adapters/sql.ts" in ts_project
    sql = ts_project["src/adapters/sql.ts"]
    assert "compileStatement" in sql


def test_available_targets_includes_typescript() -> None:
    from mcpforge_generator.targets import available_targets
    assert "typescript" in available_targets()
