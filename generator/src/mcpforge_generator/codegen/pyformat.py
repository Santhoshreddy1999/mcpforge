"""Formats generated Python with the pinned ruff release so output is stable and idiomatic."""

from __future__ import annotations

import logging
import shutil
import subprocess
import tempfile
from pathlib import Path

from .files import FileSet

log = logging.getLogger(__name__)


def ruff_binary() -> str | None:
    try:
        from ruff.__main__ import find_ruff_bin

        return find_ruff_bin()
    except (ImportError, FileNotFoundError):
        return shutil.which("ruff")


def format_python(
    files: FileSet,
    *,
    first_party: str,
    exclude: tuple[str, ...] = (),
    line_length: int = 120,
    target_version: str = "py312",
) -> bool:
    """Sort imports and apply ``ruff format`` to every ``.py`` file in place, except paths under ``exclude``.

    Files ruff cannot parse are left untouched, so the result is never worse than the input.
    Returns False when ruff is unavailable.
    """
    sources = [f for f in files if f.path.endswith(".py") and not f.path.startswith(exclude)]
    if not sources:
        return True
    ruff = ruff_binary()
    if ruff is None:
        log.warning("ruff is not installed; generated Python is left unformatted")
        return False
    with tempfile.TemporaryDirectory(prefix="mcpforge-format-") as tmp:
        root = Path(tmp)
        config = root / "ruff.toml"
        config.write_text(
            f'line-length = {line_length}\ntarget-version = "{target_version}"\n'
            f'[lint]\nselect = ["I"]\n[lint.isort]\nknown-first-party = ["{first_party}"]\n'
        )
        for f in sources:
            target = root / f.path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(f.content, encoding="utf-8")
        common = ["--quiet", "--no-cache", "--config", str(config)]
        for command in (["check", "--fix", "--exit-zero", *common], ["format", *common]):
            proc = subprocess.run([ruff, *command, "."], cwd=root, capture_output=True, text=True, timeout=120)
            if proc.returncode not in (0, 1):
                log.warning("ruff %s reported problems: %s", command[0], proc.stderr.strip()[:2000])
        for f in sources:
            files.replace(f.path, (root / f.path).read_text(encoding="utf-8"))
    return True
