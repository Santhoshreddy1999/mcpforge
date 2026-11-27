"""The AI assistant: twelve tasks over a manifest, answered by a model when one is configured.

Structured answers (tools, schemas, findings, tests) are validated against the manifest models
before they are returned; a model gets one chance to repair an invalid answer, after which the
deterministic offline answer is used. Reviews always include the linter's and review checks'
findings, so a model can add insight but never hide a known problem.
"""

from __future__ import annotations

import copy
from dataclasses import dataclass, field
from typing import Any

from pydantic import TypeAdapter, ValidationError

from ..manifest.models import Integration, SchemaNode, ToolSpec, ToolTestCase
from . import offline
from .prompts import ASSIST_SYSTEM, TASKS, assist_user_message, repair_message
from .providers import OFFLINE, Completion, Message, ProviderError, resolve
from .review import SEVERITY_ORDER, find_issues, summarize
from .spec import collect_issues, harden, parse_json_reply

TASK_NAMES: tuple[str, ...] = tuple(TASKS)
MAX_MESSAGES = 40
MAX_MESSAGE_CHARS = 20000
FINDING_KINDS = {"review": "review", "find_bugs": "bugs", "security": "security"}
SEVERITY_ALIASES = {"critical": "error", "high": "error", "medium": "warning", "low": "info"}
_INTEGRATION = TypeAdapter(Integration)


class AssistError(ValueError):
    def __init__(self, message: str, *, code: str = "invalid_request") -> None:
        super().__init__(message)
        self.code = code


@dataclass
class AssistResult:
    reply: str
    data: dict[str, Any] | None
    provider: str
    model: str
    usage: dict[str, int] = field(default_factory=lambda: {"inputTokens": 0, "outputTokens": 0})
    notice: str | None = None

    def to_dict(self) -> dict[str, Any]:
        out: dict[str, Any] = {
            "reply": self.reply,
            "data": self.data,
            "provider": self.provider,
            "model": self.model,
            "usage": self.usage,
        }
        if self.notice:
            out["notice"] = self.notice
        return out


def _messages(raw: list[Any]) -> list[Message]:
    if not isinstance(raw, list) or len(raw) > MAX_MESSAGES:
        raise AssistError(f"messages must be a list of at most {MAX_MESSAGES} items.", code="invalid_messages")
    out = []
    for item in raw:
        role = item.get("role") if isinstance(item, dict) else None
        content = item.get("content") if isinstance(item, dict) else None
        if role not in ("user", "assistant") or not isinstance(content, str):
            raise AssistError(
                "Each message needs role 'user' or 'assistant' and text content.", code="invalid_messages"
            )
        if len(content) > MAX_MESSAGE_CHARS:
            raise AssistError(f"Messages are limited to {MAX_MESSAGE_CHARS} characters.", code="message_too_long")
        out.append(Message(role, content))
    return out


async def assist(
    task: str,
    messages: list[Any],
    *,
    manifest: dict[str, Any] | None = None,
    tool_name: str | None = None,
    context: dict[str, Any] | None = None,
    provider: str | None = None,
    model: str | None = None,
) -> AssistResult:
    if task not in TASKS:
        raise AssistError(f"Unknown task '{task}'. Choose one of: {', '.join(TASK_NAMES)}.", code="unknown_task")
    history = _messages(messages)
    last = history[-1].content if history and history[-1].role == "user" else ""
    tool = None
    if tool_name:
        tool = next((t for t in (manifest or {}).get("tools", []) if t.get("name") == tool_name), None)
        if tool is None:
            raise AssistError(f"There is no tool named '{tool_name}' in the manifest.", code="unknown_tool")
    chosen, chosen_model = resolve(provider, model)

    def fallback(notice: str | None, usage: dict[str, int] | None = None) -> AssistResult:
        ans = offline.answer(task, message=last, manifest=manifest, tool_name=tool_name, context=context)
        return AssistResult(ans.reply, ans.data, OFFLINE, "heuristic-v1", usage or _zero(), notice)

    if chosen.id == OFFLINE:
        return fallback(None)
    conversation = [Message("system", ASSIST_SYSTEM)]
    conversation += [m for m in (history[:-1] if last else history)]
    framing = assist_user_message(task, manifest, tool, context)
    conversation.append(Message("user", f"{framing}\n\nUser message:\n{last}" if last else framing))
    usage = _zero()
    try:
        completion = await chosen.complete(conversation, model=chosen_model)
        _add(usage, completion)
        if not TASKS[task]["json"]:
            return AssistResult(completion.text.strip(), None, chosen.id, chosen_model, usage)
        reply, data, problems = _structured(task, completion.text, manifest, tool)
        if problems:
            conversation += [Message("assistant", completion.text), Message("user", repair_message(problems))]
            completion = await chosen.complete(conversation, model=chosen_model)
            _add(usage, completion)
            reply, data, problems = _structured(task, completion.text, manifest, tool)
    except ProviderError as exc:
        return fallback(f"{chosen.name} is unavailable ({exc}); this is the offline answer.", usage)
    if problems:
        return fallback(f"{chosen.name}'s answer did not validate ({problems[0]}); this is the offline answer.", usage)
    if task in FINDING_KINDS and manifest:
        known = [f.to_dict() for f in find_issues(manifest, FINDING_KINDS[task], tool_name=tool_name)]  # type: ignore[arg-type]
        data = {"findings": _merge_findings(known, (data or {}).get("findings", []))}
        if not reply:
            reply = summarize(find_issues(manifest, FINDING_KINDS[task], tool_name=tool_name), subject="issues")  # type: ignore[arg-type]
    return AssistResult(reply, data, chosen.id, chosen_model, usage)


def _zero() -> dict[str, int]:
    return {"inputTokens": 0, "outputTokens": 0}


def _add(usage: dict[str, int], completion: Completion) -> None:
    usage["inputTokens"] += completion.input_tokens
    usage["outputTokens"] += completion.output_tokens


def _structured(
    task: str, text: str, manifest: dict[str, Any] | None, tool: dict[str, Any] | None
) -> tuple[str, dict[str, Any] | None, list[str]]:
    try:
        parsed = parse_json_reply(text)
    except ValueError as exc:
        return "", None, [f"{exc} Reply with one JSON object."]
    reply = str(parsed.get("reply") or "").strip()
    data = parsed.get("data")
    if data is None:
        # Models regularly flatten {"reply", "data": {...}} into one object.
        data = {k: v for k, v in parsed.items() if k != "reply"} or None
    if not isinstance(data, dict):
        return reply, None, ['"data" must be a JSON object.']
    checker = _CHECKS.get(task)
    if checker is None:
        return reply, data, []
    data, problems = checker(data, manifest, tool)
    return reply, data, problems


def _check_tools(
    data: dict[str, Any], manifest: dict[str, Any] | None, tool: dict[str, Any] | None
) -> tuple[dict[str, Any], list[str]]:
    tools, integrations = data.get("tools"), data.get("integrations") or []
    if not isinstance(tools, list) or not tools or len(tools) > 20:
        return data, ["data.tools must be a list of 1 to 20 tool specs."]
    if not isinstance(integrations, list):
        return data, ["data.integrations must be a list."]
    problems: list[str] = []
    for i, spec in enumerate(tools):
        try:
            ToolSpec.model_validate(spec)
        except ValidationError as exc:
            problems += [f"data.tools[{i}].{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in exc.errors()[:5]]
    for i, spec in enumerate(integrations):
        try:
            _INTEGRATION.validate_python(spec)
        except ValidationError as exc:
            problems += [f"data.integrations[{i}].{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in exc.errors()[:5]]
    if problems:
        return data, problems
    base = (
        copy.deepcopy(manifest)
        if manifest
        else {
            "apiVersion": "mcpforge.dev/v1",
            "kind": "MCPServer",
            "metadata": {"name": "draft-server", "displayName": "Draft server"},
        }
    )
    names = {t["name"] for t in tools}
    ids = {i["id"] for i in integrations}
    base["tools"] = [t for t in base.get("tools", []) if t.get("name") not in names] + tools
    base["integrations"] = [i for i in base.get("integrations", []) if i.get("id") not in ids] + integrations
    hardened, notes = harden(base, existing=manifest)
    issues = collect_issues(hardened)
    if issues:
        return data, issues
    out_tools = [t for t in hardened["tools"] if t["name"] in names]
    out_integrations = [i for i in hardened["integrations"] if i["id"] in ids]
    return {"tools": out_tools, "integrations": out_integrations, "notes": notes}, []


def _check_schema(data: dict[str, Any], *_: Any) -> tuple[dict[str, Any], list[str]]:
    try:
        node = SchemaNode.model_validate(data.get("schema"))
    except ValidationError as exc:
        return data, [f"data.schema.{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in exc.errors()[:10]]
    return {"schema": node.model_dump(by_alias=True, exclude_none=True)}, []


def _check_suggestions(data: dict[str, Any], *_: Any) -> tuple[dict[str, Any], list[str]]:
    items = data.get("suggestions")
    if not isinstance(items, list):
        return data, ["data.suggestions must be a list."]
    out = [
        {
            "type": str(s.get("type", "rest")),
            "name": str(s["name"]),
            "reason": str(s.get("reason", "")),
            "tools": [str(t) for t in s.get("tools", []) if isinstance(t, str)][:10],
        }
        for s in items
        if isinstance(s, dict) and s.get("name")
    ]
    return {"suggestions": out[:8]}, []


def _check_findings(data: dict[str, Any], *_: Any) -> tuple[dict[str, Any], list[str]]:
    items = data.get("findings")
    if not isinstance(items, list):
        return data, ["data.findings must be a list."]
    out = []
    for f in items:
        if not isinstance(f, dict) or not f.get("message"):
            continue
        severity = str(f.get("severity", "info")).lower()
        out.append(
            {
                "severity": SEVERITY_ALIASES.get(severity, severity if severity in SEVERITY_ORDER else "info"),
                "code": "ai",
                "path": str(f.get("path") or ""),
                "message": str(f["message"])[:2000],
                "suggestion": str(f.get("suggestion") or "")[:2000],
            }
        )
    return {"findings": out[:50]}, []


def _check_tests(
    data: dict[str, Any], manifest: dict[str, Any] | None, tool: dict[str, Any] | None
) -> tuple[dict[str, Any], list[str]]:
    items = data.get("tests")
    if not isinstance(items, list) or not items:
        return data, ["data.tests must be a non-empty list."]
    valid, problems = [], []
    for i, case in enumerate(items[:20]):
        try:
            valid.append(ToolTestCase.model_validate(case).model_dump(by_alias=True, exclude_none=True))
        except ValidationError as exc:
            problems.append(f"data.tests[{i}]: {exc.errors()[0]['msg']}")
    if not valid:
        return data, problems or ["No valid test cases."]
    return {"tests": valid}, []


def _check_description(
    data: dict[str, Any], manifest: dict[str, Any] | None, tool: dict[str, Any] | None
) -> tuple[dict[str, Any], list[str]]:
    description = data.get("description")
    if not isinstance(description, str) or not description.strip() or len(description) > 4000:
        return data, ["data.description must be a non-empty string of at most 4000 characters."]
    names = set(((tool or {}).get("input") or {}).get("properties") or {})
    params = data.get("parameters") if isinstance(data.get("parameters"), dict) else {}
    return {
        "description": description.strip(),
        "parameters": {k: str(v)[:2000] for k, v in params.items() if k in names and isinstance(v, str)},
    }, []


_CHECKS = {
    "generate_tool": _check_tools,
    "generate_schema": _check_schema,
    "suggest_integrations": _check_suggestions,
    "review": _check_findings,
    "find_bugs": _check_findings,
    "security": _check_findings,
    "generate_tests": _check_tests,
    "improve_description": _check_description,
}


def _merge_findings(known: list[dict[str, Any]], extra: list[dict[str, Any]]) -> list[dict[str, Any]]:
    seen = {(f["path"], f["message"].lower()[:80]) for f in known}
    merged = list(known)
    for f in extra:
        key = (f["path"], f["message"].lower()[:80])
        if key not in seen:
            seen.add(key)
            merged.append(f)
    return sorted(merged, key=lambda f: SEVERITY_ORDER.get(f["severity"], 3))


__all__ = ["TASK_NAMES", "AssistError", "AssistResult", "assist"]
