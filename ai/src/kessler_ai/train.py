"""Train the pilot with PPO, track the run in MLflow, export it to ONNX, and score it.

Intent. One command, one YAML file, one reproducible run. The config fixes every seed and setting, and
the whole config goes into MLflow as params, so any run can be read back and repeated. The run ends
with the things that decide whether a model is worth shipping, all logged to the same MLflow run:
the exported ONNX file and its SHA-256, the PyTorch versus ONNX Runtime parity report, and the score
on the fixed evaluation fields next to random play and the scripted pilot.

Usage, from ai/:  uv run --group train python -m kessler_ai.train --config configs/ppo.yaml
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

os.environ.setdefault("MLFLOW_DISABLE_AGENT_HINT", "1")

import mlflow
import numpy as np
import torch
import yaml
from stable_baselines3 import PPO
from stable_baselines3.common.callbacks import BaseCallback
from stable_baselines3.common.logger import HumanOutputFormat, KVWriter, Logger
from stable_baselines3.common.utils import set_random_seed
from stable_baselines3.common.vec_env import DummyVecEnv, SubprocVecEnv, VecMonitor

from . import evaluate
from .env import KesslerEnv
from .export import OPSET, check_parity, export_onnx, parity, sample_observations

AI_DIR = Path(__file__).resolve().parents[2]
DEFAULT_TRACKING = f"sqlite:///{AI_DIR / 'mlruns' / 'mlflow.db'}"
EXPERIMENT = "kessler-pilot"


class MLflowOutput(KVWriter):
    """Sends everything SB3 logs (rollout/*, train/*, time/*) to the active MLflow run, per iteration."""

    def write(self, key_values: dict[str, Any], key_excluded: dict[str, Any], step: int = 0) -> None:
        metrics = {
            k: float(v)
            for k, v in key_values.items()
            if isinstance(v, (int, float, np.integer, np.floating)) and "mlflow" not in (key_excluded.get(k) or ())
        }
        if metrics:
            mlflow.log_metrics(metrics, step=step)

    def close(self) -> None:
        pass


class ScoreCallback(BaseCallback):
    """Adds the game score and wave of recent episodes, which the shaped reward alone hides."""

    def _on_step(self) -> bool:
        return True

    def _on_rollout_end(self) -> None:
        buf = self.model.ep_info_buffer
        if buf:
            self.logger.record("rollout/ep_score_mean", float(np.mean([e["score"] for e in buf])))
            self.logger.record("rollout/ep_wave_mean", float(np.mean([e["wave"] for e in buf])))


def flatten(d: dict[str, Any], prefix: str = "") -> dict[str, Any]:
    out: dict[str, Any] = {}
    for k, v in d.items():
        key = f"{prefix}{k}"
        if isinstance(v, dict):
            out.update(flatten(v, f"{key}."))
        else:
            out[key] = v
    return out


def git_commit() -> str:
    try:
        return subprocess.run(
            ["git", "rev-parse", "--short", "HEAD"],  # noqa: S607 - git from PATH is the point
            cwd=AI_DIR,
            capture_output=True,
            text=True,
            check=True,
        ).stdout.strip()
    except (OSError, subprocess.CalledProcessError):
        return "unknown"


def make_env(cfg: dict[str, Any]):
    env_kwargs = cfg["env"]
    venv_cls = SubprocVecEnv if cfg.get("vec_env") == "subproc" else DummyVecEnv
    fns = [lambda: KesslerEnv(**env_kwargs) for _ in range(cfg["n_envs"])]
    venv = venv_cls(fns)
    venv.seed(cfg["seed"])  # env i gets seed + i, so the training fields are fixed by the config
    return VecMonitor(venv, info_keywords=("score", "wave"))


def train(cfg: dict[str, Any], out_dir: Path, tracking_uri: str) -> dict[str, Any]:
    set_random_seed(cfg["seed"])
    torch.set_num_threads(cfg.get("torch_threads", 1))
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "config.yaml").write_text(yaml.safe_dump(cfg, sort_keys=False))

    mlflow.set_tracking_uri(tracking_uri)
    if mlflow.get_experiment_by_name(EXPERIMENT) is None:
        artifacts = (AI_DIR / "mlruns" / "artifacts").resolve()
        mlflow.create_experiment(EXPERIMENT, artifact_location=artifacts.as_uri())
    mlflow.set_experiment(EXPERIMENT)

    with mlflow.start_run(run_name=cfg["run_name"]) as run:
        mlflow.log_params(flatten(cfg))
        mlflow.set_tags({"git_commit": git_commit(), "torch": torch.__version__})

        venv = make_env(cfg)
        model = PPO(
            "MlpPolicy",
            venv,
            seed=cfg["seed"],
            device="cpu",
            verbose=0,
            policy_kwargs={"net_arch": cfg["policy"]["net_arch"]},
            **cfg["ppo"],
        )
        model.set_logger(Logger(folder=None, output_formats=[HumanOutputFormat(sys.stdout), MLflowOutput()]))
        t0 = time.perf_counter()
        model.learn(total_timesteps=cfg["total_timesteps"], callback=ScoreCallback(), progress_bar=False)
        train_seconds = time.perf_counter() - t0
        venv.close()
        mlflow.log_metric("train_seconds", train_seconds)

        model.save(out_dir / "model.zip")
        onnx_path = out_dir / "pilot.onnx"
        sha = export_onnx(model, onnx_path)
        par = parity(model, onnx_path, sample_observations(model, cfg["eval"].get("parity_samples", 2000)))
        mlflow.log_metrics({f"parity/{k}": v for k, v in par.items()})
        check_parity(par)

        seeds = evaluate.EVAL_SEEDS[: cfg["eval"]["seeds"]]
        env_eval = {"frame_skip": cfg["env"]["frame_skip"], "max_ticks": cfg["eval"].get("max_ticks", 72_000)}
        report = evaluate.compare(str(onnx_path), env_eval, seeds, cfg["eval"].get("workers", 6))
        for kind in ("random", "scripted", "onnx"):
            mlflow.log_metrics({f"eval/{kind}/{k}": v for k, v in report[kind]["summary"].items()})

        summary = {
            "run_id": run.info.run_id,
            "run_name": cfg["run_name"],
            "git_commit": git_commit(),
            "onnx_sha256": sha,
            "onnx_bytes": onnx_path.stat().st_size,
            "opset": OPSET,
            "train_seconds": round(train_seconds, 1),
            "parity": par,
            "eval": {k: report[k]["summary"] for k in ("random", "scripted", "onnx")},
        }
        (out_dir / "eval.json").write_text(json.dumps(report, indent=1) + "\n")
        (out_dir / "summary.json").write_text(json.dumps(summary, indent=1) + "\n")
        mlflow.set_tag("onnx_sha256", sha)
        for name in ("pilot.onnx", "model.zip", "eval.json", "summary.json", "config.yaml"):
            mlflow.log_artifact(str(out_dir / name))
        return summary


def main() -> None:
    ap = argparse.ArgumentParser(description="Train the Kessler Run pilot with PPO.")
    ap.add_argument("--config", type=Path, required=True)
    ap.add_argument("--out", type=Path, help="output folder (default out/<run_name>)")
    ap.add_argument("--tracking-uri", default=os.environ.get("MLFLOW_TRACKING_URI", DEFAULT_TRACKING))
    args = ap.parse_args()
    cfg = yaml.safe_load(args.config.read_text())
    out = args.out or AI_DIR / "out" / cfg["run_name"]
    summary = train(cfg, out, args.tracking_uri)
    print(json.dumps(summary, indent=1))


if __name__ == "__main__":
    main()
