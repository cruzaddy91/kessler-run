"""Use cases: issue a session, verify and store a run, read the leaderboard and ghosts.

Trust model (ADR 0004). The client is never trusted. The server picks the seed, so a player cannot
search for an easy field. The client sends only its input log and its claims (ticks, score, final
hash). The server replays the log in kessler_sim and accepts the run only when the replay reproduces
every claim and the run ends in game over on its last tick.
"""

from __future__ import annotations

import logging
import secrets
import time
from collections.abc import Callable
from datetime import UTC, datetime

from kessler_sim import hash_hex, replay

from . import codec, lake, stats
from .botscore import bot_score
from .config import Settings
from .errors import ApiError
from .models import (
    EventBatch,
    GhostOut,
    GhostSummary,
    LeaderboardEntry,
    LeaderboardOut,
    RaceResult,
    RunOut,
    RunSubmit,
    SessionOut,
    StatsOut,
)
from .repository import Repository, Run, Session, SessionConflictError

log = logging.getLogger("kessler_api.service")

RANK_WINDOW = 100
# The only accepted event schema. EventBatch validates the client's value to exactly this, so the log
# carries the constant rather than echoing client input.
EVENT_SCHEMA_VERSION = 1


def iso(epoch_seconds: float) -> str:
    return datetime.fromtimestamp(epoch_seconds, UTC).isoformat(timespec="seconds").replace("+00:00", "Z")


class Service:
    def __init__(
        self,
        repo: Repository,
        settings: Settings,
        clock: Callable[[], float] = time.time,
        seed_source: Callable[[], int] | None = None,
        sink: lake.Sink | None = None,
    ) -> None:
        self.repo = repo
        self.settings = settings
        self.clock = clock
        self.sink: lake.Sink = sink if sink is not None else lake.build_sink(settings)
        if seed_source is not None:
            self._seed = seed_source
        elif settings.fixed_seed is not None:
            fixed = settings.fixed_seed
            self._seed = lambda: fixed
        else:
            self._seed = lambda: secrets.randbits(32)

    # --- Sessions -------------------------------------------------------------------------------

    def create_session(self, race_run_id: str | None) -> SessionOut:
        now = int(self.clock())
        race: GhostSummary | None = None
        seed = self._seed()
        if race_run_id is not None:
            ghost = self.repo.get_run(race_run_id)
            if ghost is None:
                raise ApiError(404, "run_not_found", "No run has that id.")
            seed = ghost.seed
            race = GhostSummary(
                run_id=ghost.run_id, name=ghost.name, score=ghost.score, wave=ghost.wave, ticks=ghost.ticks
            )
        session = Session(
            session_id=secrets.token_urlsafe(18),
            seed=seed,
            created_at=now,
            expires_at=now + self.settings.session_ttl_seconds,
            race_run_id=race_run_id,
        )
        self.repo.put_session(session)
        return SessionOut(
            session_id=session.session_id,
            seed=seed,
            expires_at=iso(session.expires_at),
            max_ticks=self.settings.max_ticks,
            race=race,
        )

    # --- Runs -------------------------------------------------------------------------------------

    def submit_run(self, body: RunSubmit) -> tuple[RunOut, bool]:
        """Verify and store a run. Returns the result and whether it was newly created."""
        # AI pilot runs are never ranked or stored (ADR 0010). Refused before any lookup or replay.
        if body.pilot == "ai":
            raise ApiError(403, "ai_run_refused", "Runs flown by the AI pilot are never ranked.")
        now = int(self.clock())
        session = self.repo.get_session(body.session_id)
        if session is None:
            raise ApiError(404, "session_not_found", "No session has that id, or it expired long ago.")

        pairs = codec.canonical(body.inputs)
        digest = codec.digest(session.seed, pairs)

        if session.run_id is not None:
            return self._replayed_submission(session, digest, body.name), False
        if session.expires_at <= now:
            raise ApiError(410, "session_expired", "The session expired before the run was submitted.")

        total = sum(c for _, c in pairs)
        if total > self.settings.max_ticks:
            raise ApiError(422, "run_too_long", f"Runs longer than {self.settings.max_ticks} ticks are not verified.")
        if total != body.ticks:
            raise ApiError(422, "tick_count_mismatch", "The input log does not add up to the claimed tick count.")

        started = time.perf_counter()
        result = replay(session.seed, pairs, stop_at_game_over=True)
        replay_ms = round((time.perf_counter() - started) * 1000, 1)
        problem = None
        if not result.game_over:
            problem = ("run_not_finished", "The replay did not reach game over. Only finished runs are accepted.")
        elif result.ticks != total:
            problem = ("trailing_input", "The replay reached game over before the input log ended.")
        elif result.score != body.score or hash_hex(result.final_hash) != body.final_hash:
            problem = ("verification_failed", "The replay did not reproduce the claimed score and final state.")
        if problem:
            log.info(
                "run rejected",
                extra={"event": "run_rejected", "code": problem[0], "ticks": total, "replayMs": replay_ms},
            )
            raise ApiError(422, *problem)

        ranked = session.race_run_id is None
        # Recorded for analysis only. It never rejects a run, moves its rank, or appears in a response.
        suspicion = bot_score(pairs)
        run = Run(
            run_id=secrets.token_urlsafe(12),
            session_id=session.session_id,
            seed=session.seed,
            name=body.name,
            score=result.score,
            wave=result.state.wave,
            ticks=total,
            final_hash=body.final_hash,
            inputs_digest=digest,
            created_ms=int(self.clock() * 1000),
            ranked=ranked,
            race_run_id=session.race_run_id,
            inputs=pairs,
            bot_score=suspicion,
        )
        try:
            self.repo.commit_run(run, now)
        except SessionConflictError:
            # Another request for this session won the race, or it expired in between. Re-read and
            # answer as if this request had arrived second.
            fresh = self.repo.get_session(session.session_id)
            if fresh is not None and fresh.run_id is not None:
                return self._replayed_submission(fresh, digest, body.name), False
            raise ApiError(410, "session_expired", "The session expired before the run was submitted.") from None
        log.info(
            "run verified",
            extra={
                "event": "run_verified",
                "runId": run.run_id,
                "ticks": total,
                "score": run.score,
                "ranked": ranked,
                "replayMs": replay_ms,
                "botScore": suspicion,
            },
        )
        self.sink.put(
            lake.run_verified_record(
                run.created_ms,
                run_id=run.run_id,
                ranked=ranked,
                score=run.score,
                wave=run.wave,
                ticks=total,
                mix=stats.input_mix(pairs),
                replay_ms=replay_ms,
                bot_score=suspicion,
            )
        )
        return self._run_out(run), True

    def _replayed_submission(self, session: Session, digest: str, name: str) -> RunOut:
        assert session.run_id is not None
        run = self.repo.get_run(session.run_id)
        if run is None or run.inputs_digest != digest or run.name != name:
            raise ApiError(409, "session_used", "This session already has a different run.")
        return self._run_out(run)

    def _run_out(self, run: Run) -> RunOut:
        rank = None
        if run.ranked:
            for i, r in enumerate(self.repo.top_runs(RANK_WINDOW)):
                if r.run_id == run.run_id:
                    rank = i + 1
                    break
        race = None
        if run.race_run_id:
            ghost = self.repo.get_run(run.race_run_id)
            if ghost is not None:
                race = RaceResult(run_id=ghost.run_id, name=ghost.name, score=ghost.score, beat=run.score > ghost.score)
        return RunOut(
            run_id=run.run_id,
            name=run.name,
            score=run.score,
            wave=run.wave,
            ticks=run.ticks,
            ranked=run.ranked,
            rank=rank,
            created_at=iso(run.created_ms / 1000),
            race=race,
        )

    # --- Reads ------------------------------------------------------------------------------------

    def leaderboard(self, limit: int) -> LeaderboardOut:
        return LeaderboardOut(
            entries=[
                LeaderboardEntry(
                    rank=i + 1,
                    run_id=r.run_id,
                    name=r.name,
                    score=r.score,
                    wave=r.wave,
                    ticks=r.ticks,
                    created_at=iso(r.created_ms / 1000),
                )
                for i, r in enumerate(self.repo.top_runs(limit))
            ]
        )

    def ghost(self, run_id: str) -> GhostOut:
        run = self.repo.get_run(run_id)
        if run is None:
            raise ApiError(404, "run_not_found", "No run has that id.")
        return GhostOut(
            run_id=run.run_id,
            name=run.name,
            seed=run.seed,
            score=run.score,
            wave=run.wave,
            ticks=run.ticks,
            inputs=[(b, c) for b, c in run.inputs],
        )

    # --- Statistics and client events --------------------------------------------------------------

    def stats(self) -> StatsOut:
        top = self.repo.top_runs(1)
        body = stats.summarize(self.repo.get_counters(), self.clock(), top[0].score if top else 0)
        return StatsOut.model_validate(body)

    def record_events(self, batch: EventBatch) -> None:
        """Send each event to the lake and also write it as one JSON log line, so a lake outage loses nothing."""
        now_ms = int(self.clock() * 1000)
        self.sink.put_many(
            [
                lake.client_event_record(now_ms, name=e.name, screen=e.screen, mode=e.mode, code=e.code)
                for e in batch.events
            ]
        )
        for e in batch.events:
            log.info(
                "client event",
                extra={
                    "event": "client_event",
                    "schemaVersion": EVENT_SCHEMA_VERSION,
                    "eventName": _log_safe(e.name),
                    "screen": _log_safe(e.screen),
                    "mode": _log_safe(e.mode),
                    "code": _log_safe(e.code),
                },
            )


def _log_safe(value: str | None) -> str | None:
    """Defense in depth for log lines. Models already allowlist these fields; this keeps a future
    loosening of a pattern from ever letting a line break or a stray character into the log."""
    if value is None:
        return None
    # The explicit replace calls are the form CodeQL recognizes as a log-injection sanitizer.
    stripped = value.replace("\r", "").replace("\n", "")
    return "".join(ch for ch in stripped if ch.isascii() and (ch.isalnum() or ch == "_"))[:32]
