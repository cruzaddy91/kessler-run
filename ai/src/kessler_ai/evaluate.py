"""Score a pilot on 100 fixed fields and compare it with random play and the scripted pilot.

Intent. A training curve only says the reward went up; this says whether the pilot is any good. Every
pilot plays the same fixed game seeds, which training never asks for by name, up to the API's
72,000-tick cap, and the summary reports what a player would care about: score (mean, median, and
p10 for the bad games), how long the ship survived, how far it got, and how often the game ended.

The scripted pilot decides every tick, the way the golden replays were recorded. The random and
trained pilots decide every ``frame_skip`` ticks through KesslerEnv, the way the trained pilot will
play in the browser. Episodes run in a process pool because each one is independent.
"""

from __future__ import annotations

import argparse
import json
from concurrent.futures import ProcessPoolExecutor
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

import numpy as np
from kessler_sim import GAME_OVER, INPUT_MASK, advance, create_initial_state

from .env import API_MAX_TICKS, KesslerEnv
from .pilot import create_pilot

EVAL_SEEDS = tuple(range(10_000, 10_100))
PILOT_SKILL = 6  # the skilled pilot of the pilot-steady replay


@dataclass(frozen=True)
class Episode:
    seed: int
    score: int
    ticks: int
    wave: int
    game_over: bool


def play_scripted(seed: int, max_ticks: int = API_MAX_TICKS) -> Episode:
    s = create_initial_state(seed)
    pilot = create_pilot(seed, PILOT_SKILL)
    while s.phase != GAME_OVER and s.tick < max_ticks:
        advance(s, pilot(s) & INPUT_MASK)
    return Episode(seed, s.score, s.tick, s.wave, s.phase == GAME_OVER)


def play_env(seed: int, decide: Any, env_kwargs: dict[str, Any]) -> Episode:
    env = KesslerEnv(**env_kwargs)
    obs, info = env.reset(options={"game_seed": seed})
    terminated = truncated = False
    while not (terminated or truncated):
        obs, _, terminated, truncated, info = env.step(decide(obs))
    return Episode(seed, info["score"], info["tick"], info["wave"], terminated)


_ONNX: dict[str, Any] = {}  # one session per worker process and model path


def _episode(job: tuple[str, int, str | None, dict[str, Any]]) -> Episode:
    kind, seed, model, env_kwargs = job
    if kind == "scripted":
        return play_scripted(seed, env_kwargs.get("max_ticks", API_MAX_TICKS))
    if kind == "random":
        rng = np.random.default_rng(seed)  # its own stream per field, so results do not depend on workers
        return play_env(seed, lambda _obs: rng.integers((0, 0, 0, 0), (3, 2, 2, 2)), env_kwargs)
    if kind == "onnx":
        from .policy import OnnxPilot

        if model not in _ONNX:
            _ONNX[model] = OnnxPilot(model)
        return play_env(seed, _ONNX[model], env_kwargs)
    raise ValueError(f"unknown pilot kind {kind!r}")


def run(
    kind: str,
    seeds: tuple[int, ...] = EVAL_SEEDS,
    model: str | None = None,
    env_kwargs: dict[str, Any] | None = None,
    workers: int = 6,
) -> list[Episode]:
    jobs = [(kind, seed, model, env_kwargs or {}) for seed in seeds]
    if workers <= 1:
        return [_episode(j) for j in jobs]
    with ProcessPoolExecutor(max_workers=workers) as pool:
        return list(pool.map(_episode, jobs))


def summarize(episodes: list[Episode]) -> dict[str, float]:
    scores = np.array([e.score for e in episodes], dtype=np.float64)
    ticks = np.array([e.ticks for e in episodes], dtype=np.float64)
    return {
        "episodes": len(episodes),
        "score_mean": float(scores.mean()),
        "score_median": float(np.median(scores)),
        "score_p10": float(np.percentile(scores, 10)),
        "score_max": float(scores.max()),
        "survival_ticks_mean": float(ticks.mean()),
        "wave_mean": float(np.mean([e.wave for e in episodes])),
        "game_over_rate": float(np.mean([e.game_over for e in episodes])),
    }


def compare(model: str | None, env_kwargs: dict[str, Any], seeds: tuple[int, ...], workers: int) -> dict[str, Any]:
    """Summaries for random, scripted, and (when a model is given) the trained pilot, on the same seeds."""
    kinds = ["random", "scripted"] + (["onnx"] if model else [])
    report: dict[str, Any] = {"seeds": [seeds[0], seeds[-1]], "env": env_kwargs}
    for kind in kinds:
        episodes = run(kind, seeds, model, env_kwargs, workers)
        report[kind] = {"summary": summarize(episodes), "episodes": [asdict(e) for e in episodes]}
    return report


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--model", help="exported .onnx pilot; leave out to score only the baselines")
    ap.add_argument("--seeds", type=int, default=len(EVAL_SEEDS))
    ap.add_argument("--workers", type=int, default=6)
    ap.add_argument("--out", type=Path, help="write the full report as JSON here")
    args = ap.parse_args()
    report = compare(args.model, {}, EVAL_SEEDS[: args.seeds], args.workers)
    for kind in ("random", "scripted", "onnx"):
        if kind in report:
            print(kind, json.dumps(report[kind]["summary"]))
    if args.out:
        args.out.write_text(json.dumps(report, indent=1) + "\n")


if __name__ == "__main__":
    main()
