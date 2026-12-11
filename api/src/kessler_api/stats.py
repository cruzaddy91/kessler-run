"""Gameplay statistics, derived only from verified runs (Phase 3).

Intent. Every number here comes from a run the server replayed and accepted, so a client cannot
inflate it. Each accepted run adds a fixed set of counter deltas to one STATS item, inside the same
transaction that stores the run. Reading the stats is one GetItem, never a scan.

Counter names, all non-negative integers:

    runs, ranked, ticks, score        totals over every verified run
    thrust, fire, turn                ticks with that input held, summed over runs
    w<N>                              runs that ended on wave N (N capped at WAVE_CAP, so w50 means 50+)
    d<YYYYMMDD>                       runs verified on that UTC day
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from datetime import UTC, datetime, timedelta

WAVE_CAP = 50
DAYS = 14
LEFT, RIGHT, THRUST, FIRE = 1, 2, 4, 8


def input_mix(pairs: Iterable[Sequence[int]]) -> dict[str, int]:
    """Ticks with turn, thrust, and fire held. Counts ticks, not key presses."""
    thrust = fire = turn = 0
    for bits, count in pairs:
        if bits & THRUST:
            thrust += count
        if bits & FIRE:
            fire += count
        if bits & (LEFT | RIGHT):
            turn += count
    return {"thrust": thrust, "fire": fire, "turn": turn}


def day_key(epoch_ms: int) -> str:
    return "d" + datetime.fromtimestamp(epoch_ms / 1000, UTC).strftime("%Y%m%d")


def deltas(
    *, ranked: bool, ticks: int, score: int, wave: int, created_ms: int, pairs: Iterable[Sequence[int]]
) -> dict[str, int]:
    """The counter increments one verified run contributes. Zero-valued entries are left out."""
    out = {
        "runs": 1,
        "ranked": 1 if ranked else 0,
        "ticks": ticks,
        "score": score,
        f"w{min(max(wave, 1), WAVE_CAP)}": 1,
        day_key(created_ms): 1,
        **input_mix(pairs),
    }
    return {k: v for k, v in out.items() if v}


def summarize(counters: dict[str, int], now: float, best_score: int) -> dict[str, object]:
    """Shape raw counters into StatsOut field names (snake_case; the model serializes camelCase)."""
    runs = counters.get("runs", 0)
    ticks = counters.get("ticks", 0)
    waves = sorted((int(k[1:]), v) for k, v in counters.items() if k[0] == "w" and k[1:].isdigit())
    today = datetime.fromtimestamp(now, UTC).date()
    daily = []
    for back in range(DAYS - 1, -1, -1):
        day = today - timedelta(days=back)
        daily.append({"date": day.isoformat(), "runs": counters.get("d" + day.strftime("%Y%m%d"), 0)})
    return {
        "schema_version": 1,
        "runs": runs,
        "ranked_runs": counters.get("ranked", 0),
        "race_runs": runs - counters.get("ranked", 0),
        "total_ticks": ticks,
        "average_score": round(counters.get("score", 0) / runs) if runs else 0,
        "average_ticks": round(ticks / runs) if runs else 0,
        "best_score": best_score,
        "input_share": {
            "thrust": round(counters.get("thrust", 0) / ticks, 4) if ticks else 0,
            "fire": round(counters.get("fire", 0) / ticks, 4) if ticks else 0,
            "turn": round(counters.get("turn", 0) / ticks, 4) if ticks else 0,
        },
        "waves": [{"wave": w, "runs": n} for w, n in waves],
        "daily": daily,
    }
