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
from collections.abc import Sequence
from datetime import UTC, datetime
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
    "bot_score": "int",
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
    bot_score: int | None,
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
        bot_score=bot_score,
    )


class Sink(Protocol):
    def put(self, record: Record) -> None:
        """Deliver one record. Must never raise."""
        ...

    def put_many(self, records: Sequence[Record]) -> None:
        """Deliver several records from one request. Must never raise."""
        ...


class NullSink:
    """Used when nothing is configured, which is every local run and every test by default."""

    def put(self, record: Record) -> None:
        return None

    def put_many(self, records: Sequence[Record]) -> None:
        return None


class ListSink:
    """Keeps records in memory, for tests."""

    def __init__(self) -> None:
        self.records: list[Record] = []

    def put(self, record: Record) -> None:
        self.records.append(record)

    def put_many(self, records: Sequence[Record]) -> None:
        self.records.extend(records)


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

    def put_many(self, records: Sequence[Record]) -> None:
        for r in records:
            self.put(r)

    def put(self, record: Record) -> None:
        try:
            data = (json.dumps(record, separators=(",", ":")) + "\n").encode()
            self.client.put_record(DeliveryStreamName=self.stream, Record={"Data": data})
        except Exception as e:
            log.warning("lake put failed", extra={"event": "lake_put_failed", "error": type(e).__name__})


class S3Sink:
    """Writes records straight to S3 as newline-delimited JSON, with no Firehose in between.

    Intent. The interim path for an AWS account whose plan does not include Firehose. One object per
    call, so a request that reports several events makes one ``PutObject``. Keys are
    ``events-raw/dt=YYYY-MM-DD/<id>.json`` by the record's own UTC day, the layout the Glue table
    ``events_raw`` projects. Same records and columns as the Firehose path, so dbt reads either.
    Every failure is logged as ``lake_put_failed`` and swallowed.
    """

    PREFIX = "events-raw"

    def __init__(self, bucket: str, client: Any | None = None, region: str = "us-east-1") -> None:
        self.bucket = bucket
        if client is None:
            import boto3
            from botocore.config import Config

            client = boto3.client(
                "s3",
                region_name=region,
                config=Config(connect_timeout=1, read_timeout=2, retries={"max_attempts": 2, "mode": "standard"}),
            )
        self.client = client

    @staticmethod
    def key(record: Record, object_id: str) -> str:
        day = datetime.fromtimestamp(record["occurred_ms"] / 1000, UTC).strftime("%Y-%m-%d")
        return f"{S3Sink.PREFIX}/dt={day}/{object_id}.json"

    def put(self, record: Record) -> None:
        self.put_many([record])

    def put_many(self, records: Sequence[Record]) -> None:
        if not records:
            return
        try:
            # One object per UTC day present in the batch, so a partition never holds another day's rows.
            by_day: dict[str, list[Record]] = {}
            for r in records:
                by_day.setdefault(self.key(r, ""), []).append(r)
            for prefix_key, group in by_day.items():
                body = "".join(json.dumps(r, separators=(",", ":")) + "\n" for r in group).encode()
                key = prefix_key.removesuffix(".json") + uuid.uuid4().hex + ".json"
                self.client.put_object(Bucket=self.bucket, Key=key, Body=body, ContentType="application/x-ndjson")
        except Exception as e:
            log.warning("lake put failed", extra={"event": "lake_put_failed", "error": type(e).__name__})


def build_sink(settings: Settings) -> Sink:
    """Firehose when a stream is set (the target path), else S3 when a bucket is set, else nothing."""
    if settings.lake_stream:
        return FirehoseSink(settings.lake_stream, region=settings.region)
    if settings.lake_bucket:
        return S3Sink(settings.lake_bucket, region=settings.region)
    return NullSink()
