"""wHACKiest Developer Toolkit — Intelligent Commit Classification & Personalized README Generation.

Reusable, zero-dependency Python 3 package designed to drop into any Git repository:
- Git hooks (pre-commit, prepare-commit-msg, commit-msg) enforcing and suggesting
  wHACKiest commit messages from actual staged diffs.
- Adaptive README analyzer & generator for GitHub Actions and local CLI use.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

__version__ = "1.0.0"


@dataclass(frozen=True)
class CommitCategory:
    prefix: str
    purpose: str
    example: str


COMMIT_CATEGORIES: tuple[CommitCategory, ...] = (
    CommitCategory("whack", "New features", "whack: add google login"),
    CommitCategory("unbreak", "Bug fixes", "unbreak: resolve API timeout issue"),
    CommitCategory("polish", "UI/UX improvements", "polish: improve dashboard layout"),
    CommitCategory("brainwave", "AI/ML implementations", "brainwave: implement prediction pipeline"),
    CommitCategory("experiment", "Experiments and prototypes", "experiment: prototype adaptive graph layout"),
    CommitCategory("blueprint", "Architecture and refactoring", "blueprint: extract database session layer"),
    CommitCategory("scribble", "Documentation", "scribble: update installation guide"),
    CommitCategory("tune", "Performance improvements", "tune: batch bulk inserts for health sync"),
    CommitCategory("checkpoint", "Testing and validation", "checkpoint: add unit tests for auth guard"),
)

CATEGORY_MAP: dict[str, CommitCategory] = {c.prefix: c for c in COMMIT_CATEGORIES}
VALID_PREFIXES: tuple[str, ...] = tuple(c.prefix for c in COMMIT_CATEGORIES)

COMMIT_MESSAGE_PATTERN = re.compile(
    r"^(?P<prefix>" + "|".join(VALID_PREFIXES) + r"):\s+(?P<description>\S.+)$"
)

# Companion categories commonly modified alongside a primary code change without
# making the commit improperly "mixed" (e.g. adding a feature + its tests/docs).
COMPANION_PREFIXES: frozenset[str] = frozenset({"checkpoint", "scribble"})
