"""The observation the pilot sees: one fixed-length float32 vector per decision (ADR 0008).

Intent. The policy has to generalize across positions on a wrap-around field, so everything is
expressed from the ship's point of view: debris as offsets along the ship's nose ("forward") and to
its right ("lateral"), velocities the same way. The 8 nearest pieces are listed nearest first and the
rest are left out, which keeps the vector small and its length fixed.

Every number starts as a simulation integer and is turned into a float in one fixed order (integer
sine table, float64 products, then rounding to float32), so the TypeScript twin in Phase 4c can
reproduce the vector exactly. That is why the sim's own sine table is used instead of math.cos, and
why distance uses math.sqrt (correctly rounded, like JavaScript's Math.sqrt) rather than ** 0.5.
"""

from __future__ import annotations

import math

import numpy as np
from kessler_sim.fixed import HALF_FIELD, ONE, fx, wrap_delta
from kessler_sim.state import (
    FIRE_COOLDOWN,
    INVULN_TICKS,
    MAX_BULLETS,
    MAX_DEBRIS,
    MAX_LIVES,
    RESPAWN_TICKS,
    SHIELD_RECHARGE_TICKS,
    SHIELD_TICKS,
    WAVE_DELAY_TICKS,
    State,
)
from kessler_sim.trig import cos, sin

NEAREST = 8  # debris slots
SHIP_FEATURES = 15
DEBRIS_FEATURES = 9  # present, forward, lateral, distance, rel. velocity forward and lateral, size one-hot x3
OBS_SIZE = SHIP_FEATURES + NEAREST * DEBRIS_FEATURES

POS_SCALE = float(HALF_FIELD)  # the farthest a wrapped offset can be on one axis
DIST_SCALE = float(HALF_FIELD) * 1.4143  # the farthest a wrapped offset can be at all (corner)
VEL_SCALE = float(fx(8))  # above the ship's top speed plus the fastest debris, so clipping is rare
WAVE_CAP = 20


def _frame(angle: int) -> tuple[float, float]:
    """Cosine and sine of the ship's heading from the integer table, as exact floats."""
    return cos(angle) / ONE, sin(angle) / ONE


def observe(s: State) -> np.ndarray:
    """The observation for state ``s``. Values lie in [-1, 1]; a few are clipped at the edges."""
    ship = s.ship
    c, n = _frame(ship.angle)
    # Ship frame: forward is the nose direction (c, n); lateral is 90 degrees clockwise from it.
    fwd_v = (ship.vx * c + ship.vy * n) / VEL_SCALE
    lat_v = (-ship.vx * n + ship.vy * c) / VEL_SCALE
    out = np.zeros(OBS_SIZE, dtype=np.float64)
    out[:SHIP_FEATURES] = (
        c,
        n,
        fwd_v,
        lat_v,
        float(ship.alive),
        ship.invuln / INVULN_TICKS,
        ship.cooldown / FIRE_COOLDOWN,
        ship.shield / SHIELD_TICKS,
        ship.shield_cooldown / (SHIELD_TICKS + SHIELD_RECHARGE_TICKS),
        max(ship.respawn, 0) / RESPAWN_TICKS,
        len(s.bullets) / MAX_BULLETS,
        s.lives / MAX_LIVES,
        min(s.wave, WAVE_CAP) / WAVE_CAP,
        len(s.debris) / MAX_DEBRIS,
        s.wave_timer / WAVE_DELAY_TICKS,
    )

    # Nearest first by exact integer squared distance; ties keep simulation order, so the list is
    # deterministic. Offsets are wrapped, so a piece just across an edge counts as close.
    near = []
    for i, d in enumerate(s.debris):
        dx = wrap_delta(d.x - ship.x)
        dy = wrap_delta(d.y - ship.y)
        near.append((dx * dx + dy * dy, i, dx, dy, d))
    near.sort(key=lambda t: (t[0], t[1]))

    base = SHIP_FEATURES
    for dist2, _i, dx, dy, d in near[:NEAREST]:
        rvx = d.vx - ship.vx
        rvy = d.vy - ship.vy
        out[base : base + DEBRIS_FEATURES] = (
            1.0,
            (dx * c + dy * n) / POS_SCALE,
            (-dx * n + dy * c) / POS_SCALE,
            math.sqrt(dist2) / DIST_SCALE,
            (rvx * c + rvy * n) / VEL_SCALE,
            (-rvx * n + rvy * c) / VEL_SCALE,
            float(d.size == 0),
            float(d.size == 1),
            float(d.size == 2),
        )
        base += DEBRIS_FEATURES
    return np.clip(out, -1.0, 1.0).astype(np.float32)
