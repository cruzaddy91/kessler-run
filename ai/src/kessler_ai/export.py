"""Export the trained actor to ONNX and prove ONNX Runtime agrees with PyTorch.

Intent. Only the actor ships: observation in, 9 action logits out. The value head is training-only, so
leaving it out keeps the file small. The opset is pinned so the same file loads the same way in every
runtime. The torch.export-based exporter (with onnxscript) is used, the supported path since
PyTorch 2.9, since the old TorchScript exporter is deprecated. The parity check feeds real observations
from play (not random noise, which never looks like a game) through both and requires the logits to
match closely and every chosen action to be identical.
"""

from __future__ import annotations

import hashlib
from pathlib import Path

import numpy as np
import torch
from stable_baselines3 import PPO

from .env import KesslerEnv
from .observe import OBS_SIZE
from .policy import OnnxPilot, logits_to_action

OPSET = 18  # the lowest opset the torch.export-based exporter writes
INPUT_NAME = "obs"
OUTPUT_NAME = "logits"
PARITY_ATOL = 1e-4


class Actor(torch.nn.Module):
    """The deterministic half of an SB3 ActorCriticPolicy: features, actor MLP, action logits."""

    def __init__(self, model: PPO) -> None:
        super().__init__()
        p = model.policy
        self.features = p.pi_features_extractor
        self.mlp = p.mlp_extractor.policy_net
        self.head = p.action_net

    def forward(self, obs: torch.Tensor) -> torch.Tensor:
        return self.head(self.mlp(self.features(obs)))


def export_onnx(model: PPO, path: Path) -> str:
    """Write the actor to ``path``; returns its SHA-256."""
    actor = Actor(model).eval().cpu()
    path.parent.mkdir(parents=True, exist_ok=True)
    with torch.no_grad():
        torch.onnx.export(
            actor,
            (torch.zeros(1, OBS_SIZE, dtype=torch.float32),),
            str(path),
            dynamo=True,
            opset_version=OPSET,
            input_names=[INPUT_NAME],
            output_names=[OUTPUT_NAME],
            dynamic_shapes=({0: torch.export.Dim("batch")},),
            external_data=False,  # one self-contained file; the weights are tiny
            verbose=False,
        )
    return hashlib.sha256(path.read_bytes()).hexdigest()


def sample_observations(model: PPO, n: int = 2000, seed: int = 4242) -> np.ndarray:
    """Observations from the policy's own play, which is the distribution that matters."""
    env = KesslerEnv()
    obs, _ = env.reset(options={"game_seed": seed})
    out = []
    while len(out) < n:
        out.append(obs)
        action, _ = model.predict(obs, deterministic=False)
        obs, _, terminated, truncated, _ = env.step(action)
        if terminated or truncated:
            obs, _ = env.reset(options={"game_seed": seed + len(out)})
    return np.stack(out).astype(np.float32)


def parity(model: PPO, path: Path, observations: np.ndarray) -> dict[str, float]:
    """Max logit difference and action agreement between PyTorch and ONNX Runtime."""
    with torch.no_grad():
        ref = Actor(model).eval().cpu()(torch.from_numpy(observations)).numpy()
    got = OnnxPilot(path).logits(observations)
    # SB3's own deterministic actions, so the check also covers our argmax rule
    sb3_actions, _ = model.predict(observations, deterministic=True)
    return {
        "max_abs_diff": float(np.abs(ref - got).max()),
        "action_agreement": float(np.mean(np.all(logits_to_action(got) == sb3_actions, axis=1))),
        "samples": float(len(observations)),
    }


def check_parity(report: dict[str, float]) -> None:
    if report["max_abs_diff"] > PARITY_ATOL or report["action_agreement"] < 1.0:
        raise SystemExit(f"ONNX parity failed: {report}")
