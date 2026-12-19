"""Export the shipped ONNX pilot for the browser, and the contract fixture that proves the port.

Intent. The browser runs its own TypeScript forward pass (ADR 0010), so it needs the weights, not
the ONNX runtime. This reads them straight out of the ONNX file, refusing any graph that is not the
plain Gemm and Tanh chain the TypeScript code implements, and writes them as base64 float32.

It also writes the contract fixture: the ONNX pilot plays a few fixed fields through KesslerEnv, and
the fixture records the whole input log, the final hash and score, and at sampled decisions the exact
observation, logits, and action. The TypeScript tests must rebuild the same observations bit for bit,
the same logits within 1e-4, the same actions, and, playing on their own, the same input log.

Usage, from ai/:  uv run --group train python scripts/export_web.py
"""

from __future__ import annotations

import base64
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
import onnx
from onnx import numpy_helper

from kessler_ai.env import KesslerEnv
from kessler_ai.policy import HEADS, OnnxPilot

AI = Path(__file__).resolve().parents[1]
REPO = AI.parent
MODEL = AI / "models" / "pilot-v1.onnx"
WEIGHTS_OUT = REPO / "web" / "src" / "ai" / "pilot-v1.weights.json"
CONTRACT_OUT = REPO / "fixtures" / "ai" / "pilot-v1-contract.json"
CONTRACT_SEEDS = (10_000, 10_001, 10_002)
CONTRACT_TICKS = 2400  # 40 seconds each: waves, splits, and usually a death
SAMPLE_EVERY = 25  # decisions between recorded observations


def layers_from_onnx(path: Path) -> list[dict]:
    """[{in, out, activation, weight [out][in] float32, bias}] from a Gemm/Tanh chain, or exit."""
    m = onnx.load(str(path))
    inits = {i.name: numpy_helper.to_array(i) for i in m.graph.initializer}
    layers: list[dict] = []
    for node in m.graph.node:
        attrs = {a.name: onnx.helper.get_attribute_value(a) for a in node.attribute}
        if node.op_type == "Gemm":
            plain = {"transA": 0, "transB": 1, "alpha": 1.0, "beta": 1.0}
            if any(attrs.get(k, {"transB": 0}.get(k, v)) != v for k, v in plain.items()):
                sys.exit(f"unsupported Gemm attributes {attrs}")
            w = inits[node.input[1]].astype(np.float32)
            b = inits[node.input[2]].astype(np.float32)
            layers.append({"in": w.shape[1], "out": w.shape[0], "activation": "none", "weight": w, "bias": b})
        elif node.op_type == "Tanh" and layers and layers[-1]["activation"] == "none":
            layers[-1]["activation"] = "tanh"
        else:
            sys.exit(f"unsupported node {node.op_type}; the TypeScript forward pass only knows Gemm and Tanh")
    return layers


def b64(a: np.ndarray) -> str:
    return base64.b64encode(np.ascontiguousarray(a, dtype="<f4").tobytes()).decode("ascii")


def weights_doc(path: Path) -> dict:
    layers = layers_from_onnx(path)
    raw = b"".join(np.ascontiguousarray(x, dtype="<f4").tobytes() for L in layers for x in (L["weight"], L["bias"]))
    return {
        "schema": 1,
        "model": path.stem,
        "onnxSha256": hashlib.sha256(path.read_bytes()).hexdigest(),
        "weightsSha256": hashlib.sha256(raw).hexdigest(),
        "frameSkip": 4,
        "inputSize": layers[0]["in"],
        "heads": list(HEADS),
        "layers": [
            {
                "in": L["in"],
                "out": L["out"],
                "activation": L["activation"],
                "weight": b64(L["weight"]),
                "bias": b64(L["bias"]),
            }
            for L in layers
        ],
    }


def contract_doc(path: Path) -> dict:
    pilot = OnnxPilot(path)
    games = []
    for seed in CONTRACT_SEEDS:
        env = KesslerEnv(max_ticks=CONTRACT_TICKS)
        obs, info = env.reset(options={"game_seed": seed})
        samples = []
        decision = 0
        done = False
        while not done:
            logits = pilot.logits(obs)[0]
            action = pilot(obs)
            if decision % SAMPLE_EVERY == 0:
                samples.append(
                    {
                        "tick": info["tick"],
                        "obs": [float(v) for v in obs],  # float32 values, exact as JSON doubles
                        "logits": [float(v) for v in logits],
                        "action": [int(v) for v in action],
                    }
                )
            obs, _, terminated, truncated, info = env.step(action)
            done = terminated or truncated
            decision += 1
        games.append(
            {
                "seed": seed,
                "ticks": info["tick"],
                "score": info["score"],
                "finalHash": f"{env.state_hash():08x}",
                "inputs": env.inputs_rle(),
                "samples": samples,
            }
        )
    return {
        "schema": 1,
        "model": path.stem,
        "onnxSha256": hashlib.sha256(path.read_bytes()).hexdigest(),
        "frameSkip": 4,
        "maxTicks": CONTRACT_TICKS,
        "games": games,
    }


def dump(doc: dict) -> str:
    return json.dumps(doc, separators=(",", ":")) + "\n"


def main() -> None:
    check = "--check" in sys.argv
    outputs = {WEIGHTS_OUT: dump(weights_doc(MODEL)), CONTRACT_OUT: dump(contract_doc(MODEL))}
    stale = []
    for path, text in outputs.items():
        if check:
            if not path.exists() or path.read_text() != text:
                stale.append(str(path.relative_to(REPO)))
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text)
            print(f"wrote {path.relative_to(REPO)} ({len(text):,} bytes)")
    if stale:
        sys.exit(f"stale, rerun scripts/export_web.py: {', '.join(stale)}")


if __name__ == "__main__":
    main()
