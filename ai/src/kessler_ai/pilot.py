"""The scripted pilot, ported from web/src/sim/pilot.ts, as the baseline a trained policy must beat.

Intent. Phase 4b scores PPO against random play and against this pilot. It has to be the exact same
pilot as the TypeScript one, not a look-alike, so the port keeps its integer math and its mulberry32
habits roll for roll. The proof is that it regenerates the input bits of the two golden pilot replays
(pilot-steady, pilot-reckless-game-over) tick for tick.

Rule of thumb from the TypeScript source: aim at the nearest debris on the torus, fire when lined up,
thrust now and then toward far targets, raise the shield when something is very close.
"""

from __future__ import annotations

from collections.abc import Callable

from kessler_sim import State
from kessler_sim.fixed import wrap_delta
from kessler_sim.rng import mulberry32
from kessler_sim.state import FIRE, LEFT, RIGHT, SHIELD, THRUST_BIT
from kessler_sim.trig import cos, sin

Pilot = Callable[[State], int]


def create_pilot(seed: int, skill: int = 6) -> Pilot:
    """Build a pilot. `seed` drives its random habits; `skill` in [0, 8] trades careful aim for wild flying."""
    rng = seed & 0xFFFFFFFF

    def roll(bound: int) -> int:
        nonlocal rng
        rng, value = mulberry32(rng)
        return value % bound

    def pilot(s: State) -> int:
        ship = s.ship
        if not ship.alive:
            return 0
        # Nearest debris on the torus, in whole units (>> 16) to keep products small, first index wins ties.
        best = -1
        best_dist = 0
        tx = ty = 0
        for j, d in enumerate(s.debris):
            dx = wrap_delta(d.x - ship.x) >> 16
            dy = wrap_delta(d.y - ship.y) >> 16
            dist = dx * dx + dy * dy
            if best < 0 or dist < best_dist:
                best, best_dist, tx, ty = j, dist, dx, dy
        if best < 0:
            # Nothing to shoot, so drift and turn slowly while the next wave arrives.
            return RIGHT if roll(4) == 0 else 0
        hx = cos(ship.angle) >> 8  # heading in Q8
        hy = sin(ship.angle) >> 8
        cross = hx * ty - hy * tx  # positive means the target is clockwise, an angle increase
        dot = hx * tx + hy * ty
        slack = (abs(dot) * (9 - skill)) >> 4
        bits = 0
        if cross > slack:
            bits |= RIGHT
        elif cross < -slack:
            bits |= LEFT
        if dot > 0 and abs(cross) <= abs(dot) >> 2:
            bits |= FIRE
        # The rolls below only happen when their distance test passes, the same short circuit as the TS.
        if best_dist > 300 * 300 and roll(8) < 2:
            bits |= THRUST_BIT
        if best_dist < 70 * 70 and roll(16) < skill:
            bits |= SHIELD
        if roll(64) == 0:
            bits |= THRUST_BIT
        return bits

    return pilot
