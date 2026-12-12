"""Settings read from the environment once at start-up. No secrets live here."""

from __future__ import annotations

import os
from dataclasses import dataclass

TICK_HZ = 60

#: Longest run the verifier replays. 20 minutes of play. ADR 0004 sizes it against the benchmark.
DEFAULT_MAX_TICKS = 20 * 60 * TICK_HZ
#: A session must be used within this time. Long enough for a capped run plus generous pauses.
DEFAULT_SESSION_TTL_SECONDS = 6 * 60 * 60
#: Consumed sessions stay readable this much longer, so a retried submission stays idempotent.
IDEMPOTENCY_GRACE_SECONDS = 24 * 60 * 60
#: Largest request body. A capped run whose input changes on every tick is about 0.5 MB as JSON.
DEFAULT_MAX_BODY_BYTES = 640 * 1024


class ConfigError(ValueError):
    pass


@dataclass(frozen=True)
class Settings:
    repository: str = "memory"
    table_name: str = ""
    region: str = "us-east-1"
    max_ticks: int = DEFAULT_MAX_TICKS
    session_ttl_seconds: int = DEFAULT_SESSION_TTL_SECONDS
    max_body_bytes: int = DEFAULT_MAX_BODY_BYTES
    #: Development and end-to-end tests only. Every session gets this seed. Refused with DynamoDB.
    fixed_seed: int | None = None
    #: Firehose delivery stream for the data lake. Empty means no lake, which is the local default.
    lake_stream: str = ""
    #: S3 bucket for the interim lake path (no Firehose). Ignored when a stream is set.
    lake_bucket: str = ""

    def __post_init__(self) -> None:
        if self.repository not in ("memory", "dynamodb"):
            raise ConfigError(f"KESSLER_REPOSITORY must be memory or dynamodb, got {self.repository!r}")
        if self.repository == "dynamodb" and not self.table_name:
            raise ConfigError("KESSLER_TABLE is required with the dynamodb repository")
        if self.fixed_seed is not None and self.repository != "memory":
            raise ConfigError("KESSLER_DEV_FIXED_SEED is for local development with the memory repository only")
        if not 1 <= self.max_ticks <= DEFAULT_MAX_TICKS:
            raise ConfigError(f"KESSLER_MAX_TICKS must be in [1, {DEFAULT_MAX_TICKS}]")

    @classmethod
    def from_env(cls, env: dict[str, str] | None = None) -> Settings:
        e = os.environ if env is None else env
        fixed = e.get("KESSLER_DEV_FIXED_SEED")
        return cls(
            repository=e.get("KESSLER_REPOSITORY", "memory"),
            table_name=e.get("KESSLER_TABLE", ""),
            region=e.get("AWS_REGION", "us-east-1"),
            max_ticks=int(e.get("KESSLER_MAX_TICKS", DEFAULT_MAX_TICKS)),
            session_ttl_seconds=int(e.get("KESSLER_SESSION_TTL_SECONDS", DEFAULT_SESSION_TTL_SECONDS)),
            max_body_bytes=int(e.get("KESSLER_MAX_BODY_BYTES", DEFAULT_MAX_BODY_BYTES)),
            fixed_seed=int(fixed) & 0xFFFFFFFF if fixed else None,
            lake_stream=e.get("KESSLER_LAKE_STREAM", ""),
            lake_bucket=e.get("KESSLER_LAKE_BUCKET", ""),
        )
