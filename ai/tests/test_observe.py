"""Observation tests (ADR 0008): ship-relative geometry and nearest-first ordering."""

from __future__ import annotations

import numpy as np
import pytest
from kessler_sim import create_initial_state
from kessler_sim.fixed import FIELD, fx
from kessler_sim.state import Debris

from kessler_ai.observe import DEBRIS_FEATURES, NEAREST, OBS_SIZE, POS_SCALE, SHIP_FEATURES, observe


def debris_block(obs: np.ndarray, k: int) -> np.ndarray:
    start = SHIP_FEATURES + k * DEBRIS_FEATURES
    return obs[start : start + DEBRIS_FEATURES]


def scene(*pieces: tuple[int, int, int]):
    """A state with the ship at its start pose and debris at (x, y, size), all at rest."""
    s = create_initial_state(1)
    s.debris = [Debris(x, y, 0, 0, 0, 0, size, 0) for x, y, size in pieces]
    return s


def test_vector_length():
    assert OBS_SIZE == SHIP_FEATURES + NEAREST * DEBRIS_FEATURES
    assert observe(create_initial_state(3)).shape == (OBS_SIZE,)


def test_debris_ahead_of_the_nose_reads_as_forward():
    s = scene((0, 0, 0))
    ship = s.ship
    # Start angle 49152 is three quarters of a turn: the nose points to negative y.
    s.debris[0].x, s.debris[0].y = ship.x, ship.y - fx(100)
    present, fwd, lat, *_ = debris_block(observe(s), 0)
    assert present == 1.0
    assert fwd == pytest.approx(fx(100) / POS_SCALE, abs=1e-4)
    assert lat == pytest.approx(0.0, abs=1e-4)


def test_nearest_comes_first_across_the_wrap():
    s = scene((0, 0, 2), (0, 0, 1))
    ship = s.ship
    ship.x = fx(5)  # near the left edge
    s.debris[0].x, s.debris[0].y = ship.x + fx(300), ship.y  # 300 units away, same side
    s.debris[1].x, s.debris[1].y = FIELD - fx(5), ship.y  # 10 units away, across the edge
    first = debris_block(observe(s), 0)
    assert first[6:9].tolist() == [0.0, 1.0, 0.0]  # the medium piece, size 1
    assert first[3] < debris_block(observe(s), 1)[3]  # and it is the closer one


def test_empty_slots_are_zero():
    obs = observe(scene((0, 0, 0)))
    for k in range(1, NEAREST):
        assert not debris_block(obs, k).any()


def test_keeps_only_the_nearest_eight():
    s = scene(*[(fx(10 * i), fx(5), 0) for i in range(20)])
    assert int(sum(debris_block(observe(s), k)[0] for k in range(NEAREST))) == NEAREST
