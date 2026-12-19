"""The committed pilot: the file matches its recorded SHA-256, stays small, and plays legal, replayable runs.

The hash check needs nothing extra. Playing needs ONNX Runtime from the train group, so it skips in
the plain environment run.
"""

from __future__ import annotations

import hashlib
from pathlib import Path

import pytest

MODELS = Path(__file__).resolve().parents[1] / "models"
ONNX = MODELS / "pilot-v1.onnx"


def test_model_matches_recorded_hash_and_size() -> None:
    recorded = (MODELS / "pilot-v1.onnx.sha256").read_text().split()[0]
    assert hashlib.sha256(ONNX.read_bytes()).hexdigest() == recorded
    assert ONNX.stat().st_size < 200_000
    assert recorded in (MODELS / "MODEL_CARD.md").read_text()


def test_model_plays_a_replayable_run() -> None:
    pytest.importorskip("onnxruntime")
    from kessler_sim import replay

    from kessler_ai.env import KesslerEnv
    from kessler_ai.policy import OnnxPilot

    pilot = OnnxPilot(ONNX)
    results = []
    for _ in range(2):  # the policy is deterministic, so two plays of one field are identical
        env = KesslerEnv(max_ticks=6000)
        obs, info = env.reset(options={"game_seed": 10_000})
        done = False
        while not done:
            obs, _, terminated, truncated, info = env.step(pilot(obs))
            done = terminated or truncated
        results.append((info["score"], env.state_hash(), env.inputs_rle()))
    assert results[0] == results[1]
    score, final_hash, inputs = results[0]
    assert score > 0
    replayed = replay(10_000, inputs)
    assert replayed.final_hash == final_hash
    assert replayed.score == score


def test_browser_weights_and_contract_fixture_are_current() -> None:
    pytest.importorskip("onnxruntime")
    import subprocess
    import sys

    script = Path(__file__).resolve().parents[1] / "scripts" / "export_web.py"
    r = subprocess.run([sys.executable, str(script), "--check"], capture_output=True, text=True, check=False)  # noqa: S603
    assert r.returncode == 0, r.stderr or r.stdout
