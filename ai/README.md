# kessler-ai

The Kessler Run AI pilot (Phase 4). It holds `KesslerEnv`, a [Gymnasium](https://gymnasium.farama.org)
environment over the deterministic simulation in [`sim-py`](../sim-py) (4a), and the Proximal Policy
Optimization (PPO) training that turns it into a pilot, tracked in MLflow and shipped as ONNX (4b).
The pilot in the browser (4c) and the bot score on submitted runs (4d) build on both. Why it is
shaped this way: [ADR 0008](../docs/adr/0008-ai-pilot-environment.md) and
[ADR 0009](../docs/adr/0009-ppo-training-mlflow-onnx.md).

## Use

```python
import gymnasium as gym
import kessler_ai  # registers KesslerRun-v0

env = gym.make("KesslerRun-v0")
obs, info = env.reset(seed=0)
obs, reward, terminated, truncated, info = env.step(env.action_space.sample())
```

| Part | Value |
| :-- | :-- |
| Action | `MultiDiscrete([3, 2, 2, 2])`: turn (none, left, right), thrust, fire, shield, held for 4 ticks |
| Observation | 87 float32 in [-1, 1]: 15 ship values, then 9 for each of the 8 nearest pieces of debris |
| Reward | Score gained / 100, minus 3.0 per tug lost |
| End | Game over (terminated) or 72,000 ticks, the API's run cap (truncated) |
| Field | `reset(options={"game_seed": n})` plays seed `n`; otherwise `reset(seed=k)` picks one reproducibly |
| Run log | `env.inputs_rle()` is the run as `[bits, count]` pairs; it replays to `env.state_hash()` |

## Commands

```bash
uv sync --locked
uv run pytest -q                    # or `make test-ai` from the repository root
uv run python scripts/rollout.py    # or `make ai-rollout`: throughput and the random baseline
```

| Suite | What it proves |
| :-- | :-- |
| `test_env.py` | Gymnasium's own checker passes; seeds reproduce; every input log replays to the same hash and score; game over and truncation land on the right tick; reward matches score and deaths |
| `test_observe.py` | Ship-relative geometry; nearest first, across the wrap; empty slots are zero; only 8 pieces kept |
| `test_pilot.py` | The Python scripted pilot regenerates both golden pilot replays bit for bit |
| `test_train_smoke.py` | 2,048 PPO steps, ONNX export, parity with PyTorch, evaluation, MLflow run (train group only) |

| Measure (M3 Pro, one core, Python 3.12.11) | Value |
| :-- | --: |
| Decisions per second | about 26,000 |
| Ticks per second | about 105,000 |
| Random policy, mean score over 20 episodes | 5,831 |

## Training

```bash
uv sync --locked --group train      # PyTorch (CPU), Stable-Baselines3, MLflow, ONNX, ONNX Runtime
uv run --group train python -m kessler_ai.train --config configs/ppo.yaml   # or `make ai-train`
uv run --group train python -m kessler_ai.evaluate --model out/ppo-v1/pilot.onnx
uv run --group train mlflow ui --backend-store-uri sqlite:///mlruns/mlflow.db
```

A run writes `out/<run_name>/` (gitignored): `model.zip`, `pilot.onnx`, `eval.json`, `summary.json`,
and the config. The same files, every config value, and the per-iteration curves go into the MLflow
run in `mlruns/` (gitignored). The shipped model, its SHA-256, and its card are in
[`models/`](models/).

| Module | Job |
| :-- | :-- |
| `pilot.py` | The scripted pilot from `web/src/sim/pilot.ts`, integer for integer: the baseline to beat |
| `train.py` | PPO on 8 environments from one YAML config, logged to MLflow |
| `export.py` | Actor only to ONNX (opset 18), then PyTorch versus ONNX Runtime parity on real play |
| `evaluate.py` | 100 fixed seeds to 72,000 ticks: random, scripted, and trained pilot, side by side |
| `policy.py` | Loads the ONNX file and turns an observation into an action |

## The browser copy (4c)

`uv run --group train python scripts/export_web.py` writes `web/src/ai/pilot-v1.weights.json` and
`fixtures/ai/pilot-v1-contract.json` from the shipped ONNX file; `--check` fails when either is stale.
The TypeScript side is in `web/src/ai/`; why it is shaped that way is
[ADR 0010](../docs/adr/0010-ai-pilot-in-the-browser.md).

## Bots for the bot score (4d)

`make ai-bots` flies the scripted, random, and trained pilots, plus three disguised versions of the
trained one, and reports how many the API's bot score flags. The results and their limits are in
[ADR 0011](../docs/adr/0011-bot-score-on-submitted-runs.md).
