"""The golden replays are the cross-language contract (ADR 0001). Every file must match exactly."""

from __future__ import annotations

import json
from typing import Any

import pytest
from conftest import TRIG, load_fixtures

from kessler_sim import SIN_TABLE, create_initial_state, decode_rle, hash_hex, hash_state, replay

FIXTURES = load_fixtures()


def test_has_fixtures() -> None:
    assert len(FIXTURES) >= 3


@pytest.mark.parametrize("fx", FIXTURES, ids=[f["name"] for f in FIXTURES])
def test_replays_exactly(fx: dict[str, Any]) -> None:
    assert fx["schema"] == 1
    assert hash_hex(hash_state(create_initial_state(fx["seed"]))) == fx["initialHash"]
    assert len(decode_rle(fx["inputs"])) == fx["ticks"]
    r = replay(fx["seed"], fx["inputs"], hash_every=fx["hashEvery"])
    assert r.ticks == fx["ticks"]
    for cp in fx["checkpoints"]:
        assert hash_hex(r.hashes[cp["tick"]]) == cp["hash"], f"tick {cp['tick']}"
    assert hash_hex(r.final_hash) == fx["final"]["hash"]
    assert r.score == fx["final"]["score"]
    assert r.state.wave == fx["final"]["wave"]
    assert r.state.lives == fx["final"]["lives"]
    assert r.game_over == fx["final"]["gameOver"]


def test_trig_table_matches_the_typescript_build() -> None:
    assert list(SIN_TABLE) == json.loads(TRIG.read_text())["table"]
