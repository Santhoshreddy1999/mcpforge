"""Shared fixtures for runtime tests."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from mcpforge_runtime.app import create_app
from mcpforge_runtime.settings import Settings


@pytest.fixture()
def settings() -> Settings:
    return Settings(internal_token=None, driver="docker")


@pytest.fixture()
def settings_with_token() -> Settings:
    return Settings(internal_token="test-secret-token", driver="docker")


@pytest.fixture()
def client(settings: Settings) -> TestClient:
    app = create_app(settings)
    return TestClient(app)


@pytest.fixture()
def authed_client(settings_with_token: Settings) -> TestClient:
    app = create_app(settings_with_token)
    return TestClient(app)
