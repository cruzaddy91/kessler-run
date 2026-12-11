"""Records for the gameplay data lake (Phase 3b) and the sinks that deliver them.

Intent. The API describes what happened as flat, versioned, privacy-safe records and hands them to a
sink. In production the sink is a Firehose delivery stream that writes Parquet to S3. Delivery is
best effort and never part of a request's outcome: a failing sink is logged and the player never
sees it. Nothing a player typed ever reaches a record, and neither does a session id or an address.

Two kinds of record share one table, told apart by ``kind``:

    client_event   what the browser reported (screen_view, run_start, submit_failed)
    run_verified   a run the server replayed and accepted, with the numbers the replay produced

``COLUMNS`` must equal analytics/schema/events_v1.json and the Glue table in infra/lake. A test keeps
the three identical.
"""

from __future__ import annotations

import json
import logging
import uuid
from typing import Any, Protocol

from .config import Settings

log = logging.getLogger("kessler_api.lake")

SCHEMA_VERSION = 1

#: Column name to Glue type, in table order.
COLUMNS: dict[str, str] = {
    "event_id": "string",
    "schema_version": "int",
    "kind": "string",
    "occurred_ms": "bigint",
    "event_name": "string",
    "screen": "string",
    "mode": "string",
    "code": "string",
    "run_id": "string",
    "ranked": "boolean",
    "score": "int",
    "wave": "int",
    "ticks": "int",
    "thrust_ticks": "int",
    "fire_ticks": "int",
    "turn_ticks": "int",
    "replay_ms": "double",
}

Record = dict[str, Any]


def _record(kind: str, now_ms: int, **fields: Any) -> Record:
    """A record with its envelope. Fields that are None are left out, which Parquet stores as null."""
    out: Record = {
        "event_id": uuid.uuid4().hex,
        "schema_version": SCHEMA_VERSION,
        "kind": kind,
        "occurred_ms": now_ms,
    }
    for k, v in fields.items():
        if k not in COLUMNS:
            raise KeyError(f"{k} is not a lake column")
        if v is not None:
            out[k] = v
    return out


def client_event_record(now_ms: int, *, name: str, screen: str | None, mode: str | None, code: str | None) -> Record:
    return _record("client_event", now_ms, event_name=name, screen=screen, mode=mode, code=code)


def run_verified_record(
    now_ms: int,
    *,
    run_id: str,
    ranked: bool,
    score: int,
    wave: int,
    ticks: int,
    mix: dict[str, int],
    replay_ms: float,
) -> Record:
    return _record(
        "run_verified",
        now_ms,
        run_id=run_id,
        ranked=ranked,
        score=score,
        wave=wave,
        ticks=ticks,
        thrust_ticks=mix["thrust"],
        fire_ticks=mix["fire"],
        turn_ticks=mix["turn"],
        replay_ms=replay_ms,
    )


class Sink(Protocol):
    def put(self, record: Record) -> None:
        """Deliver one record. Must never raise."""
        ...


class NullSink:
    """Used when no stream is configured, which is every local run and every test by default."""

    def put(self, record: Record) -> None:
        return None


class ListSink:
    """Keeps records in memory, for tests."""

    def __init__(self) -> None:
        self.records: list[Record] = []

    def put(self, record: Record) -> None:
        self.records.append(record)


class FirehoseSink:
    """One ``PutRecord`` per record, as a line of JSON. Firehose batches them into Parquet files.

    Short timeouts and one retry keep a slow or failing Firehose from holding up a request. Any
    failure is logged as ``lake_put_failed`` and swallowed.
    """

    def __init__(self, stream: str, client: Any | None = None, region: str = "us-east-1") -> None:
        self.stream = stream
        if client is None:
            import boto3
            from botocore.config import Config

            client = boto3.client(
                "firehose",
                region_name=region,
                config=Config(connect_timeout=1, read_timeout=2, retries={"max_attempts": 2, "mode": "standard"}),
            )
        self.client = client

    def put(self, record: Record) -> None:
        try:
            data = (json.dumps(record, separators=(",", ":")) + "\n").encode()
            self.client.put_record(DeliveryStreamName=self.stream, Record={"Data": data})
        except Exception as e:
            log.warning("lake put failed", extra={"event": "lake_put_failed", "error": type(e).__name__})


def build_sink(settings: Settings) -> Sink:
    if settings.lake_stream:
        return FirehoseSink(settings.lake_stream, region=settings.region)
    return NullSink()
