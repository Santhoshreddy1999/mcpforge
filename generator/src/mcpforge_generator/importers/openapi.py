"""OpenAPI 3.x import: one REST integration plus one tool per operation.

Write and delete operations are imported with ``approval.status: pending``; they stay out of the
generated server until someone approves them.
"""

from __future__ import annotations

import ipaddress
import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from urllib.parse import urljoin, urlsplit

import yaml
from pydantic import ValidationError

from ..manifest.models import IDENTIFIER_PATTERN, RestIntegration, ToolSpec
from ..netguard import MAX_DOCUMENT_BYTES, EgressDeniedError, FetchError, fetch_text, private_networks_allowed
from .schema_subset import SchemaConverter, _clean_text, property_namer, snake_case

MAX_OPERATIONS = 2000
_METHODS = ("get", "post", "put", "patch", "delete")
_SKIP_HEADERS = {"authorization", "accept", "content-type", "content-length", "user-agent", "host", "cookie"}


class OpenApiImportError(Exception):
    pass


@dataclass
class ImportPreview:
    integration: dict[str, Any] | None
    tools: list[dict[str, Any]] = field(default_factory=list)
    resources: list[dict[str, Any]] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    info: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return {
            "integration": self.integration,
            "tools": self.tools,
            "resources": self.resources,
            "warnings": self.warnings,
            "info": self.info,
        }


def load_spec_text(source: str, *, allow_private: bool = False) -> str:
    if source.startswith(("http://", "https://")):
        try:
            return fetch_text(source, allow_private=private_networks_allowed(allow_private)).text
        except (EgressDeniedError, FetchError) as exc:
            raise OpenApiImportError(str(exc)) from None
    path = Path(source)
    if path.stat().st_size > MAX_DOCUMENT_BYTES:
        raise OpenApiImportError("Document is larger than 5 MiB.")
    return path.read_text(encoding="utf-8")


def parse_spec(text: str) -> dict[str, Any]:
    if len(text.encode("utf-8", errors="ignore")) > MAX_DOCUMENT_BYTES:
        raise OpenApiImportError("Document is larger than 5 MiB.")
    stripped = text.strip()
    if not stripped:
        raise OpenApiImportError("Document is empty.")
    try:
        doc = json.loads(stripped) if stripped.startswith("{") else yaml.safe_load(stripped)
    except (json.JSONDecodeError, yaml.YAMLError) as exc:
        raise OpenApiImportError(f"Document is not valid JSON or YAML: {exc}") from None
    if not isinstance(doc, dict):
        raise OpenApiImportError("Document must be an object.")
    if "swagger" in doc:
        raise OpenApiImportError(
            "Swagger 2.0 documents are not supported. Convert it to OpenAPI 3 first "
            "(for example with swagger2openapi or the Swagger Editor)."
        )
    version = str(doc.get("openapi", ""))
    if not re.match(r"^3\.[0-9]+", version):
        raise OpenApiImportError("Not an OpenAPI 3.x document (missing 'openapi: 3.x').")
    if not isinstance(doc.get("paths"), dict):
        raise OpenApiImportError("Document has no paths.")
    return doc


def import_openapi(
    source: str | dict[str, Any],
    *,
    integration_key: str = "api",
    base_url: str | None = None,
    max_tools: int = 50,
    source_url: str | None = None,
    reserved_tool_names: set[str] | None = None,
) -> ImportPreview:
    doc = source if isinstance(source, dict) else parse_spec(source)
    if not re.fullmatch(IDENTIFIER_PATTERN, integration_key):
        raise OpenApiImportError("integrationKey must be snake_case (lowercase letters, digits, underscores).")
    max_tools = max(1, min(int(max_tools), 500))
    conv = SchemaConverter(doc, openapi_30=str(doc.get("openapi", "")).startswith("3.0"))
    warnings: list[str] = []
    info = doc.get("info") if isinstance(doc.get("info"), dict) else {}
    title = str(info.get("title") or "Imported API")[:120]

    resolved_base = _base_url(doc, base_url, source_url)
    integration = _integration(doc, conv, integration_key, title, info, resolved_base, source_url, warnings)
    auth_headers = {h.lower() for h in _auth_header_names(doc)}

    operations = [
        (path, method, op, item)
        for path, item in doc["paths"].items()
        if isinstance(item, dict)
        for method, op in item.items()
        if method in _METHODS and isinstance(op, dict)
    ]
    if len(operations) > MAX_OPERATIONS:
        raise OpenApiImportError(f"Document has {len(operations)} operations; the limit is {MAX_OPERATIONS}.")

    tools: list[dict[str, Any]] = []
    used = set(reserved_tool_names or ())
    skipped = truncated = 0
    for path, method, op, item in operations:
        label = f"{method.upper()} {path}"
        if op.get("deprecated"):
            warnings.append(f"{label} is deprecated and was skipped.")
            skipped += 1
            continue
        if len(tools) >= max_tools:
            truncated += 1
            continue
        try:
            tool = _operation_tool(conv, path, method, op, item, integration_key, used, auth_headers, warnings)
        except _Skip as exc:
            warnings.append(f"{label} was skipped: {exc}")
            skipped += 1
            continue
        try:
            ToolSpec.model_validate(tool)
        except ValidationError as exc:
            first = exc.errors()[0]
            warnings.append(f"{label} was skipped: {'.'.join(map(str, first['loc']))}: {first['msg']}")
            skipped += 1
            continue
        used.add(tool["name"])
        tools.append(tool)
    if truncated:
        warnings.append(f"{truncated} more operations were not imported because maxTools is {max_tools}.")
    warnings.extend(conv.warnings)
    return ImportPreview(
        integration=integration,
        tools=tools,
        warnings=warnings,
        info={
            "title": title,
            "version": info.get("version"),
            "openapi": doc.get("openapi"),
            "operations": len(operations),
            "imported": len(tools),
            "skipped": skipped,
            "truncated": truncated,
            "pendingApproval": sum(1 for t in tools if t["approval"]["status"] == "pending"),
        },
    )


class _Skip(Exception):
    pass


def _base_url(doc: dict[str, Any], override: str | None, source_url: str | None) -> str:
    if override:
        url = override
    else:
        servers = doc.get("servers") if isinstance(doc.get("servers"), list) else []
        server = servers[0] if servers and isinstance(servers[0], dict) else {}
        url = str(server.get("url") or "")
        for name, var in (server.get("variables") or {}).items():
            if isinstance(var, dict) and "default" in var:
                url = url.replace("{" + name + "}", str(var["default"]))
        if url and not urlsplit(url).scheme and source_url:
            url = urljoin(source_url, url)
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        raise OpenApiImportError("The document has no absolute server URL; provide baseUrl.")
    if "{" in url:
        raise OpenApiImportError(f"Server URL {url!r} has unresolved variables; provide baseUrl.")
    return url.rstrip("/")


def _looks_private(url: str) -> bool:
    host = (urlsplit(url).hostname or "").lower()
    if host in ("localhost",) or host.endswith((".local", ".internal", ".svc", ".cluster.local", ".lan")):
        return True
    try:
        return not ipaddress.ip_address(host).is_global
    except ValueError:
        return "." not in host


def _security_schemes(doc: dict[str, Any]) -> dict[str, dict[str, Any]]:
    schemes = (doc.get("components") or {}).get("securitySchemes") or {}
    return {k: v for k, v in schemes.items() if isinstance(v, dict)}


def _auth_header_names(doc: dict[str, Any]) -> list[str]:
    return [
        s.get("name", "")
        for s in _security_schemes(doc).values()
        if s.get("type") == "apiKey" and s.get("in") == "header"
    ]


def _integration(
    doc: dict[str, Any],
    conv: SchemaConverter,
    key: str,
    title: str,
    info: dict[str, Any],
    base: str,
    source_url: str | None,
    warnings: list[str],
) -> dict[str, Any]:
    schemes = _security_schemes(doc)
    preferred: list[str] = []
    for requirement in doc.get("security") or []:
        if isinstance(requirement, dict):
            preferred += [n for n in requirement if n in schemes]
    order = preferred + [n for n in schemes if n not in preferred]
    auth: dict[str, Any] = {"type": "none"}
    for name in order:
        scheme = schemes[name]
        kind = scheme.get("type")
        if kind == "http" and str(scheme.get("scheme", "")).lower() == "bearer":
            auth = {"type": "bearer"}
        elif kind == "http" and str(scheme.get("scheme", "")).lower() == "basic":
            auth = {"type": "basic"}
        elif kind == "apiKey" and scheme.get("in") == "header":
            auth = {"type": "api_key_header", "headerName": str(scheme.get("name") or "X-API-Key")[:100]}
        elif kind == "apiKey" and scheme.get("in") == "query":
            auth = {"type": "api_key_query", "queryParam": str(scheme.get("name") or "api_key")[:100]}
        elif kind == "oauth2":
            flows = scheme.get("flows") or {}
            cc = flows.get("clientCredentials")
            if isinstance(cc, dict) and cc.get("tokenUrl"):
                auth = {
                    "type": "oauth2_client_credentials",
                    "tokenUrl": urljoin(base + "/", str(cc["tokenUrl"])),
                    "scopes": sorted((cc.get("scopes") or {}).keys()),
                }
            else:
                auth = {"type": "bearer"}
                warnings.append(
                    f"Security scheme {name!r} uses an interactive OAuth flow; the server will send a "
                    "pre-issued bearer token from the environment instead."
                )
        elif kind == "openIdConnect":
            auth = {"type": "bearer"}
            warnings.append(
                f"Security scheme {name!r} (OpenID Connect) is mapped to a bearer token from the environment."
            )
        else:
            warnings.append(f"Security scheme {name!r} ({kind}) is not supported and was ignored.")
            continue
        break
    integration: dict[str, Any] = {
        "id": key,
        "type": "rest",
        "preset": "openapi",
        "name": title,
        "baseUrl": base,
        "auth": auth,
        "openapi": {
            k: v
            for k, v in {
                "title": title,
                "version": str(info.get("version") or "") or None,
                "sourceUrl": source_url,
            }.items()
            if v
        },
    }
    description = info.get("description")
    if isinstance(description, str) and description.strip():
        integration["description"] = _clean_text(description, 2000)
    if _looks_private(base):
        warnings.append(
            f"Base URL {base} points at a private network. Generated servers refuse private "
            "destinations unless you enable allowPrivateNetwork on the integration."
        )
    try:
        RestIntegration.model_validate(integration)
    except ValidationError as exc:
        first = exc.errors()[0]
        raise OpenApiImportError(f"Invalid integration: {'.'.join(map(str, first['loc']))}: {first['msg']}") from None
    return integration


def _parameters(conv: SchemaConverter, item: dict[str, Any], op: dict[str, Any]) -> list[dict[str, Any]]:
    merged: dict[tuple[str, str], dict[str, Any]] = {}
    for source in (item.get("parameters") or [], op.get("parameters") or []):
        for raw in source:
            param, _ = conv.resolve(raw)
            if isinstance(param, dict) and "name" in param and "in" in param:
                merged[(str(param["in"]), str(param["name"]))] = param
    return list(merged.values())


def _json_media(content: dict[str, Any]) -> tuple[str | None, dict[str, Any] | None]:
    for mime, media in content.items():
        base = mime.split(";")[0].strip().lower()
        if base == "application/json" or base.endswith("+json"):
            return "json", media if isinstance(media, dict) else {}
    for mime, media in content.items():
        if mime.split(";")[0].strip().lower() == "application/x-www-form-urlencoded":
            return "form", media if isinstance(media, dict) else {}
    return None, None


def _tool_name(op: dict[str, Any], method: str, path: str, used: set[str]) -> str:
    if isinstance(op.get("operationId"), str) and op["operationId"].strip():
        base = snake_case(op["operationId"])
    else:
        parts = []
        for segment in path.strip("/").split("/"):
            if segment.startswith("{") and segment.endswith("}"):
                parts.append("by_" + snake_case(segment[1:-1]))
            elif segment:
                parts.append(snake_case(segment))
        base = snake_case("_".join([method, *parts]) or method)
    name, i = base, 2
    while name in used:
        suffix = f"_{i}"
        name = base[: 64 - len(suffix)] + suffix
        i += 1
    return name


_STRUCTURAL = ("type", "title", "description", "properties", "items")


def _lenient_output(node: dict[str, Any]) -> dict[str, Any]:
    """Keep only the shape of a response schema.

    Generated servers validate upstream responses against the output schema, and real APIs
    routinely drift from their documents (missing "required" fields, values outside an enum).
    """
    out = {k: v for k, v in node.items() if k in _STRUCTURAL}
    if isinstance(out.get("properties"), dict):
        out["properties"] = {k: _lenient_output(v) for k, v in out["properties"].items()}
    elif out.get("type") == "object":
        out["additionalProperties"] = True
    if isinstance(out.get("items"), dict):
        out["items"] = _lenient_output(out["items"])
    return out


def _operation_tool(
    conv: SchemaConverter,
    path: str,
    method: str,
    op: dict[str, Any],
    item: dict[str, Any],
    integration_id: str,
    used: set[str],
    auth_headers: set[str],
    warnings: list[str],
) -> dict[str, Any]:
    names = property_namer()
    properties: dict[str, Any] = {}
    required: list[str] = []
    path_template, query, headers = path, {}, {}
    label = f"{method.upper()} {path}"

    for param in _parameters(conv, item, op):
        loc, raw = str(param["in"]), str(param["name"])
        if loc == "cookie":
            if param.get("required"):
                raise _Skip(f"required cookie parameter {raw!r} is not supported")
            warnings.append(f"{label}: cookie parameter {raw!r} was ignored.")
            continue
        if loc == "header" and (raw.lower() in _SKIP_HEADERS or raw.lower() in auth_headers):
            continue
        schema = param.get("schema")
        if schema is None and isinstance(param.get("content"), dict) and param["content"]:
            schema = next(iter(param["content"].values())).get("schema")
        node = conv.convert(schema or {"type": "string"}, direction="input")
        if loc == "header" and node.get("type") != "string":
            node = {"type": "string", **({"description": node["description"]} if "description" in node else {})}
        if isinstance(param.get("description"), str) and param["description"].strip():
            node["description"] = _clean_text(param["description"], 2000)
        name = names(raw)
        properties[name] = node
        if param.get("required") or loc == "path":
            required.append(name)
        placeholder = "{" + name + "}"
        if loc == "path":
            path_template = path_template.replace("{" + raw + "}", placeholder)
        elif loc == "query":
            query[raw] = placeholder
        elif loc == "header":
            headers[raw] = placeholder

    unresolved = re.findall(r"\{([^}]+)\}", path_template)
    if any(u not in properties for u in unresolved):
        raise _Skip("path template variables are not declared as parameters")

    body: Any = None
    body_mode = "json"
    request_body, _ = conv.resolve(op.get("requestBody"))
    if isinstance(request_body, dict) and isinstance(request_body.get("content"), dict) and request_body["content"]:
        mode, media = _json_media(request_body["content"])
        if mode is None or media is None:
            kinds = ", ".join(request_body["content"])
            if request_body.get("required"):
                raise _Skip(f"request body type {kinds} is not supported (JSON and form bodies are)")
            warnings.append(f"{label}: optional {kinds} request body was ignored.")
        else:
            body_mode = mode
            schema, _ = conv.resolve(media.get("schema") or {})
            schema = conv._merge_all_of(schema, "input", ()) if isinstance(schema, dict) else {}
            body_required = bool(request_body.get("required"))
            props = schema.get("properties") if isinstance(schema, dict) else None
            if conv.type_of(schema)[0] == "object" and isinstance(props, dict) and props:
                body = {}
                inner_required = set(schema.get("required") or [])
                for raw_prop, raw_schema in props.items():
                    resolved, _ = conv.resolve(raw_schema)
                    if isinstance(resolved, dict) and resolved.get("readOnly"):
                        continue
                    name = names(str(raw_prop))
                    properties[name] = conv.convert(raw_schema, direction="input", depth=1)
                    body[str(raw_prop)] = "{" + name + "}"
                    if body_required and raw_prop in inner_required:
                        required.append(name)
            else:
                name = names("body")
                node = conv.convert(schema or {}, direction="input")
                if isinstance(request_body.get("description"), str):
                    node["description"] = _clean_text(request_body["description"], 2000)
                properties[name] = node
                body = "{" + name + "}"
                if body_required:
                    required.append(name)

    output = None
    error_messages: dict[str, str] = {}
    responses = op.get("responses") if isinstance(op.get("responses"), dict) else {}
    for code in sorted(responses, key=str):
        response, _ = conv.resolve(responses[code])
        if not isinstance(response, dict):
            continue
        code_str = str(code)
        if code_str.startswith("2") and output is None and isinstance(response.get("content"), dict):
            mode, media = _json_media(response["content"])
            if mode == "json" and media and media.get("schema"):
                output = _lenient_output(conv.convert(media["schema"], direction="output"))
        elif code_str[:1] == "4" and code_str.isdigit():
            desc = response.get("description")
            if isinstance(desc, str) and 0 < len(desc.strip()) <= 200:
                error_messages[code_str] = desc.strip().rstrip(".") + "."

    operation = "read" if method == "get" else "destructive" if method == "delete" else "write"
    summary = op.get("summary") if isinstance(op.get("summary"), str) else ""
    description = op.get("description") if isinstance(op.get("description"), str) else ""
    text = "\n\n".join(p for p in (summary.strip(), description.strip()) if p) or f"Calls {label}."
    tool: dict[str, Any] = {"name": _tool_name(op, method, path, used)}
    if summary.strip():
        tool["title"] = summary.strip()[:120]
    tool |= {
        "description": _clean_text(text, 4000),
        "operation": operation,
        "approval": {"status": "not_required"}
        if operation == "read"
        else {"status": "pending", "note": f"Imported from OpenAPI ({label}); review before enabling."},
        "input": {"type": "object", "properties": properties, "required": list(dict.fromkeys(required))},
        **({"output": output} if output is not None else {}),
        **(
            {"access": {"scopes": [f"{integration_id}:{'delete' if operation == 'destructive' else 'write'}"]}}
            if operation != "read"
            else {}
        ),
        "handler": {
            "type": "http",
            "integration": integration_id,
            "method": method.upper(),
            "path": path_template,
            **({"query": query} if query else {}),
            **({"headers": headers} if headers else {}),
            **({"body": body, "bodyMode": body_mode} if body is not None else {}),
            **({"errorMessages": error_messages} if error_messages else {}),
        },
        "tags": [str(t)[:50] for t in op.get("tags") or [] if isinstance(t, str)][:10],
    }
    return tool
