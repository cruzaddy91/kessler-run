"""Leaderboard order and limits, ghosts, and ghost races."""

from __future__ import annotations

import re

from conftest import IDLE, RECKLESS, Clock, Seeds, new_session
from fastapi.testclient import TestClient


def submit(client: TestClient, run, name: str, **session) -> dict:
    s = new_session(client, **session)
    r = client.post("/v1/runs", json=run.body(s["sessionId"], name=name))
    assert r.status_code == 201, r.text
    return r.json()


def test_best_first_and_ties_go_to_the_earlier_run(client: TestClient, seeds: Seeds, clock: Clock) -> None:
    first_idle = submit(client, IDLE, "First")
    clock.t += 5
    seeds.next = RECKLESS.seed
    best = submit(client, RECKLESS, "Best")
    clock.t += 5
    seeds.next = IDLE.seed
    submit(client, IDLE, "Second")
    board = client.get("/v1/leaderboard").json()["entries"]
    assert [e["name"] for e in board] == ["Best", "First", "Second"]
    assert [e["rank"] for e in board] == [1, 2, 3]
    assert board[0]["runId"] == best["runId"]
    assert board[1]["runId"] == first_idle["runId"]
    assert re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", board[0]["createdAt"])


def test_limit(client: TestClient) -> None:
    for i in range(4):
        submit(client, IDLE, f"P{i}")
    assert len(client.get("/v1/leaderboard?limit=2").json()["entries"]) == 2
    assert len(client.get("/v1/leaderboard").json()["entries"]) == 4
    for bad in ("0", "51", "x", "-1"):
        r = client.get(f"/v1/leaderboard?limit={bad}")
        assert r.status_code == 422
        assert r.json()["error"]["code"] == "invalid_request"


def test_empty_leaderboard(client: TestClient) -> None:
    r = client.get("/v1/leaderboard")
    assert r.status_code == 200
    assert r.json() == {"entries": []}
    assert r.headers["cache-control"] == "no-store"


def test_ghost_returns_seed_and_inputs(client: TestClient, seeds: Seeds) -> None:
    seeds.next = RECKLESS.seed
    run = submit(client, RECKLESS, "Ghosty")
    r = client.get(f"/v1/runs/{run['runId']}/ghost")
    assert r.status_code == 200
    g = r.json()
    assert g["seed"] == RECKLESS.seed
    assert g["inputs"] == RECKLESS.inputs
    assert (g["name"], g["score"], g["ticks"]) == ("Ghosty", RECKLESS.score, RECKLESS.ticks)
    assert "immutable" in r.headers["cache-control"]


def test_ghost_not_found_and_bad_id(client: TestClient) -> None:
    r = client.get("/v1/runs/AAAAAAAAAAAAAAAA/ghost")
    assert r.status_code == 404
    assert r.json()["error"]["code"] == "run_not_found"
    assert client.get("/v1/runs/short/ghost").status_code == 422
    assert client.get("/v1/runs/..%2F..%2Fetc%2Fpasswd/ghost").status_code in {404, 422}


def test_race_session_uses_the_ghost_seed_and_is_not_ranked(client: TestClient, seeds: Seeds) -> None:
    ghost = submit(client, IDLE, "Ghost")
    seeds.next = 999  # the race must ignore the random seed
    s = new_session(client, raceRunId=ghost["runId"])
    assert s["seed"] == IDLE.seed
    assert s["race"] == {"runId": ghost["runId"], "name": "Ghost", "score": IDLE.score, "wave": 1, "ticks": IDLE.ticks}
    r = client.post("/v1/runs", json=IDLE.body(s["sessionId"], name="Racer"))
    assert r.status_code == 201
    out = r.json()
    assert out["ranked"] is False
    assert out["rank"] is None
    assert out["race"] == {"runId": ghost["runId"], "name": "Ghost", "score": IDLE.score, "beat": False}
    names = [e["name"] for e in client.get("/v1/leaderboard").json()["entries"]]
    assert names == ["Ghost"]
    # The race run is still a ghost others can race.
    assert client.get(f"/v1/runs/{out['runId']}/ghost").json()["seed"] == IDLE.seed


def test_race_against_unknown_run(client: TestClient) -> None:
    r = client.post("/v1/sessions", json={"raceRunId": "AAAAAAAAAAAAAAAA"})
    assert r.status_code == 404
    assert r.json()["error"]["code"] == "run_not_found"
    assert client.post("/v1/sessions", json={"raceRunId": "bad"}).status_code == 422
