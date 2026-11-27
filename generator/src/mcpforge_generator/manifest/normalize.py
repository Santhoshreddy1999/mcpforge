from __future__ import annotations

from urllib.parse import urlparse

from .models import (
    Approval,
    HttpHandler,
    LlmHandler,
    Manifest,
    RestIntegration,
    ToolAnnotationsSpec,
)
from .naming import humanize


def normalize(manifest: Manifest) -> Manifest:
    """Return a copy with derived defaults filled in.

    Normalization is idempotent and never weakens a safety setting: write tools without an
    explicit approval decision become ``pending`` (and are therefore not registered).
    """
    m = manifest.model_copy(deep=True)
    for integ in m.integrations:
        if isinstance(integ, RestIntegration) and not integ.allowed_hosts:
            host = urlparse(integ.base_url).hostname
            if host:
                integ.allowed_hosts = [host]
    for tool in m.tools:
        if not tool.title:
            tool.title = humanize(tool.name)
        if tool.requires_approval and tool.approval.status == "not_required":
            tool.approval = Approval(status="pending")
        if not tool.requires_approval and tool.approval.status == "pending":
            tool.approval = Approval(status="not_required")
        ann = tool.annotations or ToolAnnotationsSpec()
        if ann.read_only_hint is None:
            ann.read_only_hint = tool.operation == "read"
        if ann.destructive_hint is None:
            ann.destructive_hint = tool.operation == "destructive"
        if ann.idempotent_hint is None:
            ann.idempotent_hint = tool.operation == "read"
        if ann.open_world_hint is None:
            ann.open_world_hint = isinstance(tool.handler, (HttpHandler, LlmHandler))
        tool.annotations = ann
    for res in m.resources:
        if not res.title:
            res.title = humanize(res.name)
    for prompt in m.prompts:
        if not prompt.title:
            prompt.title = humanize(prompt.name)
    return m
