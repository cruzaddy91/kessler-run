"""Measure the API's bot score on bots we know are bots (Phase 4d, ADR 0011).

    uv run --group train python scripts/eval_bot_score.py [--games 200] [--workers 6] [--out FILE]

Intent. The score in ``api/src/kessler_api/botscore.py`` rests on limits of human hands, not on
training data, so this answers one question: which bots does it catch? It flies every pilot this repo
has, plus versions that try to hide, and reports how many runs are flagged and what hiding costs in
points. Evasive bots fly closed loop: the game sees the disguised input, so their scores are honest.

    scripted     the title-screen pilot, deciding every tick
    random       random actions every 4 ticks
    ppo          the trained pilot as shipped, every 4 ticks
    ppo_uneven   the trained pilot, deciding every 3 to 8 ticks at random
    ppo_delay    the trained pilot, each action arriving 0 to 6 ticks late
    ppo_hands    the trained pilot behind a slow hand: about 14 ticks of reaction time, and every key
                 stays down or up for at least 4 ticks

It cannot measure false positives. That needs human runs, and there were none.
The scorer is imported from the API's source folder, so the measured code is the shipped code; it
uses only the standard library, so the API's dependencies are not needed here.
"""

from __future__ import annotations

import argparse
import json
import random
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np
from kessler_sim import GAME_OVER, advance, create_initial_state, encode_rle

from kessler_ai.env import API_MAX_TICKS, action_bits
from kessler_ai.observe import observe
from kessler_ai.pilot import create_pilot

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "api" / "src"))
from kessler_api.botscore import FLAG_AT, bot_score, features  # noqa: E402

KINDS = ("scripted", "random", "ppo", "ppo_uneven", "ppo_delay", "ppo_hands")
FIRST_SEED = 30_000  # not the evaluation seeds (10,000s) and not the seeds explored while designing
MODEL = ROOT / "ai" / "models" / "pilot-v1.onnx"
_MODEL: dict[str, object] = {}


def _policy(state):
    if "ppo" not in _MODEL:
        from kessler_ai.policy import OnnxPilot

        _MODEL["ppo"] = OnnxPilot(MODEL)
    return action_bits(_MODEL["ppo"](observe(state)))


def fly(kind: str, seed: int, max_ticks: int = API_MAX_TICKS) -> tuple[int, list[list[int]]]:
    """Play one game and return its score and input log."""
    rng = random.Random(f"{kind}:{seed}")
    s = create_initial_state(seed)
    scripted = create_pilot(seed)
    log: list[int] = []
    due: list[tuple[int, int]] = []  # (tick, bits) decisions on their way to the keys
    want = held = next_decision = 0
    still = [99] * 5  # ticks since each key last moved, for ppo_hands
    while s.phase != GAME_OVER and s.tick < max_ticks:
        t = s.tick
        if kind == "scripted":
            held = scripted(s)
        else:
            if t >= next_decision:
                bits = action_bits([rng.randrange(n) for n in (3, 2, 2, 2)]) if kind == "random" else _policy(s)
                late = {"ppo_delay": rng.randint(0, 6), "ppo_hands": max(6, round(rng.gauss(14, 3)))}.get(kind, 0)
                due.append((t + late, bits))
                next_decision = t + (rng.randint(3, 8) if kind in ("ppo_uneven", "ppo_hands") else 4)
            while due and due[0][0] <= t:
                want = due.pop(0)[1]
            if kind == "ppo_hands":
                for i in range(5):
                    if (held ^ want) >> i & 1 and still[i] >= 4 + int(rng.expovariate(0.35)):
                        held ^= 1 << i
                        still[i] = 0
                    still[i] += 1
            else:
                held = want
        advance(s, held)
        log.append(held)
    return s.score, encode_rle(log)


def _job(job: tuple[str, int]) -> dict:
    kind, seed = job
    score, pairs = fly(kind, seed)
    return {"kind": kind, "seed": seed, "score": score, "bot_score": bot_score(pairs), **features(pairs)}


def summarize(rows: list[dict]) -> dict[str, float]:
    judged = [r["bot_score"] for r in rows if r["bot_score"] is not None]
    out = {
        "games": len(rows),
        "unscored": len(rows) - len(judged),
        "flagged": sum(b >= FLAG_AT for b in judged) / len(rows),
        "bot_score_min": min(judged, default=0),
        "bot_score_median": float(np.median(judged)) if judged else 0.0,
        "game_score_mean": float(np.mean([r["score"] for r in rows])),
    }
    for name in ("beat", "blips", "steering"):
        lo, mid, hi = np.percentile([r[name] for r in rows], (5, 50, 95))
        out[name] = [round(float(v), 3) for v in (lo, mid, hi)]
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--games", type=int, default=200, help="games for each kind of bot")
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--out", type=Path, help="write the summary as JSON here")
    args = ap.parse_args()
    jobs = [(kind, FIRST_SEED + i) for kind in KINDS for i in range(args.games)]
    with ProcessPoolExecutor(args.workers) as pool:
        rows = list(pool.map(_job, jobs, chunksize=4))
    report = {kind: summarize([r for r in rows if r["kind"] == kind]) for kind in KINDS}
    for kind, summary in report.items():
        print(kind, json.dumps(summary))
    if args.out:
        args.out.write_text(json.dumps(report, indent=1) + "\n")


if __name__ == "__main__":
    main()
