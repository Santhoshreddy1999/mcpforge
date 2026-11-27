"""AI layer: provider abstraction, natural-language spec workflow and the assistant tasks."""

from .assist import TASK_NAMES, AssistError, AssistResult, assist
from .drafter import draft_manifest
from .providers import PROVIDERS, ProviderError, list_providers, resolve
from .spec import SpecError, SpecResult, generate_spec, harden

__all__ = [
    "PROVIDERS",
    "TASK_NAMES",
    "AssistError",
    "AssistResult",
    "ProviderError",
    "SpecError",
    "SpecResult",
    "assist",
    "draft_manifest",
    "generate_spec",
    "harden",
    "list_providers",
    "resolve",
]
