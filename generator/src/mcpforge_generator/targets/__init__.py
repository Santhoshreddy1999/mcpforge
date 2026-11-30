"""Code generation targets, keyed by ``runtime.language``."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

from ..codegen.files import FileSet
from .base import GenerateOptions, ProjectInfo
from .common import LanguageProfile


@dataclass(frozen=True)
class Target:
    language: str
    generate: Callable[[ProjectInfo], FileSet]
    profile: Callable[[ProjectInfo], LanguageProfile]


def _targets() -> dict[str, Target]:
    from . import python, typescript

    return {
        "python": Target("python", python.generate, python.profile),
        "typescript": Target("typescript", typescript.generate, typescript.profile),
    }


def get_target(language: str) -> Target:
    targets = _targets()
    if language not in targets:
        raise UnsupportedTargetError(language, sorted(targets))
    return targets[language]


def available_targets() -> list[str]:
    return sorted(_targets())


class UnsupportedTargetError(ValueError):
    def __init__(self, language: str, available: list[str]) -> None:
        super().__init__(f"No generator for runtime language {language!r}. Available: {', '.join(available)}.")
        self.language = language
        self.available = available


__all__ = ["GenerateOptions", "ProjectInfo", "Target", "UnsupportedTargetError", "available_targets", "get_target"]
