"""Property tests on the Python port alone: determinism, purity, and the RLE helpers."""

from __future__ import annotations

import itertools

from hypothesis import given, settings
from hypothesis import strategies as st

from kessler_sim import create_initial_state, decode_rle, encode_rle, hash_state, replay, step
from kessler_sim.state import INPUT_MASK

seeds = st.integers(min_value=0, max_value=0xFFFFFFFF)
pairs = st.lists(
    st.tuples(st.integers(min_value=0, max_value=31), st.integers(min_value=1, max_value=90)).map(list),
    min_size=1,
    max_size=40,
)


@settings(max_examples=60, deadline=None)
@given(seed=seeds, inputs=pairs)
def test_replay_is_deterministic(seed: int, inputs: list[list[int]]) -> None:
    a = replay(seed, inputs, hash_every=30)
    b = replay(seed, inputs, hash_every=30)
    assert (a.final_hash, a.score, a.ticks, a.hashes) == (b.final_hash, b.score, b.ticks, b.hashes)


@settings(max_examples=40, deadline=None)
@given(seed=seeds, inputs=pairs)
def test_pure_step_matches_in_place_replay(seed: int, inputs: list[list[int]]) -> None:
    s = create_initial_state(seed)
    for bits in decode_rle(inputs):
        before = hash_state(s)
        nxt = step(s, bits)
        assert hash_state(s) == before, "step must not mutate its argument"
        s = nxt
    assert hash_state(s) == replay(seed, inputs).final_hash


@settings(max_examples=40, deadline=None)
@given(seed=seeds, inputs=pairs)
def test_stop_at_game_over_agrees_with_a_full_replay(seed: int, inputs: list[list[int]]) -> None:
    full = replay(seed, inputs)
    short = replay(seed, inputs, stop_at_game_over=True)
    if full.game_over_tick is None:
        assert short.final_hash == full.final_hash
    else:
        assert short.ticks == full.game_over_tick
        assert short.score == full.score  # nothing scores after game over


@given(st.lists(st.integers(min_value=0, max_value=255), max_size=300))
def test_rle_round_trip(raw: list[int]) -> None:
    pairs = encode_rle(raw)
    assert decode_rle(pairs) == [b & INPUT_MASK for b in raw]
    for (a, _), (b, _) in itertools.pairwise(pairs):
        assert a != b, "adjacent runs must differ"


def test_decode_rejects_bad_counts() -> None:
    import pytest

    for bad in ([[1, 0]], [[1, -2]], [[1, 1.5]], [[1, True]]):
        with pytest.raises(ValueError):
            decode_rle(bad)
