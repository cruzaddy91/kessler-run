"""Replay speed of the Python simulation, for sizing the verifier's run-length cap (ADR 0004).

Usage: uv run python bench/bench_replay.py

Prints ticks per second for each golden replay (real play), and for a synthetic worst case that
holds the most expensive tick the rules allow on every tick: 64 pieces of debris (MAX_DEBRIS), 5
live bullets that miss everything (so each one scans every piece), and a vulnerable ship that
scans every piece too. Real runs are far cheaper; the cap is sized against the worst case.
"""

from __future__ import annotations

import json
import platform
import time
from pathlib import Path

from kessler_sim import create_initial_state, replay
from kessler_sim.fixed import fx
from kessler_sim.state import MAX_BULLETS, MAX_DEBRIS, Bullet, Debris
from kessler_sim.step import advance

REPO = Path(__file__).resolve().parents[2]
CAP_TICKS = 72_000  # 20 minutes at 60 ticks per second, the verifier's cap


def best_of(n: int, fn) -> float:
    best = float("inf")
    for _ in range(n):
        t0 = time.perf_counter()
        fn()
        best = min(best, time.perf_counter() - t0)
    return best


def fixtures() -> None:
    for path in sorted((REPO / "fixtures" / "replays").glob("*.json")):
        fx_ = json.loads(path.read_text())
        dt = best_of(5, lambda f=fx_: replay(f["seed"], f["inputs"]))
        print(f"{fx_['name']:<26} {fx_['ticks']:>6} ticks  {fx_['ticks'] / dt:>9,.0f} ticks/s")


def worst_case() -> float:
    s = create_initial_state(1)
    # Debris parked in a band near the top edge; bullets fly sideways far below it.
    s.debris = [Debris(fx(16 * (i % 32) + 8), fx(20 + 30 * (i // 32)), 0, 0, 0, 7, 0, i) for i in range(MAX_DEBRIS)]
    s.ship.invuln = 0
    ticks = 20_000

    def run() -> None:
        s.bullets = [Bullet(fx(100 + 150 * k), fx(600), fx(9), 0, 10**9) for k in range(MAX_BULLETS)]
        for _ in range(ticks):
            advance(s, 0)

    dt = best_of(3, run)
    assert len(s.debris) == MAX_DEBRIS and len(s.bullets) == MAX_BULLETS and s.ship.alive
    return ticks / dt


if __name__ == "__main__":
    print(f"Python {platform.python_version()} on {platform.machine()} ({platform.processor() or 'cpu'})")
    fixtures()
    rate = worst_case()
    print(f"{'synthetic worst case':<26} {'':>6}        {rate:>9,.0f} ticks/s")
    print(f"cap {CAP_TICKS:,} ticks at worst case: {CAP_TICKS / rate:.2f} s on this machine")
