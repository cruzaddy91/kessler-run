"""Request and response bodies. Pydantic validates every field before any handler runs."""

from __future__ import annotations

import re
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictInt, field_validator

from .config import DEFAULT_MAX_TICKS

SESSION_ID_PATTERN = r"^[A-Za-z0-9_-]{24}$"
RUN_ID_PATTERN = r"^[A-Za-z0-9_-]{16}$"
HASH_PATTERN = r"^[0-9a-f]{8}$"
NAME_MAX = 16
# ASCII letters and digits, space, and a few symbols that are safe in any context. ASCII only, so
# no look-alike Unicode letters and no control or direction-override characters.
NAME_RE = re.compile(r"^[A-Za-z0-9 ._!?-]{1,16}$")

Bits = Annotated[StrictInt, Field(ge=0, le=31)]
Count = Annotated[StrictInt, Field(ge=1, le=DEFAULT_MAX_TICKS)]


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", populate_by_name=True)


class SessionCreate(_Strict):
    race_run_id: str | None = Field(
        default=None,
        alias="raceRunId",
        pattern=RUN_ID_PATTERN,
        description="Race this run's ghost. The session gets the ghost's seed, and the result is not ranked.",
    )


class GhostSummary(BaseModel):
    run_id: str = Field(serialization_alias="runId")
    name: str
    score: int
    wave: int
    ticks: int


class SessionOut(BaseModel):
    session_id: str = Field(serialization_alias="sessionId")
    seed: int = Field(description="Unsigned 32-bit seed chosen by the server.")
    expires_at: str = Field(serialization_alias="expiresAt", description="ISO 8601 UTC time the session expires.")
    max_ticks: int = Field(serialization_alias="maxTicks", description="Longest run the server will verify.")
    race: GhostSummary | None = None


class RunSubmit(_Strict):
    session_id: str = Field(alias="sessionId", pattern=SESSION_ID_PATTERN)
    name: str = Field(min_length=1, max_length=64, description="Display name. Letters, digits, space, and . _ ! ? -")
    ticks: StrictInt = Field(ge=1, le=DEFAULT_MAX_TICKS, description="Claimed number of ticks played.")
    score: StrictInt = Field(ge=0, description="Claimed score. Accepted only if the replay reproduces it.")
    final_hash: str = Field(alias="finalHash", pattern=HASH_PATTERN, description="Claimed final state hash.")
    inputs: list[tuple[Bits, Count]] = Field(
        min_length=1,
        max_length=DEFAULT_MAX_TICKS,
        description="Run-length encoded input, [bits, count] pairs, in the golden fixture format.",
    )
    pilot: Literal["human", "ai"] = Field(
        default="human",
        description="Who flew the run. The client marks AI pilot runs, and the server refuses them (ADR 0010).",
    )

    @field_validator("name")
    @classmethod
    def _allowlisted(cls, v: str) -> str:
        v = v.strip()
        if not NAME_RE.fullmatch(v):
            raise ValueError(f"name must be 1 to {NAME_MAX} characters from letters, digits, space, and . _ ! ? -")
        return v


class RaceResult(BaseModel):
    run_id: str = Field(serialization_alias="runId")
    name: str
    score: int
    beat: bool = Field(description="True when this run scored more than the ghost.")


class RunOut(BaseModel):
    run_id: str = Field(serialization_alias="runId")
    name: str
    score: int
    wave: int
    ticks: int
    ranked: bool = Field(description="Ghost races replay a known seed, so they are verified but not ranked.")
    rank: int | None = Field(description="Position on the leaderboard when in the top 100, else null.")
    created_at: str = Field(serialization_alias="createdAt")
    race: RaceResult | None = None


class LeaderboardEntry(BaseModel):
    rank: int
    run_id: str = Field(serialization_alias="runId")
    name: str
    score: int
    wave: int
    ticks: int
    created_at: str = Field(serialization_alias="createdAt")


class LeaderboardOut(BaseModel):
    entries: list[LeaderboardEntry]


class GhostOut(BaseModel):
    run_id: str = Field(serialization_alias="runId")
    name: str
    seed: int
    score: int
    wave: int
    ticks: int
    inputs: list[tuple[int, int]]


class ErrorDetail(BaseModel):
    code: str = Field(description="Stable machine-readable code, for example session_expired.")
    message: str
    request_id: str = Field(serialization_alias="requestId")
    details: list[dict[str, object]] | None = None


class ErrorOut(BaseModel):
    error: ErrorDetail


class WaveBucket(BaseModel):
    wave: int
    runs: int = Field(description="Verified runs that ended on this wave. The last bucket, 50, means 50 or more.")


class DayBucket(BaseModel):
    date: str = Field(description="UTC calendar day, YYYY-MM-DD.")
    runs: int


class InputShare(BaseModel):
    thrust: float = Field(description="Share of all verified ticks with thrust held, 0 to 1.")
    fire: float
    turn: float


class StatsOut(BaseModel):
    schema_version: int = Field(serialization_alias="schemaVersion")
    runs: int
    ranked_runs: int = Field(serialization_alias="rankedRuns")
    race_runs: int = Field(serialization_alias="raceRuns")
    total_ticks: int = Field(serialization_alias="totalTicks")
    average_score: int = Field(serialization_alias="averageScore")
    average_ticks: int = Field(serialization_alias="averageTicks")
    best_score: int = Field(serialization_alias="bestScore")
    input_share: InputShare = Field(serialization_alias="inputShare")
    waves: list[WaveBucket]
    daily: list[DayBucket] = Field(description="The last 14 UTC days, oldest first, zero-filled.")


EVENT_NAMES = ("screen_view", "run_start", "submit_failed")
SCREENS = ("title", "board", "stats", "over")
RUN_MODES = ("solo", "race")


class ClientEvent(_Strict):
    """One client event. Every field is allowlisted, so the log can never carry free text."""

    name: str = Field(pattern="^(" + "|".join(EVENT_NAMES) + ")$")
    screen: str | None = Field(default=None, pattern="^(" + "|".join(SCREENS) + ")$")
    mode: str | None = Field(default=None, pattern="^(" + "|".join(RUN_MODES) + ")$")
    code: str | None = Field(default=None, pattern=r"^[a-z_]{1,32}$")


class EventBatch(_Strict):
    schema_version: StrictInt = Field(
        alias="schemaVersion", ge=1, le=1, description="Event schema version. Only 1 exists."
    )
    events: list[ClientEvent] = Field(min_length=1, max_length=20)
