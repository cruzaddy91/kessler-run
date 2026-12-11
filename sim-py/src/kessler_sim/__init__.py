"""Kessler Run deterministic simulation, a Python port of web/src/sim (ADR 0001).

The golden replays in fixtures/replays are the contract. This package must reproduce every hash in
them bit for bit, and the server uses it to verify submitted runs (ADR 0004).
"""

from .hash import hash_fields, hash_hex, hash_state
from .replay import ReplayResult, decode_rle, encode_rle, replay
from .state import GAME_OVER, INPUT_MASK, PLAYING, TICK_HZ, State
from .step import advance, create_initial_state, step, wave_count, wave_speed
from .trig import SIN_TABLE

__all__ = [
    "GAME_OVER",
    "INPUT_MASK",
    "PLAYING",
    "SIN_TABLE",
    "TICK_HZ",
    "ReplayResult",
    "State",
    "advance",
    "create_initial_state",
    "decode_rle",
    "encode_rle",
    "hash_fields",
    "hash_hex",
    "hash_state",
    "replay",
    "step",
    "wave_count",
    "wave_speed",
]
