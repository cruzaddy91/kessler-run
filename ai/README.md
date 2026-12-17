# kessler-ai

The Kessler Run AI pilot (Phase 4). Today it holds `KesslerEnv`, a [Gymnasium](https://gymnasium.farama.org)
environment over the deterministic simulation in [`sim-py`](../sim-py). Training (4b), the pilot in
the browser (4c), and anomaly detection on submitted runs (4d) build on it. Why it is shaped this way:
[ADR 0008](../docs/adr/0008-ai-pilot-environment.md).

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

| Measure (M3 Pro, one core, Python 3.12.11) | Value |
| :-- | --: |
| Decisions per second | about 26,000 |
| Ticks per second | about 105,000 |
| Random policy, mean score over 20 episodes | 5,831 |
