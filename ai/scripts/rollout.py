"""Random-policy rollouts: environment throughput and the score a pilot has to beat.

    uv run python scripts/rollout.py --episodes 20

Every episode's input log is replayed through kessler_sim and must match the environment's own hash
and score, so this doubles as a large-sample check of the replay contract.
"""

from __future__ import annotations

import argparse
import statistics
import time

import numpy as np
from kessler_sim import replay

from kessler_ai import KesslerEnv


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--episodes", type=int, default=20)
    ap.add_argument("--max-ticks", type=int, default=72_000)
    ap.add_argument("--seed", type=int, default=0)
    args = ap.parse_args()

    env = KesslerEnv(max_ticks=args.max_ticks)
    rng = np.random.default_rng(args.seed)
    scores, ticks, decisions = [], 0, 0
    start = time.perf_counter()
    for ep in range(args.episodes):
        env.reset(seed=args.seed + ep)
        done = False
        while not done:
            _, _, terminated, truncated, _ = env.step(rng.integers([3, 2, 2, 2]))
            decisions += 1
            done = terminated or truncated
        scores.append(env.state.score)
        ticks += env.state.tick
    elapsed = time.perf_counter() - start

    mismatches = 0
    env2 = KesslerEnv(max_ticks=args.max_ticks)
    rng = np.random.default_rng(args.seed)
    for ep in range(args.episodes):
        env2.reset(seed=args.seed + ep)
        done = False
        while not done:
            _, _, terminated, truncated, _ = env2.step(rng.integers([3, 2, 2, 2]))
            done = terminated or truncated
        result = replay(env2.game_seed, env2.inputs_rle())
        if result.final_hash != env2.state_hash() or result.score != env2.state.score:
            mismatches += 1

    print(f"episodes {args.episodes}, decisions {decisions:,}, ticks {ticks:,}, {elapsed:.1f} s")
    print(f"throughput {decisions / elapsed:,.0f} decisions/s, {ticks / elapsed:,.0f} ticks/s (one core)")
    print(
        f"random policy score: mean {statistics.mean(scores):,.0f}, median {statistics.median(scores):,.0f}, "
        f"min {min(scores):,}, max {max(scores):,}"
    )
    print(f"replay contract: {args.episodes - mismatches} of {args.episodes} episodes match")
    return 1 if mismatches else 0


if __name__ == "__main__":
    raise SystemExit(main())
