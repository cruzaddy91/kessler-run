"""The data lake records: their shape, their contract with the schema file, and delivery."""

from __future__ import annotations

import json

import pytest
from conftest import IDLE, REPO_ROOT, Seeds, new_session
from fastapi.testclient import TestClient

from kessler_api import lake
from kessler_api.config import Settings
from kessler_api.lake import FirehoseSink, ListSink, NullSink

SCHEMA = json.loads((REPO_ROOT / "analytics" / "schema" / "events_v1.json").read_text())


def test_columns_match_the_schema_file_exactly() -> None:
    assert list(lake.COLUMNS.items()) == [(c["name"], c["type"]) for c in SCHEMA["columns"]]
    assert SCHEMA["version"] == lake.SCHEMA_VERSION


def _types_ok(record: dict) -> None:
    py = {"string": str, "int": int, "bigint": int, "boolean": bool, "double": float}
    assert set(record) <= set(lake.COLUMNS)
    for k, v in record.items():
        assert isinstance(v, py[lake.COLUMNS[k]]), f"{k}={v!r}"
        if lake.COLUMNS[k] != "boolean":
            assert not isinstance(v, bool)


def test_client_event_record_leaves_out_null_fields() -> None:
    r = lake.client_event_record(1_800_000_000_000, name="screen_view", screen="stats", mode=None, code=None)
    _types_ok(r)
    assert r["kind"] == "client_event" and r["event_name"] == "screen_view" and r["screen"] == "stats"
    assert "mode" not in r and "run_id" not in r and r["schema_version"] == 1


def test_event_ids_are_unique() -> None:
    ids = {
        lake.client_event_record(1, name="run_start", screen=None, mode="solo", code=None)["event_id"]
        for _ in range(50)
    }
    assert len(ids) == 50


def test_a_field_outside_the_table_is_refused() -> None:
    with pytest.raises(KeyError):
        lake._record("client_event", 1, player_name="x")


def test_verified_run_emits_one_record_with_replay_numbers(client: TestClient, sink: ListSink) -> None:
    s = new_session(client)
    r = client.post("/v1/runs", json=IDLE.body(s["sessionId"], name="SecretName"))
    assert r.status_code == 201
    [rec] = sink.records
    _types_ok(rec)
    assert rec["kind"] == "run_verified" and rec["run_id"] == r.json()["runId"]
    assert rec["score"] == IDLE.score and rec["ticks"] == IDLE.ticks and rec["ranked"] is True
    assert rec["thrust_ticks"] + rec["fire_ticks"] + rec["turn_ticks"] >= 0
    assert rec["replay_ms"] >= 0
    # Privacy. No name and no session id anywhere in what leaves the API.
    blob = json.dumps(rec)
    assert "SecretName" not in blob and s["sessionId"] not in blob


def test_retries_and_rejections_emit_nothing_more(client: TestClient, sink: ListSink) -> None:
    bad = new_session(client)
    assert client.post("/v1/runs", json=IDLE.body(bad["sessionId"], score=IDLE.score + 1)).status_code == 422
    assert sink.records == []
    s = new_session(client)
    body = IDLE.body(s["sessionId"], name="Once")
    assert client.post("/v1/runs", json=body).status_code == 201
    assert client.post("/v1/runs", json=body).status_code == 200
    assert len(sink.records) == 1


def test_ghost_races_are_recorded_as_unranked(client: TestClient, sink: ListSink, seeds: Seeds) -> None:
    first = new_session(client)
    ghost = client.post("/v1/runs", json=IDLE.body(first["sessionId"])).json()
    race = new_session(client, raceRunId=ghost["runId"])
    assert client.post("/v1/runs", json=IDLE.body(race["sessionId"], name="Racer")).status_code == 201
    assert [r["ranked"] for r in sink.records] == [True, False]


def test_client_events_reach_the_sink(client: TestClient, sink: ListSink) -> None:
    body = {
        "schemaVersion": 1,
        "events": [{"name": "screen_view", "screen": "title"}, {"name": "submit_failed", "code": "offline"}],
    }
    assert client.post("/v1/events", json=body).status_code == 204
    assert [(r["event_name"], r.get("screen"), r.get("code")) for r in sink.records] == [
        ("screen_view", "title", None),
        ("submit_failed", None, "offline"),
    ]
    for r in sink.records:
        _types_ok(r)


class _Stub:
    def __init__(self, fail: bool = False) -> None:
        self.calls: list[dict] = []
        self.fail = fail

    def put_record(self, **kw: object) -> None:
        if self.fail:
            raise RuntimeError("firehose is down")
        self.calls.append(kw)


def test_firehose_sink_sends_one_line_of_json() -> None:
    stub = _Stub()
    FirehoseSink("stream-a", client=stub).put({"event_id": "x", "score": 5})
    [call] = stub.calls
    assert call["DeliveryStreamName"] == "stream-a"
    data = call["Record"]["Data"]
    assert data.endswith(b"\n") and data.count(b"\n") == 1
    assert json.loads(data) == {"event_id": "x", "score": 5}


def test_a_failing_sink_never_fails_the_request(repo, clock, seeds) -> None:
    from kessler_api.app import create_app
    from kessler_api.service import Service

    settings = Settings()
    svc = Service(repo, settings, clock=clock, seed_source=seeds, sink=FirehoseSink("s", client=_Stub(fail=True)))
    c = TestClient(create_app(settings=settings, service=svc))
    s = new_session(c)
    assert c.post("/v1/runs", json=IDLE.body(s["sessionId"])).status_code == 201
    ev = {"schemaVersion": 1, "events": [{"name": "run_start", "mode": "solo"}]}
    assert c.post("/v1/events", json=ev).status_code == 204


def test_build_sink_follows_the_setting() -> None:
    assert isinstance(lake.build_sink(Settings()), NullSink)
    assert isinstance(lake.build_sink(Settings(lake_stream="kessler-run-events")), FirehoseSink)


def test_settings_read_the_stream_from_the_environment() -> None:
    assert Settings.from_env({"KESSLER_LAKE_STREAM": "abc"}).lake_stream == "abc"
    assert Settings.from_env({}).lake_stream == ""


class _S3Stub:
    def __init__(self, fail: bool = False) -> None:
        self.puts: list[dict] = []
        self.fail = fail

    def put_object(self, **kw: object) -> None:
        if self.fail:
            raise RuntimeError("s3 is down")
        self.puts.append(kw)


def _rec(ms: int, **extra: object) -> dict:
    return lake.client_event_record(ms, name="screen_view", screen="title", mode=None, code=None) | extra


def test_s3_sink_writes_one_ndjson_object_per_request_under_the_day() -> None:
    stub = _S3Stub()
    sink = lake.S3Sink("lake-bucket", client=stub)
    day = 1_800_000_000_000  # 2027-01-15 08:00 UTC
    sink.put_many([_rec(day), _rec(day + 1000)])
    [put] = stub.puts
    assert put["Bucket"] == "lake-bucket"
    assert put["Key"].startswith("events-raw/dt=2027-01-15/") and put["Key"].endswith(".json")
    lines = put["Body"].decode().splitlines()
    assert len(lines) == 2 and all(json.loads(x)["kind"] == "client_event" for x in lines)
    assert put["Body"].endswith(b"\n")


def test_s3_sink_splits_a_batch_that_crosses_midnight() -> None:
    stub = _S3Stub()
    just_before = 1_800_057_599_000  # 2027-01-15 23:59:59 UTC
    lake.S3Sink("b", client=stub).put_many([_rec(just_before), _rec(just_before + 2000)])
    assert sorted(p["Key"].split("/")[1] for p in stub.puts) == ["dt=2027-01-15", "dt=2027-01-16"]


def test_s3_sink_keys_are_unique_and_empty_batches_write_nothing() -> None:
    stub = _S3Stub()
    sink = lake.S3Sink("b", client=stub)
    sink.put_many([])
    sink.put(_rec(1_800_000_000_000))
    sink.put(_rec(1_800_000_000_000))
    assert len({p["Key"] for p in stub.puts}) == 2


def test_s3_sink_never_raises() -> None:
    lake.S3Sink("b", client=_S3Stub(fail=True)).put_many([_rec(1_800_000_000_000)])


def test_the_stream_wins_over_the_bucket() -> None:
    both = Settings(lake_stream="s", lake_bucket="b")
    assert isinstance(lake.build_sink(both), FirehoseSink)
    assert isinstance(lake.build_sink(Settings(lake_bucket="b")), lake.S3Sink)
    assert Settings.from_env({"KESSLER_LAKE_BUCKET": "x"}).lake_bucket == "x"


def test_client_events_in_one_request_are_one_s3_write(repo, clock, seeds) -> None:
    from kessler_api.app import create_app
    from kessler_api.service import Service

    stub = _S3Stub()
    svc = Service(repo, Settings(), clock=clock, seed_source=seeds, sink=lake.S3Sink("b", client=stub))
    c = TestClient(create_app(settings=Settings(), service=svc))
    body = {"schemaVersion": 1, "events": [{"name": "screen_view", "screen": "title"}] * 5}
    assert c.post("/v1/events", json=body).status_code == 204
    assert len(stub.puts) == 1 and len(stub.puts[0]["Body"].decode().splitlines()) == 5
