"""KesslerEnv: the Gymnasium environment the Phase 4 pilot trains in (ADR 0008).

Intent. The pilot must learn the real game, not a copy of it, so the environment drives the same
``kessler_sim.advance`` the API verifies with, and keeps every input bit it sends. At any point the
run so far is an ordinary input log: ``inputs_rle()`` replays through ``kessler_sim.replay`` to the
same hash and score, so an AI run can be raced, verified, or studied like a human one.

One decision covers ``frame_skip`` ticks (4 by default, 15 decisions a second). The action picks
turn (none, left, right), thrust, fire, and shield; it is held for the whole skip. If the game ends
inside a skip, stepping stops on that tick, so the log never carries input after game over.

Reward is the score gained (in hundreds, so a small piece is 1.0), minus ``death_penalty`` for each
tug lost, plus ``step_bonus`` per decision while alive. Episodes end at game over (terminated) or at
``max_ticks`` (truncated; 72,000 is the API's run cap).
"""

from __future__ import annotations

from typing import Any

import gymnasium as gym
import numpy as np
from gymnasium import spaces
from kessler_sim import GAME_OVER, State, advance, create_initial_state, encode_rle, hash_state
from kessler_sim.state import FIRE, LEFT, RIGHT, SHIELD, THRUST_BIT

from .observe import OBS_SIZE, observe

API_MAX_TICKS = 72_000
TURN_BITS = (0, LEFT, RIGHT)


def action_bits(action: Any) -> int:
    """The 5-bit input for a ``[turn, thrust, fire, shield]`` action."""
    turn, thrust, fire, shield = (int(a) for a in action)
    return TURN_BITS[turn] | (THRUST_BIT if thrust else 0) | (FIRE if fire else 0) | (SHIELD if shield else 0)


class KesslerEnv(gym.Env):
    metadata = {"render_modes": []}  # noqa: RUF012  (Gymnasium reads this class attribute)

    def __init__(
        self,
        frame_skip: int = 4,
        max_ticks: int = API_MAX_TICKS,
        death_penalty: float = 3.0,
        step_bonus: float = 0.0,
    ) -> None:
        if frame_skip < 1:
            raise ValueError("frame_skip must be at least 1")
        if not 1 <= max_ticks <= API_MAX_TICKS:
            raise ValueError(f"max_ticks must be 1 to {API_MAX_TICKS}")
        self.frame_skip = frame_skip
        self.max_ticks = max_ticks
        self.death_penalty = death_penalty
        self.step_bonus = step_bonus
        self.action_space = spaces.MultiDiscrete([3, 2, 2, 2])
        self.observation_space = spaces.Box(-1.0, 1.0, shape=(OBS_SIZE,), dtype=np.float32)
        self.game_seed = 0
        self.state: State | None = None
        self.inputs: list[int] = []

    def reset(self, *, seed: int | None = None, options: dict[str, Any] | None = None):
        super().reset(seed=seed)
        # options={"game_seed": n} plays a chosen field; otherwise the Gymnasium RNG picks one, so
        # reset(seed=k) is reproducible either way.
        if options and "game_seed" in options:
            self.game_seed = int(options["game_seed"]) & 0xFFFFFFFF
        else:
            self.game_seed = int(self.np_random.integers(0, 2**32))
        self.state = create_initial_state(self.game_seed)
        self.inputs = []
        return observe(self.state), self._info()

    def step(self, action):
        s = self.state
        if s is None:
            raise RuntimeError("call reset() before step()")
        bits = action_bits(action)
        score0 = s.score
        deaths = 0
        for _ in range(self.frame_skip):
            if s.phase == GAME_OVER or s.tick >= self.max_ticks:
                break
            alive = s.ship.alive
            advance(s, bits)
            self.inputs.append(bits)
            if alive and not s.ship.alive:
                deaths += 1
        terminated = s.phase == GAME_OVER
        truncated = not terminated and s.tick >= self.max_ticks
        reward = (s.score - score0) / 100.0 - self.death_penalty * deaths
        if s.ship.alive:
            reward += self.step_bonus
        info = self._info()
        info["deaths"] = deaths
        return observe(s), float(reward), terminated, truncated, info

    def inputs_rle(self) -> list[list[int]]:
        """The run so far as ``[bits, count]`` pairs, the format the API and the replays use."""
        return encode_rle(self.inputs)

    def state_hash(self) -> int:
        """FNV-1a hash of the current state, the same value replay() reports. On demand only: hashing
        costs more than stepping, so it is never computed per decision."""
        assert self.state is not None
        return hash_state(self.state)

    def _info(self) -> dict[str, Any]:
        s = self.state
        assert s is not None
        return {"game_seed": self.game_seed, "score": s.score, "tick": s.tick, "lives": s.lives, "wave": s.wave}
