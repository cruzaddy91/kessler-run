"""Run-length encoded input logs and headless replay, a port of web/src/sim/replay.ts.

A run is a seed plus one input bitmask per tick, stored as ``[bits, count]`` pairs. ``replay`` is
what the API calls to verify a submitted score. It steps in place and hashes only the ticks it is
asked to, because hashing every tick would cost more than stepping.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass, field

from .hash import hash_state
from .state import GAME_OVER, INPUT_MASK, State
from .step import advance, create_initial_state

RlePair = tuple[int, int]


def encode_rle(inputs: Iterable[int]) -> list[list[int]]:
    out: list[list[int]] = []
    for raw in inputs:
        bits = raw & INPUT_MASK
        if out and out[-1][0] == bits:
            out[-1][1] += 1
        else:
            out.append([bits, 1])
    return out


def decode_rle(pairs: Iterable[Sequence[int]]) -> list[int]:
    out: list[int] = []
    for bits, count in pairs:
        if not isinstance(count, int) or isinstance(count, bool) or count < 1:
            raise ValueError(f"bad run length {count!r}")
        out.extend([bits & INPUT_MASK] * count)
    return out


@dataclass
class ReplayResult:
    score: int
    ticks: int
    game_over: bool
    final_hash: int
    state: State
    #: Tick at which the phase first became game over, or None.
    game_over_tick: int | None
    #: hash_state after each tick listed in ``hash_ticks``, keyed by tick.
    hashes: dict[int, int] = field(default_factory=dict)


def replay(
    seed: int,
    pairs: Iterable[Sequence[int]],
    *,
    hash_every: int = 0,
    stop_at_game_over: bool = False,
) -> ReplayResult:
    """Replay a run from its seed and RLE input pairs.

    ``hash_every`` records the hash after every n-th tick (0 records none). ``stop_at_game_over``
    stops stepping on the tick the game ends; the verifier uses it so trailing input after game over
    costs nothing and can be detected by comparing ``ticks`` with the submitted length.
    """
    s = create_initial_state(seed)
    hashes: dict[int, int] = {}
    over_tick: int | None = None
    stop = False
    for bits, count in pairs:
        b = bits & INPUT_MASK
        for _ in range(count):
            advance(s, b)
            if hash_every and s.tick % hash_every == 0:
                hashes[s.tick] = hash_state(s)
            if over_tick is None and s.phase == GAME_OVER:
                over_tick = s.tick
                if stop_at_game_over:
                    stop = True
                    break
        if stop:
            break
    return ReplayResult(
        score=s.score,
        ticks=s.tick,
        game_over=s.phase == GAME_OVER,
        final_hash=hash_state(s),
        state=s,
        game_over_tick=over_tick,
        hashes=hashes,
    )
