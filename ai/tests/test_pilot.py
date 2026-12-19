"""The Python scripted pilot must fly exactly like web/src/sim/pilot.ts.

The golden pilot replays were recorded from the TypeScript pilot (web/scripts/gen-fixtures.mjs), so
regenerating their input bits tick for tick proves the port, rolls and all.
"""

from __future__ import annotations

import json
from pathlib import Path

from kessler_sim import GAME_OVER, PLAYING, advance, create_initial_state, decode_rle

from kessler_ai.pilot import create_pilot

REPLAYS = Path(__file__).resolve().parents[2] / "fixtures" / "replays"


def _expected(name: str) -> list[int]:
    return decode_rle(json.loads((REPLAYS / f"{name}.json").read_text())["inputs"])


def test_pilot_steady_matches_fixture() -> None:
    s = create_initial_state(1)
    pilot = create_pilot(113, 6)
    got = []
    while s.tick < 3600:
        bits = pilot(s) & 31
        got.append(bits)
        advance(s, bits)
    assert got == _expected("pilot-steady")


def test_pilot_reckless_matches_fixture() -> None:
    s = create_initial_state(0xC0FFEE)
    pilot = create_pilot(202, 2)
    got = []
    over = -1
    while True:
        if s.phase == GAME_OVER and over < 0:
            over = s.tick
        if (over >= 0 and s.tick >= over + 60) or s.tick >= 60000:
            break
        bits = (pilot(s) if s.phase == PLAYING else 0) & 31
        got.append(bits)
        advance(s, bits)
    assert got == _expected("pilot-reckless-game-over")
