"""Sessions, run verification, idempotency, and every rejection path."""

from __future__ import annotations

import re
from concurrent.futures import ThreadPoolExecutor

import pytest
from conftest import IDLE, RECKLESS, Clock, Seeds, new_session
from fastapi.testclient import TestClient

from kessler_api.config import Settings


def error_code(r) -> str:
    body = r.json()
    assert set(body) == {"error"}
    assert body["error"]["requestId"] == r.headers["x-request-id"]
    return body["error"]["code"]


def test_session_has_server_seed_and_expiry(client: TestClient) -> None:
    s = new_session(client)
    assert re.fullmatch(r"[A-Za-z0-9_-]{24}", s["sessionId"])
    assert s["seed"] == IDLE.seed
    assert s["maxTicks"] == 72_000
    assert s["expiresAt"].endswith("Z")
    assert s["race"] is None


def test_sessions_are_unique(client: TestClient) -> None:
    ids = {new_session(client)["sessionId"] for _ in range(20)}
    assert len(ids) == 20


def test_random_seeds_by_default(repo) -> None:
    from kessler_api.app import create_app

    c = TestClient(create_app(settings=Settings(), repo=repo))
    seeds = {c.post("/v1/sessions").json()["seed"] for _ in range(10)}
    assert len(seeds) > 1
    assert all(0 <= s <= 0xFFFFFFFF for s in seeds)


def test_verified_run_is_stored_ranked_and_listed(client: TestClient) -> None:
    s = new_session(client)
    r = client.post("/v1/runs", json=IDLE.body(s["sessionId"], name="Ada"))
    assert r.status_code == 201, r.text
    run = r.json()
    assert run["score"] == IDLE.score == 75
    assert run["ranked"] is True
    assert run["rank"] == 1
    assert run["ticks"] == IDLE.ticks
    board = client.get("/v1/leaderboard").json()["entries"]
    assert [(e["rank"], e["name"], e["score"], e["runId"]) for e in board] == [(1, "Ada", 75, run["runId"])]


def test_a_longer_real_run_verifies(client: TestClient, seeds: Seeds) -> None:
    seeds.next = RECKLESS.seed
    s = new_session(client)
    r = client.post("/v1/runs", json=RECKLESS.body(s["sessionId"]))
    assert r.status_code == 201, r.text
    assert r.json()["score"] == RECKLESS.score


def test_retry_is_idempotent(client: TestClient) -> None:
    s = new_session(client)
    first = client.post("/v1/runs", json=IDLE.body(s["sessionId"]))
    again = client.post("/v1/runs", json=IDLE.body(s["sessionId"]))
    assert first.status_code == 201
    assert again.status_code == 200
    assert again.json() == first.json()
    assert len(client.get("/v1/leaderboard").json()["entries"]) == 1


def test_non_canonical_rle_is_the_same_run(client: TestClient) -> None:
    s = new_session(client)
    first = client.post("/v1/runs", json=IDLE.body(s["sessionId"]))
    split = IDLE.body(s["sessionId"], inputs=[[0, 400], [0, IDLE.ticks - 400]])
    again = client.post("/v1/runs", json=split)
    assert again.status_code == 200
    assert again.json()["runId"] == first.json()["runId"]


def test_concurrent_submissions_store_one_run(client: TestClient) -> None:
    s = new_session(client)
    with ThreadPoolExecutor(4) as pool:
        results = list(pool.map(lambda _: client.post("/v1/runs", json=IDLE.body(s["sessionId"])), range(4)))
    assert sorted(r.status_code for r in results) == [200, 200, 200, 201]
    assert len({r.json()["runId"] for r in results}) == 1


def test_reused_session_with_other_inputs_is_rejected(client: TestClient) -> None:
    s = new_session(client)
    assert client.post("/v1/runs", json=IDLE.body(s["sessionId"])).status_code == 201
    r = client.post("/v1/runs", json=IDLE.body(s["sessionId"], name="Someone Else"))
    assert r.status_code == 409
    assert error_code(r) == "session_used"
    other = IDLE.body(s["sessionId"], inputs=[[4, 1], [0, IDLE.ticks - 1]])
    assert error_code(client.post("/v1/runs", json=other)) == "session_used"


def test_unknown_session(client: TestClient) -> None:
    r = client.post("/v1/runs", json=IDLE.body("x" * 24))
    assert r.status_code == 404
    assert error_code(r) == "session_not_found"


def test_expired_session(client: TestClient, clock: Clock) -> None:
    s = new_session(client)
    clock.t += 6 * 3600 + 1
    r = client.post("/v1/runs", json=IDLE.body(s["sessionId"]))
    assert r.status_code == 410
    assert error_code(r) == "session_expired"


def test_accepted_run_stays_idempotent_after_expiry(client: TestClient, clock: Clock) -> None:
    s = new_session(client)
    first = client.post("/v1/runs", json=IDLE.body(s["sessionId"]))
    clock.t += 7 * 3600
    again = client.post("/v1/runs", json=IDLE.body(s["sessionId"]))
    assert again.status_code == 200
    assert again.json()["runId"] == first.json()["runId"]


@pytest.mark.parametrize(
    ("change", "code"),
    [
        ({"score": IDLE.score + 25}, "verification_failed"),
        ({"finalHash": "00000000"}, "verification_failed"),
        ({"ticks": IDLE.ticks - 1}, "tick_count_mismatch"),
        ({"inputs": [[0, 1000]], "ticks": 1000}, "run_not_finished"),
        ({"inputs": [[0, IDLE.ticks + 30]], "ticks": IDLE.ticks + 30}, "trailing_input"),
    ],
)
def test_rejections(client: TestClient, change: dict, code: str) -> None:
    s = new_session(client)
    r = client.post("/v1/runs", json=IDLE.body(s["sessionId"], **change))
    assert r.status_code == 422
    assert error_code(r) == code
    assert client.get("/v1/leaderboard").json()["entries"] == []


def test_a_rejected_run_does_not_burn_the_session(client: TestClient) -> None:
    s = new_session(client)
    assert client.post("/v1/runs", json=IDLE.body(s["sessionId"], score=1)).status_code == 422
    assert client.post("/v1/runs", json=IDLE.body(s["sessionId"])).status_code == 201


def test_run_seed_comes_from_the_session_not_the_client(client: TestClient, seeds: Seeds) -> None:
    # A session on another seed cannot verify the idle-drift inputs, whatever the client claims.
    seeds.next = 12345
    s = new_session(client)
    r = client.post("/v1/runs", json=IDLE.body(s["sessionId"]))
    assert r.status_code == 422
    assert error_code(r) in {"verification_failed", "run_not_finished", "trailing_input"}


def test_over_length_run_is_rejected_before_replay(repo, clock: Clock, seeds: Seeds) -> None:
    from kessler_api.app import create_app
    from kessler_api.service import Service

    settings = Settings(max_ticks=1000)
    c = TestClient(create_app(settings=settings, service=Service(repo, settings, clock=clock, seed_source=seeds)))
    s = new_session(c)
    assert s["maxTicks"] == 1000
    r = c.post("/v1/runs", json=IDLE.body(s["sessionId"]))
    assert r.status_code == 422
    assert error_code(r) == "run_too_long"


def test_claims_past_the_hard_cap_fail_validation(client: TestClient) -> None:
    s = new_session(client)
    r = client.post("/v1/runs", json=IDLE.body(s["sessionId"], ticks=72_001, inputs=[[0, 72_001]]))
    assert r.status_code == 422
    assert error_code(r) == "invalid_request"


def test_ai_flagged_run_is_refused_and_leaves_the_session_unused(client: TestClient) -> None:
    s = new_session(client)
    r = client.post("/v1/runs", json={**IDLE.body(s["sessionId"]), "pilot": "ai"})
    assert r.status_code == 403
    assert error_code(r) == "ai_run_refused"
    assert client.get("/v1/leaderboard").json()["entries"] == []
    # The same run, flown by a person, still verifies on that session.
    ok = client.post("/v1/runs", json={**IDLE.body(s["sessionId"]), "pilot": "human"})
    assert ok.status_code == 201, ok.text


def test_unknown_pilot_value_is_a_validation_error(client: TestClient) -> None:
    s = new_session(client)
    r = client.post("/v1/runs", json={**IDLE.body(s["sessionId"]), "pilot": "robot"})
    assert r.status_code == 422
