from __future__ import annotations

import copy
import importlib
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any

import pytest
import yaml
from fastapi.testclient import TestClient

from mcpforge_generator.ai.providers import Completion, Message
from mcpforge_generator.service import Settings, create_app

REPO = Path(__file__).resolve().parents[2]
EXAMPLES = REPO / "shared" / "examples"
FIXTURES = Path(__file__).parent / "fixtures"
TOKEN = "test-internal-token"
AI_KEYS = ("OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY", "AI_DEFAULT_PROVIDER")


@pytest.fixture(autouse=True)
def _offline_ai(monkeypatch: pytest.MonkeyPatch) -> None:
    """Tests never reach a real model provider."""
    for name in AI_KEYS:
        monkeypatch.delenv(name, raising=False)


@pytest.fixture(scope="session")
def bike_source() -> dict[str, Any]:
    return yaml.safe_load((EXAMPLES / "bike-manager.yaml").read_text(encoding="utf-8"))


@pytest.fixture
def bike(bike_source: dict[str, Any]) -> dict[str, Any]:
    return copy.deepcopy(bike_source)


@pytest.fixture
def make_client() -> Iterator[Callable[..., TestClient]]:
    clients: list[TestClient] = []

    def factory(**overrides: Any) -> TestClient:
        settings = Settings(**{"internal_token": TOKEN, **overrides})
        client = TestClient(
            create_app(settings), headers={"X-Internal-Token": TOKEN} if settings.internal_token else {}
        )
        client.__enter__()
        clients.append(client)
        return client

    yield factory
    for client in clients:
        client.__exit__(None, None, None)


@pytest.fixture
def client(make_client: Callable[..., TestClient]) -> TestClient:
    return make_client()


class ScriptedProvider:
    """Stands in for a model provider; replies are taken in order (strings or exceptions)."""

    id = "scripted"
    name = "Scripted model"

    def __init__(self, replies: list[str | Exception], *, usage: tuple[int, int] = (100, 50)) -> None:
        self.replies = list(replies)
        self.usage = usage
        self.calls: list[list[Message]] = []

    async def complete(self, messages: list[Message], *, model: str | None = None, **_: Any) -> Completion:
        self.calls.append(list(messages))
        if not self.replies:
            raise AssertionError("ScriptedProvider ran out of replies")
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return Completion(
            text=reply, model=model or "scripted-1", input_tokens=self.usage[0], output_tokens=self.usage[1]
        )


@pytest.fixture
def scripted(monkeypatch: pytest.MonkeyPatch) -> Callable[[list[str | Exception]], ScriptedProvider]:
    def install(replies: list[str | Exception]) -> ScriptedProvider:
        provider = ScriptedProvider(replies)
        for module in ("mcpforge_generator.ai.spec", "mcpforge_generator.ai.assist"):
            monkeypatch.setattr(
                importlib.import_module(module), "resolve", lambda _p=None, _m=None: (provider, "scripted-1")
            )
        return provider

    return install
