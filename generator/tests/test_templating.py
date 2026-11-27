"""Template rendering, built-in values and handler options shared by every generated server."""

from __future__ import annotations

import importlib
import re
import sys
import types
from collections.abc import Callable
from typing import Any

import pytest
import yaml

from mcpforge_generator.codegen.pipeline import generate, validate
from mcpforge_generator.manifest.templating import builtin_refs, sql_params
from mcpforge_generator.targets.python.runtime.jsonutil import clock_values, render_string, render_structured

from .conftest import REPO


def _tool(manifest: dict[str, Any], name: str) -> dict[str, Any]:
    return next(t for t in manifest["tools"] if t["name"] == name)


def _issues(manifest: dict[str, Any]) -> dict[str, str]:
    validation = validate(manifest)
    assert validation.manifest is not None, validation.schema_errors
    return {i.code: i.severity for i in validation.lint.issues}


def _files(manifest: dict[str, Any]) -> dict[str, str]:
    return {f.path: f.content for f in generate(manifest).files}


@pytest.fixture(scope="module")
def compile_statement() -> Callable[[str, str], tuple[str, tuple[str, ...]]]:
    """The runtime SQL compiler; ``config`` is generated per project, so a stub stands in for it."""
    package = "mcpforge_generator.targets.python.runtime"
    sys.modules.setdefault(f"{package}.config", types.ModuleType(f"{package}.config"))
    return importlib.import_module(f"{package}.adapters.sql").compile_statement


# -- structured rendering -------------------------------------------------------------------------

SEARCH = {
    "status": "{status}",
    "$or": [
        {"title": {"$regex": "{query}", "$options": "i"}},
        {"summary": {"$regex": "{query}", "$options": "i"}},
    ],
}


def test_optional_regex_branches_disappear_with_their_argument() -> None:
    assert render_structured(SEARCH, {"status": "published"}) == {"status": "published"}


def test_regex_arguments_match_literally() -> None:
    rendered = render_structured(SEARCH, {"query": "c++ (beta)"})
    assert rendered["$or"][0] == {"title": {"$regex": r"c\+\+\ \(beta\)", "$options": "i"}}


def test_optional_match_stage_leaves_the_pipeline() -> None:
    pipeline = [{"$match": {"status": "{status}"}}, {"$group": {"_id": "$tag", "n": {"$sum": 1}}}]
    assert render_structured(pipeline, {}) == pipeline[1:]
    assert render_structured(pipeline, {"status": "draft"})[0] == {"$match": {"status": "draft"}}


def test_ranges_keep_the_bounds_that_were_given() -> None:
    template = {"price": {"$gte": "{min}", "$lte": "{max}"}}
    assert render_structured(template, {"max": 5}) == {"price": {"$lte": 5}}
    assert render_structured(template, {}) == {}


def test_literal_empty_containers_and_scalar_lists_are_kept() -> None:
    assert render_structured({"tags": [], "meta": {}, "list": [{}]}, {}) == {"tags": [], "meta": {}, "list": [{}]}
    assert render_structured({"ids": ["{a}", "{b}"]}, {"a": 1}) == {"ids": [1, None]}


# -- optional segments ----------------------------------------------------------------------------

ISSUE_SEARCH = {"q": 'repo:{owner}/{repo} is:issue{? state:{state}}{? label:"{label}"}{? {query}}'}


def test_optional_segments_need_every_placeholder_inside_them() -> None:
    args = {"owner": "octo", "repo": "app"}
    assert render_structured(ISSUE_SEARCH, args) == {"q": "repo:octo/app is:issue"}
    rendered = render_structured(ISSUE_SEARCH, {**args, "label": "good first issue", "query": "crash", "state": ""})
    assert rendered == {"q": 'repo:octo/app is:issue label:"good first issue" crash'}


def test_values_made_only_of_dropped_segments_are_omitted() -> None:
    template = {"q": "{? {query}}", "note": "{?Ref {ticket}}", "keep": "{?{limit}}"}
    assert render_structured(template, {}) == {}
    assert render_structured(template, {"ticket": "T-1", "limit": 5}) == {"note": "Ref T-1", "keep": 5}


def test_optional_path_segments_are_encoded(compile_statement: Callable[[str, str], Any]) -> None:
    rest = importlib.import_module("mcpforge_generator.targets.python.runtime.adapters.rest")
    client = types.SimpleNamespace(error=lambda message, **_: ValueError(message))
    render = rest.RestClient._render_path
    assert render(client, "/repos/{owner}/{repo}/labels{?/{name}}", {"owner": "o", "repo": "r"}) == "/repos/o/r/labels"
    assert render(client, "/items{?/{id}}", {"id": "a/../b"}) == "/items/a%2F..%2Fb"
    with pytest.raises(ValueError, match="path parameter 'repo'"):
        render(client, "/repos/{owner}/{repo}", {"owner": "o"})
    for owner in ("..", "."):
        with pytest.raises(ValueError, match="cannot be '.' or '..'"):
            render(client, "/repos/{owner}/{repo}/readme", {"owner": owner, "repo": "x"})
    assert render(client, "/files/{name}", {"name": "...txt"}) == "/files/...txt"


def test_lint_flags_optional_path_parameters_outside_segments() -> None:
    manifest = yaml.safe_load((REPO / "templates" / "rest-api" / "manifest.yaml").read_text(encoding="utf-8"))
    handler = _tool(manifest, "find_location")["handler"]
    handler["path"] = "/search/{country_code}"
    assert _issues(manifest)["optional_path_parameter"] == "warning"
    handler["path"] = "/search/{language}"
    assert "optional_path_parameter" not in _issues(manifest)
    handler["path"] = "/search{?/{country_code}}"
    assert "optional_path_parameter" not in _issues(manifest)
    handler["query"]["format"] = "{?json}"
    assert _issues(manifest)["optional_segment_without_placeholder"] == "info"


def test_generated_tests_expect_the_expanded_path() -> None:
    manifest = yaml.safe_load((REPO / "templates" / "rest-api" / "manifest.yaml").read_text(encoding="utf-8"))
    _tool(manifest, "find_location")["handler"]["path"] = "/search{?/{country_code}}"
    tests = _files(manifest)["tests/test_tools.py"]
    assert 'assert request.url.path == "/v1/search"' in tests
    assert "{?" not in tests


# -- built-in values ------------------------------------------------------------------------------


def test_sql_statements_can_bind_builtins(compile_statement: Callable[[str, str], Any]) -> None:
    statement = (
        "UPDATE notes SET body = :body, edited_by = :$principal WHERE id = CAST(:id AS int) AND kind::text = 'a'"
    )
    assert [p.name for p in sql_params(statement)] == ["body", "$principal", "id"]
    sql, names = compile_statement(statement, "postgres")
    assert names == ("body", "$principal", "id")
    assert "edited_by = $2 WHERE id = CAST($3 AS int) AND kind::text" in sql
    assert compile_statement(statement, "mysql")[1] == ("body", "$principal", "id")


def test_unknown_builtins_are_rejected(bike: dict[str, Any]) -> None:
    _tool(bike, "list_bikes")["handler"]["statement"] = "SELECT * FROM bikes WHERE owner = :$user"
    assert _issues(bike)["unknown_builtin"] == "error"


def test_prompts_can_use_the_clock_but_not_the_principal(bike: dict[str, Any]) -> None:
    message = bike["prompts"][0]["messages"][0]
    message["content"] = "Today is {{$today}}, {{$time}} UTC. " + message["content"]
    assert "unknown_placeholder" not in _issues(bike)
    message["content"] = "Prepared for {{$principal}}."
    assert _issues(bike)["unknown_placeholder"] == "error"


def test_time_of_day_renders_as_text() -> None:
    values = clock_values()
    assert re.fullmatch(r"\d{2}:\d{2}:\d{2}", values["$time"])
    assert render_string("- **{$time}** {event}", {**values, "event": "paged"}) == f"- **{values['$time']}** paged"


def test_resource_uris_cannot_use_builtins(bike: dict[str, Any]) -> None:
    bike["resources"][0]["uri"] = "bikes://{$principal}/summary"
    assert _issues(bike)["builtin_in_uri"] == "error"


def test_only_tools_that_reference_builtins_receive_them(bike: dict[str, Any]) -> None:
    handler = _tool(bike, "add_fuel_entry")["handler"]
    handler["statement"] = (
        handler["statement"]
        .replace("odometer_km, station)", "odometer_km, station, recorded_by)")
        .replace(":station)", ":station, :$principal)")
    )
    validation = validate(bike)
    assert validation.valid, validation.lint.to_dict()
    assert builtin_refs(validation.manifest.tools[2].handler) == {"$principal"}
    files = _files(bike)
    assert "_args = _h.context_args(_args)" in files["src/bike_manager/tools/add_fuel_entry.py"]
    assert "context_args" not in files["src/bike_manager/tools/list_bikes.py"]


# -- prompt arguments -----------------------------------------------------------------------------


def test_optional_prompt_arguments_can_have_defaults(bike: dict[str, Any]) -> None:
    prompt = bike["prompts"][0]
    prompt["arguments"][1]["default"] = "the previous month"
    prompt["messages"][0]["content"] += "\nToday is {{$today}}."
    source = _files(bike)["src/bike_manager/prompts.py"]
    assert "Month in YYYY-MM format (default: the previous month)" in source
    assert '"month": month if month and month.strip() else "the previous month"' in source
    assert "**_clock_values()" in source
    compile(source, "prompts.py", "exec")


def test_defaults_on_required_prompt_arguments_are_flagged(bike: dict[str, Any]) -> None:
    bike["prompts"][0]["arguments"][0]["default"] = "1"
    assert _issues(bike)["default_on_required_argument"] == "info"


# -- handler options ------------------------------------------------------------------------------


def test_require_match_turns_zero_rows_into_not_found(bike: dict[str, Any]) -> None:
    handler = _tool(bike, "add_fuel_entry")["handler"]
    handler.update(mode="execute", requireMatch=True, statement=handler["statement"].split("RETURNING")[0])
    tool = _tool(bike, "add_fuel_entry")
    tool["output"] = {
        "type": "object",
        "properties": {"rowcount": {"type": "integer"}},
        "required": ["rowcount"],
    }
    assert "require_match_ignored" not in _issues(bike)
    source = _files(bike)["src/bike_manager/tools/add_fuel_entry.py"]
    assert ".execute(_STATEMENT, _args, require_match=True)" in source
    handler["mode"] = "one"
    assert _issues(bike)["require_match_ignored"] == "info"


def test_response_default_covers_missing_response_paths() -> None:
    manifest = yaml.safe_load((REPO / "templates" / "rest-api" / "manifest.yaml").read_text(encoding="utf-8"))
    source = _files(manifest)["src/weather_rest/tools/find_location.py"]
    assert '"response_default": [],' in source
