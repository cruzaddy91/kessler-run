"""The bot score: it catches the repo's own pilots, spares what real hands and devices do, and only flags."""

from __future__ import annotations

import json
import random
import re
import time

import pytest
from conftest import IDLE, RECKLESS, REPLAYS, REPO_ROOT, Seeds, new_session
from fastapi.testclient import TestClient
from kessler_sim import encode_rle

from kessler_api.botscore import FLAG_AT, MIN_CHANGES, bot_score, features
from kessler_api.lake import ListSink

LEFT, RIGHT, THRUST, FIRE = 1, 2, 4, 8
AI_GAMES = json.loads((REPO_ROOT / "fixtures" / "ai" / "pilot-v1-contract.json").read_text())["games"]


def hands(seed: int, seconds: int = 120, mash: bool = False) -> list[int]:
    """A made-up player, not a recording: steers in holds of 4 to 30 ticks, and holds or mashes fire."""
    rng = random.Random(seed)
    n = seconds * 60
    log = [0] * n
    t = 0
    while t < n:
        hold = rng.randint(4, 30)
        key = rng.choice([LEFT, RIGHT, THRUST, LEFT | THRUST])
        for i in range(t, min(n, t + hold)):
            log[i] |= key
        t += hold + rng.randint(4, 40)
    t = 0
    while t < n:
        hold = rng.randint(3, 5) if mash else rng.randint(30, 200)
        for i in range(t, min(n, t + hold)):
            log[i] |= FIRE
        t += hold + (rng.randint(3, 5) if mash else rng.randint(5, 60))
    return log


def flagged(log: list[int]) -> bool:
    score = bot_score(encode_rle(log))
    assert score is not None
    return score >= FLAG_AT


@pytest.mark.parametrize("game", AI_GAMES, ids=lambda r: str(r["seed"]))
def test_the_trained_pilot_scores_100_on_its_beat_of_four(game: dict) -> None:
    assert features(game["inputs"])["beat"] == 1.0
    assert bot_score(game["inputs"]) == 100


@pytest.mark.parametrize("name", ["pilot-steady", "pilot-reckless-game-over"])
def test_the_scripted_pilot_is_flagged(name: str) -> None:
    assert bot_score(json.loads((REPLAYS / f"{name}.json").read_text())["inputs"]) >= FLAG_AT


def test_an_uneven_fast_bot_is_still_caught_by_its_steering() -> None:
    rng = random.Random(1)
    log: list[int] = []
    while len(log) < 6000:
        log += [rng.choice([LEFT, RIGHT, THRUST, 0])] * rng.randint(3, 7)
    f = features(encode_rle(log))
    assert f["beat"] < 0.5 and f["blips"] < 0.1
    assert flagged(log)


@pytest.mark.parametrize("mash", [False, True], ids=["holds-fire", "mashes-fire"])
def test_a_plausible_player_is_not_flagged(mash: bool) -> None:
    assert not any(flagged(hands(seed, mash=mash)) for seed in range(20))


@pytest.mark.parametrize("batch", [2, 3], ids=["30Hz", "20Hz"])
def test_a_throttled_phone_is_not_mistaken_for_a_bot(batch: int) -> None:
    # A device that wakes every 2 or 3 ticks applies a real player's keys only on those ticks.
    for seed in range(20):
        log = hands(seed, mash=True)
        assert not flagged([log[i - i % batch] for i in range(len(log))])


def test_too_little_input_is_not_judged() -> None:
    assert bot_score([]) is None
    assert bot_score(IDLE.inputs) is None
    assert bot_score([[FIRE, 4], [0, 4]] * (MIN_CHANGES // 2 - 1)) is None
    assert bot_score([[FIRE, 4], [0, 4]] * (MIN_CHANGES // 2)) == 100


def test_measurements_on_a_log_worked_by_hand() -> None:
    # Changes at ticks 0, 1, 11, 21. Left is pressed for 1 tick, then fire for 10: one blip in two presses.
    f = features([[LEFT, 1], [0, 10], [FIRE, 10], [0, 39]])
    assert f["changes"] == 4
    assert f["blips"] == 0.5
    assert f["steering"] == 2.0  # left down and left up in 60 ticks; fire does not count
    assert f["beat"] == 0.75  # ticks 1, 11 and 21 share a beat of 5


def test_the_score_is_always_0_to_100_or_none() -> None:
    rng = random.Random(4)
    for _ in range(300):
        pairs = [[rng.randrange(32), rng.randint(1, 20)] for _ in range(rng.randint(0, 400))]
        score = bot_score(pairs)
        assert score is None or 0 <= score <= 100


def test_the_worst_case_log_is_cheap_to_score() -> None:
    pairs = [[31 * (i % 2), 1] for i in range(72_000)]
    started = time.perf_counter()
    assert bot_score(pairs) == 100
    assert time.perf_counter() - started < 2  # about 0.1 s on a laptop; the replay itself takes seconds


def submit(client: TestClient, seeds: Seeds, run=RECKLESS) -> dict:
    seeds.next = run.seed
    r = client.post("/v1/runs", json=run.body(new_session(client)["sessionId"]))
    assert r.status_code == 201, r.text
    return r.json()


def test_a_flagged_run_is_still_accepted_and_ranked(client: TestClient, seeds: Seeds, sink: ListSink, repo) -> None:
    out = submit(client, seeds)
    [rec] = sink.records
    assert rec["bot_score"] >= FLAG_AT
    assert repo.get_run(out["runId"]).bot_score == rec["bot_score"]
    assert out["ranked"] is True and out["rank"] == 1
    assert [e["runId"] for e in client.get("/v1/leaderboard").json()["entries"]] == [out["runId"]]


def test_the_score_is_never_public(client: TestClient, seeds: Seeds) -> None:
    run_id = submit(client, seeds)["runId"]
    paths = ["/v1/leaderboard", "/v1/stats", f"/v1/runs/{run_id}/ghost", "/openapi.json"]
    for path in paths:
        text = client.get(path).text.lower()
        assert "botscore" not in text and "bot_score" not in text, path


def test_an_unjudged_run_stores_and_sends_no_score(client: TestClient, seeds: Seeds, sink: ListSink, repo) -> None:
    run_id = submit(client, seeds, IDLE)["runId"]
    assert repo.get_run(run_id).bot_score is None
    assert "bot_score" not in sink.records[0]


def test_dbt_flags_at_the_same_score() -> None:
    project = (REPO_ROOT / "analytics" / "dbt_project.yml").read_text()
    assert re.findall(r"^  bot_flag_at: (\d+)$", project, re.M) == [str(FLAG_AT)]
