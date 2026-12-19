"""How much a verified run's input log looks like a program flew it (Phase 4d, ADR 0011).

Intent. Replay proves a run is real, not that a person played it (ADR 0004). This module scores the
input log against limits of human hands, using the log alone. It only flags. A high score never
rejects a run, changes its rank, or reaches any response, because a false positive would punish a
real player.

There were no human runs to learn from when this was written, so nothing here is fitted to people.
Each signal is a physical argument, and the bots in ``ai/scripts/eval_bot_score.py`` check that it
catches what it should:

    beat     key changes that all land on one beat of every 4 to 8 ticks. A policy that decides every
             4 ticks does this perfectly; hands have no such clock.
    blips    key presses that last a single tick (17 ms). People hold a key for several ticks.
    steering how often turn, thrust, and shield change per second, over the whole run. Fire is left
             out, because mashing it is something people really do.

Each signal maps to 0 to 1 with a linear ramp, and the score is the largest, times 100. The largest,
not the mean, so a bot that hides one habit is still judged on the others, and a flag always has one
plain reason. Runs with too few key changes get no score at all: None means "cannot tell", not "human".
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence

TICK_HZ = 60
BITS = (1, 2, 4, 8, 16)
FIRE = 8

#: Fewer ticks with a key change than this and the run is not scored.
MIN_CHANGES = 60
#: Scores at or above this count as flagged.
FLAG_AT = 50

# Beats of 2 and 3 ticks are left out on purpose. A phone whose timers are throttled to 30 or 20 Hz
# applies a real player's keys on exactly those beats.
BEATS = range(4, 9)

# (no suspicion at or below, certain at or above) for each signal.
BEAT_RAMP = (0.60, 0.90)
BLIP_RAMP = (0.20, 0.60)
STEER_RAMP = (8.0, 16.0)


def _ramp(x: float, lo_hi: tuple[float, float]) -> float:
    lo, hi = lo_hi
    return min(1.0, max(0.0, (x - lo) / (hi - lo)))


def features(pairs: Iterable[Sequence[int]]) -> dict[str, float]:
    """The raw measurements, in one pass over the canonical ``[bits, count]`` pairs."""
    residues = {b: [0] * b for b in BEATS}
    pressed_at: dict[int, int] = {}
    changes = presses = blips = steers = 0
    prev = tick = 0
    for bits, count in pairs:
        diff = bits ^ prev
        if diff:
            changes += 1
            for b, seen in residues.items():
                seen[tick % b] += 1
            for bit in BITS:
                if not diff & bit:
                    continue
                if bit != FIRE:
                    steers += 1
                if bits & bit:
                    pressed_at[bit] = tick
                else:
                    presses += 1
                    blips += tick - pressed_at.pop(bit) == 1
        prev = bits
        tick += count
    return {
        "changes": changes,
        "beat": max(max(seen) for seen in residues.values()) / changes if changes else 0.0,
        "blips": blips / presses if presses else 0.0,
        "steering": steers * TICK_HZ / tick if tick else 0.0,
    }


def bot_score(pairs: Iterable[Sequence[int]]) -> int | None:
    """0 (nothing unusual) to 100 (no hand does this), or None when the run has too little input."""
    f = features(pairs)
    if f["changes"] < MIN_CHANGES:
        return None
    worst = max(_ramp(f["beat"], BEAT_RAMP), _ramp(f["blips"], BLIP_RAMP), _ramp(f["steering"], STEER_RAMP))
    return round(100 * worst)
