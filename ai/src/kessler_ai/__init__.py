"""Kessler Run AI pilot (Phase 4): a Gymnasium environment over the deterministic simulation."""

from gymnasium.envs.registration import register

from .env import API_MAX_TICKS, KesslerEnv, action_bits
from .observe import NEAREST, OBS_SIZE, observe

register(id="KesslerRun-v0", entry_point="kessler_ai.env:KesslerEnv")

__all__ = ["API_MAX_TICKS", "NEAREST", "OBS_SIZE", "KesslerEnv", "action_bits", "observe"]
