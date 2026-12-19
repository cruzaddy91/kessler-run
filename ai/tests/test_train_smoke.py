"""End-to-end smoke run of the training pipeline (train, export, parity, evaluate, MLflow).

Needs the train dependency group; the plain env tests skip it. CI runs it with
``uv run --group train pytest tests/test_train_smoke.py``. It proves the plumbing, not the pilot.
"""

from __future__ import annotations

from pathlib import Path

import pytest

pytest.importorskip("torch")
pytest.importorskip("stable_baselines3")

import yaml

CONFIG = Path(__file__).resolve().parents[1] / "configs" / "smoke.yaml"


def test_smoke_train_exports_and_evaluates(tmp_path: Path) -> None:
    import mlflow

    from kessler_ai.policy import OnnxPilot
    from kessler_ai.train import EXPERIMENT, train  # first: it quiets MLflow's import banner

    cfg = yaml.safe_load(CONFIG.read_text())
    tracking = f"sqlite:///{tmp_path / 'mlflow.db'}"
    summary = train(cfg, tmp_path / "out", tracking)

    onnx = tmp_path / "out" / "pilot.onnx"
    assert onnx.stat().st_size < 200_000
    assert summary["parity"]["action_agreement"] == 1.0
    assert summary["parity"]["max_abs_diff"] < 1e-4
    for kind in ("random", "scripted", "onnx"):
        assert summary["eval"][kind]["episodes"] == cfg["eval"]["seeds"]

    pilot = OnnxPilot(onnx)
    action = pilot(__import__("numpy").zeros(87, dtype="float32"))
    assert action.shape == (4,)

    mlflow.set_tracking_uri(tracking)
    run = mlflow.get_run(summary["run_id"])
    assert run.data.metrics["parity/action_agreement"] == 1.0
    assert "eval/onnx/score_mean" in run.data.metrics
    assert any(k.startswith("train/") for k in run.data.metrics)
    assert mlflow.get_experiment_by_name(EXPERIMENT) is not None
