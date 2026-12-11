"""Gameplay statistics from verified runs, and the client event endpoint."""

from __future__ import annotations

import logging

from conftest import IDLE, RECKLESS, Clock, Seeds, new_session
from fastapi.testclient import TestClient

from kessler_api import stats


def submit(client: TestClient, run, name: str) -> dict:
    s = new_session(client)
    r = client.post("/v1/runs", json=run.body(s["sessionId"], name=name))
    assert r.status_code == 201, r.text
    return r.json()


def test_input_mix_counts_ticks_not_presses() -> None:
    mix = stats.input_mix([[0, 10], [1, 5], [4 | 8, 7], [2 | 4, 3]])
    assert mix == {"thrust": 10, "fire": 7, "turn": 8}


def test_deltas_skip_zero_counters_and_cap_the_wave() -> None:
    d = stats.deltas(ranked=False, ticks=9, score=5, wave=400, created_ms=0, pairs=[[0, 9]])
    assert d == {"runs": 1, "ticks": 9, "score": 5, "w50": 1, "d19700101": 1}


def test_empty_stats_are_zero_filled(client: TestClient, clock: Clock) -> None:
    body = client.get("/v1/stats").json()
    assert body["schemaVersion"] == 1
    assert body["runs"] == 0 and body["bestScore"] == 0 and body["averageScore"] == 0
    assert body["waves"] == []
    assert len(body["daily"]) == 14 and all(d["runs"] == 0 for d in body["daily"])
    assert body["inputShare"] == {"thrust": 0, "fire": 0, "turn": 0}


def test_stats_follow_verified_runs(client: TestClient, seeds: Seeds, clock: Clock) -> None:
    a = submit(client, IDLE, "A")
    clock.t += 86_400
    seeds.next = RECKLESS.seed
    b = submit(client, RECKLESS, "B")
    body = client.get("/v1/stats").json()
    assert body["runs"] == 2 and body["rankedRuns"] == 2 and body["raceRuns"] == 0
    assert body["totalTicks"] == a["ticks"] + b["ticks"]
    assert body["bestScore"] == max(a["score"], b["score"])
    assert body["averageScore"] == round((a["score"] + b["score"]) / 2)
    assert sum(w["runs"] for w in body["waves"]) == 2
    assert [d["runs"] for d in body["daily"]][-2:] == [1, 1]
    assert sum(d["runs"] for d in body["daily"]) == 2


def test_ghost_races_count_but_do_not_rank(client: TestClient, seeds: Seeds) -> None:
    first = submit(client, IDLE, "Ghost")
    s = new_session(client, raceRunId=first["runId"])
    r = client.post("/v1/runs", json=IDLE.body(s["sessionId"], name="Racer"))
    assert r.status_code == 201
    body = client.get("/v1/stats").json()
    assert body["runs"] == 2 and body["rankedRuns"] == 1 and body["raceRuns"] == 1


def test_rejected_runs_do_not_count(client: TestClient) -> None:
    s = new_session(client)
    bad = client.post("/v1/runs", json=IDLE.body(s["sessionId"], score=IDLE.score + 1))
    assert bad.status_code == 422
    assert client.get("/v1/stats").json()["runs"] == 0


def test_idempotent_resubmit_counts_once(client: TestClient) -> None:
    s = new_session(client)
    body = IDLE.body(s["sessionId"], name="Once")
    assert client.post("/v1/runs", json=body).status_code == 201
    assert client.post("/v1/runs", json=body).status_code == 200
    assert client.get("/v1/stats").json()["runs"] == 1


def test_stats_are_briefly_cacheable(client: TestClient) -> None:
    assert client.get("/v1/stats").headers["cache-control"] == "public, max-age=30"


def test_events_accepted_and_logged(client: TestClient, caplog) -> None:
    with caplog.at_level(logging.INFO, logger="kessler_api.service"):
        r = client.post(
            "/v1/events",
            json={
                "schemaVersion": 1,
                "events": [{"name": "screen_view", "screen": "stats"}, {"name": "run_start", "mode": "solo"}],
            },
        )
    assert r.status_code == 204 and r.content == b""
    logged = [rec for rec in caplog.records if getattr(rec, "event", "") == "client_event"]
    assert [(x.eventName, x.screen, x.mode) for x in logged] == [
        ("screen_view", "stats", None),
        ("run_start", None, "solo"),
    ]


def test_events_reject_unknown_names_fields_versions_and_size(client: TestClient) -> None:
    ok = {"name": "screen_view", "screen": "title"}
    cases = [
        {"schemaVersion": 2, "events": [ok]},
        {"schemaVersion": 1, "events": []},
        {"schemaVersion": 1, "events": [ok] * 21},
        {"schemaVersion": 1, "events": [{"name": "keylog"}]},
        {"schemaVersion": 1, "events": [{"name": "screen_view", "screen": "<script>"}]},
        {"schemaVersion": 1, "events": [{"name": "screen_view", "extra": "x"}]},
        {"schemaVersion": 1, "events": [{"name": "submit_failed", "code": "Not Allowed!"}]},
    ]
    for body in cases:
        r = client.post("/v1/events", json=body)
        assert r.status_code == 422, body
        assert r.json()["error"]["code"] == "invalid_request"


def test_log_safe_strips_everything_but_word_characters() -> None:
    from kessler_api.service import _log_safe

    assert _log_safe(None) is None
    assert _log_safe("screen_view") == "screen_view"
    assert _log_safe("a\r\nINFO forged line") == "aINFOforgedline"
    assert _log_safe("x" * 99) == "x" * 32
