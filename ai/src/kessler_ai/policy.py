"""The trained pilot as it ships: an ONNX graph from observation to action logits.

Intent. The browser (Phase 4c) and the evaluator both run the exported file, not the PyTorch model, so
what gets scored is exactly what gets shipped. The graph outputs the 9 raw logits of the four action
heads (turn 3, thrust 2, fire 2, shield 2); the deterministic action is the argmax of each head, the
same rule Stable-Baselines3 uses for ``predict(deterministic=True)``.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np

HEADS = (3, 2, 2, 2)  # must match KesslerEnv.action_space


def logits_to_action(logits: np.ndarray) -> np.ndarray:
    """Argmax per head. ``logits`` is (9,) or (n, 9); returns (4,) or (n, 4) int64."""
    batch = np.atleast_2d(logits)
    out = []
    start = 0
    for size in HEADS:
        out.append(batch[:, start : start + size].argmax(axis=1))
        start += size
    actions = np.stack(out, axis=1).astype(np.int64)
    return actions[0] if logits.ndim == 1 else actions


class OnnxPilot:
    """Load an exported pilot and turn single observations into actions."""

    def __init__(self, path: str | Path) -> None:
        import onnxruntime as ort  # the train group only; the env tests never import this module

        opts = ort.SessionOptions()
        opts.intra_op_num_threads = 1  # tiny graph, one call per decision: threads only add overhead
        opts.inter_op_num_threads = 1
        self.session = ort.InferenceSession(str(path), opts, providers=["CPUExecutionProvider"])
        self.input_name = self.session.get_inputs()[0].name

    def logits(self, obs: np.ndarray) -> np.ndarray:
        batch = np.atleast_2d(obs).astype(np.float32, copy=False)
        return self.session.run(None, {self.input_name: batch})[0]

    def __call__(self, obs: np.ndarray) -> np.ndarray:
        return logits_to_action(self.logits(obs)[0])
