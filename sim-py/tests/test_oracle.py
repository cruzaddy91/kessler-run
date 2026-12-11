"""Cross-language property test. Random runs must replay identically in Python and TypeScript.

Hypothesis invents seeds and input logs; the TypeScript simulation, run through Node by
web/scripts/sim-oracle.mjs, says what the answer is. Any disagreement shrinks to a minimal run.
"""

from __future__ import annotations

import pytest
from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st

from kessler_sim import create_initial_state, hash_hex, hash_state, replay

pytestmark = pytest.mark.oracle

seeds = st.integers(min_value=0, max_value=0xFFFFFFFF)
# Long held runs reach waves, deaths, and game over; short ones exercise rapid input changes.
pairs = st.lists(
    st.tuples(st.integers(min_value=0, max_value=31), st.integers(min_value=1, max_value=240)).map(list),
    min_size=1,
    max_size=60,
)


@settings(max_examples=150, deadline=None, suppress_health_check=[HealthCheck.function_scoped_fixture])
@given(seed=seeds, inputs=pairs)
def test_python_matches_typescript_on_random_runs(oracle, seed: int, inputs: list[list[int]]) -> None:
    ts = oracle.replay(seed, inputs, hash_every=30)
    py = replay(seed, inputs, hash_every=30)
    assert hash_hex(hash_state(create_initial_state(seed))) == ts["initialHash"]
    assert {str(t): hash_hex(h) for t, h in py.hashes.items()} == ts["hashes"]
    assert hash_hex(py.final_hash) == ts["finalHash"]
    assert (py.score, py.ticks, py.state.wave, py.state.lives, py.game_over) == (
        ts["score"],
        ts["ticks"],
        ts["wave"],
        ts["lives"],
        ts["gameOver"],
    )


def test_long_run_to_game_over_matches(oracle) -> None:
    # Ten minutes of thrust, turn, and fire patterns that cycle, long enough to end the game.
    inputs = [[bits, 37] for bits in [12, 13, 14, 8, 28, 0, 6, 9, 10, 4] * 100]
    ts = oracle.replay(4242, inputs, hash_every=600)
    py = replay(4242, inputs, hash_every=600)
    assert hash_hex(py.final_hash) == ts["finalHash"]
    assert {str(t): hash_hex(h) for t, h in py.hashes.items()} == ts["hashes"]
