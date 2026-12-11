"""In-memory repository for local development and tests. One process, one lock, no persistence."""

from __future__ import annotations

import copy
import threading

from .. import stats
from .base import Run, Session, SessionConflictError


class MemoryRepository:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._sessions: dict[str, Session] = {}
        self._runs: dict[str, Run] = {}
        self._counters: dict[str, int] = {}

    def put_session(self, session: Session) -> None:
        with self._lock:
            self._sessions[session.session_id] = copy.copy(session)

    def get_session(self, session_id: str) -> Session | None:
        with self._lock:
            s = self._sessions.get(session_id)
            return copy.copy(s) if s else None

    def commit_run(self, run: Run, now: int) -> None:
        with self._lock:
            s = self._sessions.get(run.session_id)
            if s is None or s.run_id is not None or s.expires_at <= now or run.run_id in self._runs:
                raise SessionConflictError(run.session_id)
            s.run_id = run.run_id
            self._runs[run.run_id] = copy.deepcopy(run)
            for k, v in _run_deltas(run).items():
                self._counters[k] = self._counters.get(k, 0) + v

    def get_run(self, run_id: str) -> Run | None:
        with self._lock:
            r = self._runs.get(run_id)
            return copy.deepcopy(r) if r else None

    def top_runs(self, limit: int) -> list[Run]:
        with self._lock:
            ranked = [r for r in self._runs.values() if r.ranked]
        ranked.sort(key=lambda r: (-r.score, r.created_ms))
        out = []
        for r in ranked[:limit]:
            summary = copy.copy(r)
            summary.inputs = []
            out.append(summary)
        return out

    def get_counters(self) -> dict[str, int]:
        with self._lock:
            return dict(self._counters)


def _run_deltas(run: Run) -> dict[str, int]:
    return stats.deltas(
        ranked=run.ranked, ticks=run.ticks, score=run.score, wave=run.wave, created_ms=run.created_ms, pairs=run.inputs
    )
