"""Natural language to manifest, as a LangGraph workflow.

    draft -> validate -> harden
               |  ^
               v  |
             repair (at most MAX_REPAIRS times) -> fallback (offline draft) -> harden

Every path ends in ``harden``, a deterministic pass that re-applies MCPForge's safety defaults no
matter what a model returned: write tools stay pending until a human approves them, unused write
access is removed and HTTP servers keep authentication. The offline provider drafts with the
heuristic parser, so the workflow works without any API key.
"""

from __future__ import annotations

import copy
import json
import operator
import os
import re
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Annotated, Any, TypedDict

from ..codegen.pipeline import validate
from ..manifest import API_VERSION
from .drafter import draft_manifest
from .prompts import SPEC_SYSTEM, repair_message, spec_user_message
from .providers import OFFLINE, Completion, Message, Provider, ProviderError, resolve

MAX_REPAIRS = 2
AI_APPROVAL_NOTE = "Drafted by the AI builder; review the handler before enabling writes."
SLUG = re.compile(r"^[a-z][a-z0-9-]{0,61}[a-z0-9]$")
_READ_ONLY_TYPES = {"postgres", "mysql", "mongodb", "redis", "filesystem"}
_WRITE_OPS = {"write", "destructive"}


class SpecError(ValueError):
    """The description could not be turned into a manifest."""

    def __init__(self, message: str, *, code: str = "spec_failed") -> None:
        super().__init__(message)
        self.code = code


@dataclass
class SpecResult:
    manifest: dict[str, Any]
    rationale: str
    warnings: list[str]
    lint: dict[str, Any]
    provider: str
    model: str
    steps: list[dict[str, str]] = field(default_factory=list)
    usage: dict[str, int] = field(default_factory=lambda: {"inputTokens": 0, "outputTokens": 0})

    def to_dict(self) -> dict[str, Any]:
        return {
            "manifest": self.manifest,
            "rationale": self.rationale,
            "warnings": self.warnings,
            "lint": self.lint,
            "provider": self.provider,
            "model": self.model,
            "steps": self.steps,
            "usage": self.usage,
        }


def _add_usage(a: dict[str, int], b: dict[str, int]) -> dict[str, int]:
    return {k: a.get(k, 0) + b.get(k, 0) for k in ("inputTokens", "outputTokens")}


class State(TypedDict, total=False):
    description: str
    language: str
    existing: dict[str, Any] | None
    provider: Provider
    model: str
    messages: list[Message]
    candidate: dict[str, Any] | None
    issues: list[str]
    attempts: int
    failure: str | None
    result: SpecResult
    steps: Annotated[list[dict[str, str]], operator.add]
    usage: Annotated[dict[str, int], _add_usage]


def _step(node: str, status: str, detail: str) -> dict[str, str]:
    return {"node": node, "status": status, "detail": detail}


def _usage(completion: Completion) -> dict[str, int]:
    return {"inputTokens": completion.input_tokens, "outputTokens": completion.output_tokens}


def parse_json_reply(text: str) -> dict[str, Any]:
    """Extract the JSON object from a model reply, tolerating code fences and stray prose."""
    fenced = re.search(r"```(?:json)?\s*(\{.*\})\s*```", text, re.DOTALL)
    body = fenced.group(1) if fenced else text
    start, end = body.find("{"), body.rfind("}")
    if start < 0 or end < start:
        raise ValueError("The reply did not contain a JSON object.")
    data = json.loads(body[start : end + 1])
    if not isinstance(data, dict):
        raise ValueError("The reply was not a JSON object.")
    return data


def _candidate(text: str) -> dict[str, Any]:
    data = parse_json_reply(text)
    manifest = data.get("manifest") if isinstance(data.get("manifest"), dict) else None
    if manifest is None and ("tools" in data or "metadata" in data):
        manifest, data = data, {}
    if manifest is None:
        raise ValueError('The reply has no "manifest" object.')
    warnings = data.get("warnings")
    return {
        "manifest": manifest,
        "rationale": str(data.get("rationale") or ""),
        "warnings": [str(w) for w in warnings] if isinstance(warnings, list) else [],
    }


def collect_issues(manifest: dict[str, Any]) -> list[str]:
    """Validation and lint errors, phrased for a model to fix."""
    validation = validate(manifest)
    if validation.manifest is None:
        return [f"{e.path}: {e.message}" for e in validation.schema_errors]
    return [
        f"{issue.path} ({issue.code}): {issue.message}" + (f" Hint: {issue.hint}" if issue.hint else "")
        for issue in validation.lint.errors
    ]


# --------------------------------------------------------------------------------------
# Safety pass.
# --------------------------------------------------------------------------------------


def harden(
    manifest: dict[str, Any], *, existing: dict[str, Any] | None = None, language: str | None = None
) -> tuple[dict[str, Any], list[str]]:
    """Re-apply safety defaults to a drafted manifest; return it with a note for every change."""
    m = copy.deepcopy(manifest)
    notes: list[str] = []
    m.setdefault("apiVersion", API_VERSION)
    m.setdefault("kind", "MCPServer")

    meta = m.setdefault("metadata", {})
    if not isinstance(meta.get("name"), str) or not SLUG.match(meta["name"]):
        base = str(meta.get("name") or meta.get("displayName") or "custom-server")
        slug = re.sub(r"[^a-z0-9]+", "-", base.lower()).strip("-")[:50].strip("-")
        meta["name"] = slug if SLUG.match(slug) else "custom-server"
    meta.setdefault("displayName", meta["name"].replace("-", " ").title())
    tags = meta.setdefault("tags", [])
    if "ai-drafted" not in tags:
        tags.append("ai-drafted")

    for key in ("runtime", "auth", "security", "observability", "deployment", "env"):
        if existing and key in existing and key not in m:
            m[key] = copy.deepcopy(existing[key])
    runtime = m.setdefault("runtime", {})
    if language:
        runtime.setdefault("language", language)
    transports = runtime.setdefault("transports", ["stdio", "streamable-http"])

    previous = {t.get("name"): t for t in (existing or {}).get("tools", []) if isinstance(t, dict)}
    writers: set[str] = set()
    for tool in m.get("tools", []):
        name = tool.get("name", "?")
        handler = tool.get("handler") or {}
        if handler.get("type") == "code" and tool.get("enabled", True):
            tool["enabled"] = False
            notes.append(f"Tool '{name}' runs model-written code, so it is disabled until you review and enable it.")
        if tool.get("operation", "read") not in _WRITE_OPS:
            continue
        if handler.get("integration"):
            writers.add(handler["integration"])
        prior = previous.get(name) or {}
        unchanged = (
            prior.get("handler") == handler
            and prior.get("operation") == tool.get("operation")
            and prior.get("input") == tool.get("input")
        )
        approval = tool.get("approval") or {}
        if unchanged and (prior.get("approval") or {}).get("status") == "approved":
            tool["approval"] = copy.deepcopy(prior["approval"])
        elif approval.get("status") != "pending":
            if approval.get("status") in ("approved", "not_required"):
                notes.append(f"Write tool '{name}' was reset to pending approval; review it before enabling it.")
            tool["approval"] = {"status": "pending", "note": AI_APPROVAL_NOTE}

    for integ in m.get("integrations", []):
        if integ.get("type") in _READ_ONLY_TYPES and integ.get("id") not in writers and not integ.get("readOnly", True):
            integ["readOnly"] = True
            notes.append(f"Integration '{integ.get('id')}' is only read, so it was made read-only.")

    auth = m.setdefault("auth", {"type": "api_key"})
    if auth.get("type", "none") == "none" and any(t in ("streamable-http", "sse") for t in transports):
        m["auth"] = {"type": "api_key"}
        notes.append("HTTP transports need authentication, so API-key auth was enabled.")
    return m, notes


# --------------------------------------------------------------------------------------
# Graph nodes.
# --------------------------------------------------------------------------------------


def _timeout() -> float:
    return float(os.environ.get("AI_SPEC_TIMEOUT_SECONDS", "300"))


def _max_tokens() -> int:
    return int(os.environ.get("AI_SPEC_MAX_TOKENS", "32000"))


def _offline_candidate(state: State) -> dict[str, Any]:
    try:
        manifest, rationale, warnings = draft_manifest(
            state["description"], language=state["language"], existing=state.get("existing")
        )
    except ValueError as exc:
        raise SpecError(str(exc), code="nothing_recognised") from exc
    return {"manifest": manifest, "rationale": rationale, "warnings": warnings}


def _tool_count(candidate: dict[str, Any] | None) -> int:
    tools = (candidate or {}).get("manifest", {}).get("tools", [])
    return len(tools) if isinstance(tools, list) else 0


async def _ask(state: State, messages: list[Message], node: str) -> dict[str, Any]:
    provider = state["provider"]
    try:
        completion = await provider.complete(
            messages, model=state["model"], max_tokens=_max_tokens(), timeout=_timeout()
        )
    except ProviderError as exc:
        return {"candidate": None, "failure": str(exc), "steps": [_step(node, "failed", str(exc))]}
    messages = [*messages, Message("assistant", completion.text)]
    update: dict[str, Any] = {"messages": messages, "usage": _usage(completion), "failure": None}
    try:
        update["candidate"] = _candidate(completion.text)
    except ValueError as exc:
        update["candidate"] = {"manifest": {}, "rationale": "", "warnings": [], "unparsed": str(exc)}
    return update


async def draft_node(state: State) -> dict[str, Any]:
    provider = state["provider"]
    if provider.id == OFFLINE:
        candidate = _offline_candidate(state)
        return {
            "candidate": candidate,
            "steps": [_step("draft", "ok", f"Offline heuristics drafted {_tool_count(candidate)} tool(s).")],
        }
    messages = [
        Message("system", SPEC_SYSTEM),
        Message("user", spec_user_message(state["description"], state["language"], state.get("existing"))),
    ]
    update = await _ask(state, messages, "draft")
    if update.get("candidate") is not None:
        update["steps"] = [
            _step(
                "draft", "ok", f"{provider.name} ({state['model']}) drafted {_tool_count(update['candidate'])} tool(s)."
            )
        ]
    return update


def validate_node(state: State) -> dict[str, Any]:
    candidate = state.get("candidate")
    if candidate is None:
        return {"issues": []}
    if "unparsed" in candidate:
        issues = [f"Reply could not be parsed: {candidate['unparsed']} Reply with a single JSON object."]
    else:
        issues = collect_issues(candidate["manifest"])
    if not issues:
        return {"issues": [], "steps": [_step("validate", "ok", "The manifest is valid.")]}
    return {"issues": issues, "steps": [_step("validate", "failed", f"{len(issues)} issue(s): {issues[0]}")]}


def route_after_validate(state: State) -> str:
    if state.get("candidate") is None:
        return "fallback"
    if not state.get("issues"):
        return "harden"
    if state["provider"].id != OFFLINE and state.get("attempts", 0) < MAX_REPAIRS:
        return "repair"
    return "fallback"


async def repair_node(state: State) -> dict[str, Any]:
    attempt = state.get("attempts", 0) + 1
    messages = [*state.get("messages", []), Message("user", repair_message(state.get("issues", [])))]
    update = await _ask(state, messages, "repair")
    update["attempts"] = attempt
    if update.get("candidate") is not None:
        update["steps"] = [
            _step(
                "repair",
                "repaired",
                f"Attempt {attempt}: asked the model to fix {len(state.get('issues', []))} issue(s).",
            )
        ]
    return update


def fallback_node(state: State) -> dict[str, Any]:
    provider = state["provider"]
    if provider.id == OFFLINE:
        raise SpecError(
            "The offline draft failed validation: " + "; ".join(state.get("issues", [])[:3]), code="draft_invalid"
        )
    reason = state.get("failure") or (
        f"its manifest still had {len(state.get('issues', []))} issue(s) after {MAX_REPAIRS} repair attempts"
    )
    candidate = _offline_candidate(state)
    candidate["warnings"].insert(
        0, f"{provider.name} could not produce a valid manifest ({reason}); this is the offline draft instead."
    )
    return {
        "candidate": candidate,
        "issues": [],
        "steps": [_step("fallback", "ok", f"Used the offline draft because {reason}.")],
    }


def harden_node(state: State) -> dict[str, Any]:
    candidate = state["candidate"] or {}
    manifest, notes = harden(candidate["manifest"], existing=state.get("existing"), language=state["language"])
    validation = validate(manifest)
    if not validation.valid:
        issues = collect_issues(manifest)
        raise SpecError(
            "The drafted manifest is invalid after the safety pass: " + "; ".join(issues[:3]), code="draft_invalid"
        )
    report = validation.lint
    warnings = list(dict.fromkeys([*candidate.get("warnings", []), *notes]))
    provider = state["provider"]
    result = SpecResult(
        manifest=manifest,
        rationale=candidate.get("rationale", ""),
        warnings=warnings,
        lint=report.to_dict(),
        provider=provider.id,
        model=state["model"],
    )
    detail = f"Applied {len(notes)} safety fix(es)." if notes else "Safety defaults already satisfied."
    return {"result": result, "steps": [_step("harden", "repaired" if notes else "ok", detail)]}


@lru_cache(maxsize=1)
def _graph() -> Any:
    from langgraph.graph import END, START, StateGraph

    graph = StateGraph(State)
    graph.add_node("draft", draft_node)
    graph.add_node("validate", validate_node)
    graph.add_node("repair", repair_node)
    graph.add_node("fallback", fallback_node)
    graph.add_node("harden", harden_node)
    graph.add_edge(START, "draft")
    graph.add_edge("draft", "validate")
    graph.add_conditional_edges(
        "validate", route_after_validate, {"harden": "harden", "repair": "repair", "fallback": "fallback"}
    )
    graph.add_edge("repair", "validate")
    graph.add_edge("fallback", "harden")
    graph.add_edge("harden", END)
    return graph.compile()


async def generate_spec(
    description: str,
    *,
    language: str = "python",
    provider: str | None = None,
    model: str | None = None,
    existing: dict[str, Any] | None = None,
) -> SpecResult:
    """Draft a validated, safety-hardened manifest from a natural-language description."""
    description = (description or "").strip()
    if len(description) < 10:
        raise SpecError("Describe the server in at least a sentence.", code="description_too_short")
    if len(description) > 20000:
        raise SpecError("Keep the description under 20,000 characters.", code="description_too_long")
    if language not in ("python", "typescript"):
        raise SpecError("language must be 'python' or 'typescript'.", code="invalid_language")
    chosen, chosen_model = resolve(provider, model)
    state: State = {
        "description": description,
        "language": language,
        "existing": existing,
        "provider": chosen,
        "model": chosen_model,
        "attempts": 0,
        "steps": [],
        "usage": {"inputTokens": 0, "outputTokens": 0},
    }
    final = await _graph().ainvoke(state)
    result: SpecResult = final["result"]
    result.steps = final.get("steps", [])
    result.usage = final.get("usage", result.usage)
    return result
