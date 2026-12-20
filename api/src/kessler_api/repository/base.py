"""The storage contract. The service talks only to this protocol, never to a database client.

Two implementations exist. ``MemoryRepository`` backs local development and most tests;
``DynamoRepository`` backs production (ADR 0005). The shared test suite runs against both.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Protocol


@dataclass
class Session:
    session_id: str
    seed: int
    created_at: int
    """Epoch seconds."""
    expires_at: int
    """Epoch seconds. A session cannot be used to submit a run after this time."""
    race_run_id: str | None = None
    run_id: str | None = None
    """Set once, atomically, when a run is accepted for this session."""


@dataclass
class Run:
    run_id: str
    session_id: str
    seed: int
    name: str
    score: int
    wave: int
    ticks: int
    final_hash: str
    inputs_digest: str
    created_ms: int
    ranked: bool
    race_run_id: str | None = None
    inputs: list[list[int]] = field(default_factory=list)
    """Canonical RLE pairs. Empty when loaded from the leaderboard index, which does not project them."""
    bot_score: int | None = None
    """0 to 100 (botscore.py). None when the run had too little input to judge, predates Phase 4d, or
    was loaded from the leaderboard index."""


class SessionConflictError(Exception):
    """The session was already consumed, has expired, or no longer exists."""


class Repository(Protocol):
    def put_session(self, session: Session) -> None: ...

    def get_session(self, session_id: str) -> Session | None: ...

    def commit_run(self, run: Run, now: int) -> None:
        """Mark the run's session consumed and store the run, both or neither.

        Raises SessionConflictError when the session is missing, expired at ``now``, or already consumed.
        """
        ...

    def get_run(self, run_id: str) -> Run | None: ...

    def top_runs(self, limit: int) -> list[Run]:
        """Ranked runs, best score first; ties go to the earlier run."""
        ...

    def get_counters(self) -> dict[str, int]:
        """The running statistics counters (see stats.py). Empty before the first verified run."""
        ...
